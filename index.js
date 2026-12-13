// index.js
// Controlador principal da UI e sincronização com Firestore

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getFirestore,
  collection,
  doc,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  setDoc,
  serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

import {
  TOTAL_WEEKS,
  DEFAULT_CULTO_NAMES,
  AVAILABLE_TAGS,
  normalizeText,
  normalizeSong,
  normalizeMember,
  generateTwelveWeekSchedule,
  getRepertoireCoverage,
  distributePendingSongsIntoSchedule,
  getRehearsalSongsForWeek,
  getCultoDisplayName,
  formatCultoWhatsAppText,
  formatWeekWhatsAppText,
} from './scheduler.js';

// Tenta carregar firebaseConfig de ./firebase-config.js (ou de window.__FIREBASE_CONFIG__)
let firebaseConfig = window.__FIREBASE_CONFIG__ || null;
try {
  const mod = await import('./firebase-config.js');
  firebaseConfig = mod.firebaseConfig || mod.default || firebaseConfig;
} catch (err) {
  console.warn('firebase-config.js não encontrado ou sem export firebaseConfig:', err);
}

let db = null;
if (firebaseConfig && firebaseConfig.apiKey && firebaseConfig.projectId) {
  const app = initializeApp(firebaseConfig);
  db = getFirestore(app);
} else {
  console.warn('Firestore não inicializado: configure ./firebase-config.js com seu firebaseConfig.');
}

const SCHEDULE_DOC_PATH = ['escalas12Semanas', 'principal'];
const LOCAL_SCHEDULE_KEY = 'escala_louvor_12_semanas_v1';
const LOCAL_SONGS_KEY = 'escala_louvor_songs_v1';
const LOCAL_MEMBERS_KEY = 'escala_louvor_members_v1';
const LOCAL_THEME_KEY = 'escala_louvor_theme_v1';

const state = {
  selectedWeek: 1,
  songs: [],
  members: [],
  schedule: null,
  swapContext: null,
  rosterCultoNum: null,
  rosterDraft: {},
  jsonMode: 'export',
};

const $ = (id) => document.getElementById(id);

function showToast(message, type = 'info') {
  const container = $('toastContainer');
  if (!container) return;

  const palette = {
    info: 'bg-slate-900 text-white border-slate-700 dark:bg-slate-800',
    success: 'bg-emerald-700 text-white border-emerald-600',
    warn: 'bg-amber-600 text-white border-amber-500',
    error: 'bg-rose-700 text-white border-rose-600',
  };

  const el = document.createElement('div');
  el.className = `px-4 py-2.5 rounded-xl text-xs font-semibold border shadow-lg transition-all duration-200 ${palette[type] || palette.info}`;
  el.textContent = message;
  container.appendChild(el);

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(() => el.remove(), 220);
  }, 2800);
}

function getSongsById() {
  const map = new Map();
  for (const s of state.songs) map.set(String(s.id), s);
  return map;
}

function getMembersById() {
  const map = new Map();
  for (const m of state.members) map.set(String(m.id), m);
  return map;
}

function getCurrentWeekObj() {
  if (!state.schedule || !Array.isArray(state.schedule.weeks)) return null;
  return state.schedule.weeks.find((w) => Number(w.week) === Number(state.selectedWeek)) || state.schedule.weeks[0] || null;
}

function ensureWeekStructure(weekObj, weekNum = 1) {
  const base = weekObj && typeof weekObj === 'object' ? structuredClone(weekObj) : {};
  base.week = Number(base.week || weekNum);
  base.cultos = base.cultos && typeof base.cultos === 'object' ? base.cultos : {};

  if (!Array.isArray(base.cultos[1])) {
    base.cultos[1] = [
      { slotId: `w${base.week}-c1-s1`, label: 'Louvor 1', requiredCategory: 'louvor', songId: null },
      { slotId: `w${base.week}-c1-s2`, label: 'Louvor 2', requiredCategory: 'louvor', songId: null },
      { slotId: `w${base.week}-c1-s3`, label: 'Louvor 3', requiredCategory: 'louvor', songId: null },
      { slotId: `w${base.week}-c1-s4`, label: 'Hino CC', requiredCategory: 'hino', songId: null },
    ];
  }
  if (!Array.isArray(base.cultos[2])) {
    base.cultos[2] = [
      { slotId: `w${base.week}-c2-s1`, label: 'Música 1', requiredCategory: 'any', songId: null },
      { slotId: `w${base.week}-c2-s2`, label: 'Música 2', requiredCategory: 'any', songId: null },
    ];
  }
  if (!Array.isArray(base.cultos[3])) {
    base.cultos[3] = [
      { slotId: `w${base.week}-c3-s1`, label: 'Louvor', requiredCategory: 'louvor', songId: null },
    ];
  }
  if (!Array.isArray(base.cultos[4])) {
    base.cultos[4] = [];
  }

  base.culto4Enabled = Boolean(base.culto4Enabled);
  base.cultoNames = {
    ...DEFAULT_CULTO_NAMES,
    ...(base.cultoNames && typeof base.cultoNames === 'object' ? base.cultoNames : {}),
  };
  base.rosters = {
    1: { ...(base.rosters?.[1] || {}) },
    2: { ...(base.rosters?.[2] || {}) },
    3: { ...(base.rosters?.[3] || {}) },
    4: { ...(base.rosters?.[4] || {}) },
  };
  base.rehearsalChecked = base.rehearsalChecked && typeof base.rehearsalChecked === 'object'
    ? { ...base.rehearsalChecked }
    : {};

  return base;
}

function normalizeScheduleDoc(rawDoc) {
  if (!rawDoc || !Array.isArray(rawDoc.weeks) || rawDoc.weeks.length === 0) {
    return null;
  }
  const weeks = [];
  for (let w = 1; w <= TOTAL_WEEKS; w++) {
    const found = rawDoc.weeks.find((item) => Number(item?.week) === w);
    weeks.push(ensureWeekStructure(found, w));
  }
  return {
    version: Number(rawDoc.version || 1),
    generatedAt: rawDoc.generatedAt || new Date().toISOString(),
    weeks,
  };
}

async function persistSchedule(nextSchedule) {
  const normalized = normalizeScheduleDoc(nextSchedule);
  if (!normalized) return;
  state.schedule = normalized;

  try {
    localStorage.setItem(LOCAL_SCHEDULE_KEY, JSON.stringify(normalized));
  } catch (_) {}

  if (db) {
    try {
      const ref = doc(db, SCHEDULE_DOC_PATH[0], SCHEDULE_DOC_PATH[1]);
      await setDoc(ref, {
        ...normalized,
        updatedAt: serverTimestamp(),
      }, { merge: true });
    } catch (err) {
      console.error('Erro ao salvar escala no Firestore:', err);
      showToast('Erro ao sincronizar escala com Firestore', 'error');
    }
  }
}

function saveLocalFallback() {
  try {
    localStorage.setItem(LOCAL_SONGS_KEY, JSON.stringify(state.songs));
    localStorage.setItem(LOCAL_MEMBERS_KEY, JSON.stringify(state.members));
    if (state.schedule) {
      localStorage.setItem(LOCAL_SCHEDULE_KEY, JSON.stringify(state.schedule));
    }
  } catch (_) {}
}

function loadLocalFallback() {
  try {
    const rawSongs = JSON.parse(localStorage.getItem(LOCAL_SONGS_KEY) || 'null');
    if (Array.isArray(rawSongs)) {
      state.songs = rawSongs.map((s, i) => normalizeSong(s, i));
    }

    const rawMembers = JSON.parse(localStorage.getItem(LOCAL_MEMBERS_KEY) || 'null');
    if (Array.isArray(rawMembers)) {
      state.members = rawMembers.map((m, i) => normalizeMember(m, i));
    }

    const rawSchedule = JSON.parse(localStorage.getItem(LOCAL_SCHEDULE_KEY) || 'null');
    const normSched = normalizeScheduleDoc(rawSchedule);
    if (normSched) {
      state.schedule = normSched;
    }
  } catch (_) {}
}

// Tema claro / escuro
function initTheme() {
  const saved = localStorage.getItem(LOCAL_THEME_KEY);
  const isDark = saved ? saved === 'dark' : document.documentElement.classList.contains('dark');
  applyTheme(isDark);
}

function applyTheme(isDark) {
  document.documentElement.classList.toggle('dark', isDark);
  $('iconSun')?.classList.toggle('hidden', !isDark);
  $('iconMoon')?.classList.toggle('hidden', isDark);
  try {
    localStorage.setItem(LOCAL_THEME_KEY, isDark ? 'dark' : 'light');
  } catch (_) {}
}

// Renderização
function renderHeader() {
  const activeCount = state.members.filter((m) => m.active !== false).length;
  if ($('headerTeamCount')) $('headerTeamCount').textContent = String(activeCount);
}

function renderCoverage() {
  const coverage = getRepertoireCoverage(state.songs, state.schedule);

  if ($('louvorCoverageBadge')) $('louvorCoverageBadge').textContent = `${coverage.louvores.pct}%`;
  if ($('louvorCoverageCount')) $('louvorCoverageCount').textContent = String(coverage.louvores.scheduled);
  if ($('louvorCoverageTotal')) $('louvorCoverageTotal').textContent = `/ ${coverage.louvores.total} músicas`;
  if ($('louvorCoverageBar')) $('louvorCoverageBar').style.width = `${coverage.louvores.pct}%`;

  if ($('hinoCoverageBadge')) $('hinoCoverageBadge').textContent = `${coverage.hinos.pct}%`;
  if ($('hinoCoverageCount')) $('hinoCoverageCount').textContent = String(coverage.hinos.scheduled);
  if ($('hinoCoverageTotal')) $('hinoCoverageTotal').textContent = `/ ${coverage.hinos.total} hinos`;
  if ($('hinoCoverageBar')) $('hinoCoverageBar').style.width = `${coverage.hinos.pct}%`;

  if ($('pendingSongsCount')) $('pendingSongsCount').textContent = String(coverage.pendingSongs.length);
  if ($('btnAutoDistributePending')) {
    $('btnAutoDistributePending').disabled = coverage.pendingSongs.length === 0;
  }

  const chipsEl = $('pendingSongsChips');
  if (!chipsEl) return;

  if (!coverage.pendingSongs.length) {
    chipsEl.innerHTML = `<span class="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">Todas as músicas ativas já estão escaladas!</span>`;
    return;
  }

  chipsEl.innerHTML = coverage.pendingSongs
    .map((song) => {
      const catBadge = song.category === 'hino' ? 'Hino' : 'Louvor';
      return `
        <button
          type="button"
          data-pending-song-id="${song.id}"
          class="btn-assign-pending px-2 py-1 rounded-lg text-[11px] font-semibold bg-amber-100/90 hover:bg-amber-200 dark:bg-amber-900/50 dark:hover:bg-amber-800/70 text-amber-900 dark:text-amber-100 border border-amber-300/70 dark:border-amber-700/70 transition truncate max-w-[190px]"
          title="Alocar '${song.title}' na Semana ${state.selectedWeek}"
        >
          + ${song.title} <span class="opacity-70">(${catBadge})</span>
        </button>
      `;
    })
    .join('');
}

function renderWeekTabs() {
  const container = $('weekTabs');
  if (!container) return;

  const html = [];
  for (let w = 1; w <= TOTAL_WEEKS; w++) {
    const monthNum = Math.ceil(w / 4);
    const isSelected = Number(state.selectedWeek) === w;
    html.push(`
      <button
        type="button"
        data-week="${w}"
        class="btn-week-tab px-2 py-2 rounded-xl text-xs font-bold border transition flex flex-col items-center justify-center ${
          isSelected
            ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
            : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
        }"
      >
        <span>Sem ${w}</span>
        <span class="text-[10px] font-normal ${isSelected ? 'text-indigo-100' : 'text-slate-400'}">Mês ${monthNum}</span>
      </button>
    `);
  }
  container.innerHTML = html.join('');
}

function renderRosterBox(weekObj, cultoNum, membersById) {
  const box = $(`culto${cultoNum}RosterBox`);
  if (!box) return;

  const rosterMap = weekObj?.rosters?.[cultoNum] || {};
  const entries = Object.entries(rosterMap)
    .map(([memberId, role]) => {
      const m = membersById.get(String(memberId));
      if (!m) return null;
      return { member: m, role: String(role || m.role || '').trim() };
    })
    .filter(Boolean);

  if (!entries.length) {
    box.innerHTML = `
      <div class="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span>Nenhum integrante escalado para este culto ainda.</span>
        <button type="button" data-roster-culto="${cultoNum}" class="btn-roster-culto text-purple-600 dark:text-purple-400 font-semibold hover:underline">
          + Escalar
        </button>
      </div>
    `;
    return;
  }

  box.innerHTML = `
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">Equipe:</span>
      ${entries
        .map(
          ({ member, role }) => `
            <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-100/80 dark:bg-purple-900/50 text-purple-800 dark:text-purple-200 border border-purple-200/80 dark:border-purple-700/60">
              <span>${member.name}</span>
              ${role ? `<span class="text-[11px] font-normal opacity-80">• ${role}</span>` : ''}
            </span>
          `
        )
        .join('')}
    </div>
  `;
}

function renderCultoSlots(weekObj, cultoNum, songsById) {
  const container = $(`culto${cultoNum}Slots`);
  if (!container) return;

  const slots = weekObj?.cultos?.[cultoNum] || [];
  if (!slots.length) {
    container.innerHTML = `
      <p class="text-xs text-slate-400 italic py-2">
        Nenhuma música adicionada neste culto. Use "+ Adicionar Música" para incluir.
      </p>
    `;
    return;
  }

  container.innerHTML = slots
    .map((slot, idx) => {
      const song = slot?.songId ? songsById.get(String(slot.songId)) : null;
      const catBadge =
        slot.requiredCategory === 'hino'
          ? 'Hino CC'
          : slot.requiredCategory === 'louvor'
            ? 'Louvor'
            : 'Livre';

      return `
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/55 border border-slate-200/80 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap mb-0.5">
              <span class="text-[11px] font-bold uppercase tracking-wider text-slate-400">${slot.label || `Música ${idx + 1}`}</span>
              <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300">${catBadge}</span>
            </div>
            ${
              song
                ? `
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="font-bold text-sm text-slate-900 dark:text-white">${song.title}</span>
                    ${song.tone ? `<span class="text-xs font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200">Tom: ${song.tone}</span>` : ''}
                    ${song.version ? `<span class="text-xs text-slate-500 dark:text-slate-400">• ${song.version}</span>` : ''}
                  </div>
                `
                : `<p class="text-xs text-slate-400 italic">Vazio — clique em Trocar para selecionar uma música</p>`
            }
          </div>

          <div class="flex items-center gap-1.5 self-end sm:self-center shrink-0">
            <button
              type="button"
              data-swap-culto="${cultoNum}"
              data-swap-index="${idx}"
              class="btn-swap-slot px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800/70 transition"
            >
              Trocar
            </button>
            ${
              cultoNum === 4 || slot.songId
                ? `
                  <button
                    type="button"
                    data-clear-culto="${cultoNum}"
                    data-clear-index="${idx}"
                    class="btn-clear-slot px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 transition"
                    title="${cultoNum === 4 ? 'Remover slot' : 'Limpar música'}"
                  >
                    ×
                  </button>
                `
                : ''
            }
          </div>
        </div>
      `;
    })
    .join('');
}

function renderWeekView() {
  const weekObj = getCurrentWeekObj();
  if (!weekObj) return;

  const songsById = getSongsById();
  const membersById = getMembersById();
  const monthNum = Math.ceil(Number(weekObj.week) / 4);

  if ($('selectedWeekTitle')) {
    $('selectedWeekTitle').textContent = `Semana ${weekObj.week} — Mês ${monthNum}`;
  }

  if ($('btnToggleCulto4')) {
    $('btnToggleCulto4').textContent = weekObj.culto4Enabled ? 'Culto 4 Ativo' : '+ Criar Culto 4';
  }

  // Nomes dos cultos
  for (let c = 1; c <= 4; c++) {
    const heading = $(`culto${c}Heading`);
    if (heading) heading.textContent = getCultoDisplayName(weekObj, c);
  }

  // Resumo de tons do Culto 1
  if ($('culto1ToneSummary')) {
    const tones = (weekObj.cultos?.[1] || [])
      .map((s) => (s?.songId ? songsById.get(String(s.songId))?.tone : ''))
      .filter(Boolean);
    $('culto1ToneSummary').textContent = tones.length ? `Tons C1: ${tones.join(' • ')}` : 'Tons C1: —';
  }

  // Culto 4 visibilidade
  const c4Card = $('culto4Card');
  if (c4Card) {
    c4Card.classList.toggle('hidden', !weekObj.culto4Enabled);
  }

  for (let c = 1; c <= 4; c++) {
    renderRosterBox(weekObj, c, membersById);
    renderCultoSlots(weekObj, c, songsById);
  }

  renderRehearsalChecklist(weekObj, songsById);
  renderWeekTabs();
  renderCoverage();
}

function renderRehearsalChecklist(weekObj, songsById) {
  const listEl = $('rehearsalChecklist');
  if (!listEl) return;

  const rehearsalSongs = getRehearsalSongsForWeek(weekObj, songsById);
  const checkedMap = weekObj.rehearsalChecked || {};

  if (!rehearsalSongs.length) {
    listEl.innerHTML = `<p class="text-xs text-slate-400 italic">Nenhuma música escalada nesta semana para ensaiar.</p>`;
    if ($('rehearsalBadge')) $('rehearsalBadge').textContent = '0 / 0';
    if ($('rehearsalPct')) $('rehearsalPct').textContent = '0%';
    if ($('rehearsalBar')) $('rehearsalBar').style.width = '0%';
    return;
  }

  let checkedCount = 0;
  listEl.innerHTML = rehearsalSongs
    .map((song) => {
      const isChecked = Boolean(checkedMap[song.id]);
      if (isChecked) checkedCount++;
      const catLabel = song.category === 'hino' ? 'Hino CC' : 'Louvor';

      return `
        <label class="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 cursor-pointer hover:border-indigo-300 dark:hover:border-indigo-700 transition">
          <input
            type="checkbox"
            data-rehearsal-song-id="${song.id}"
            class="rehearsal-checkbox mt-0.5 w-4 h-4 accent-emerald-600 rounded"
            ${isChecked ? 'checked' : ''}
          />
          <div class="min-w-0 flex-1">
            <div class="text-xs font-bold text-slate-900 dark:text-white ${isChecked ? 'line-through opacity-60' : ''}">
              ${song.title}
            </div>
            <div class="flex items-center gap-1.5 flex-wrap mt-0.5">
              <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300">${catLabel}</span>
              ${song.tone ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200">Tom: ${song.tone}</span>` : ''}
            </div>
          </div>
        </label>
      `;
    })
    .join('');

  const total = rehearsalSongs.length;
  const pct = Math.round((checkedCount / total) * 100);
  if ($('rehearsalBadge')) $('rehearsalBadge').textContent = `${checkedCount} / ${total}`;
  if ($('rehearsalPct')) $('rehearsalPct').textContent = `${pct}%`;
  if ($('rehearsalBar')) $('rehearsalBar').style.width = `${pct}%`;
}

function renderRepertoire() {
  const grid = $('repertoireGrid');
  if (!grid) return;

  const query = normalizeText($('searchRepertoire')?.value || '');
  const categoryFilter = $('filterCategory')?.value || 'all';
  const tagFilter = $('filterTag')?.value || 'all';

  if ($('repertoireTotalCount')) {
    $('repertoireTotalCount').textContent = String(state.songs.length);
  }

  // Conta em quantas semanas cada música aparece
  const weekAppearances = new Map();
  if (state.schedule?.weeks) {
    for (const w of state.schedule.weeks) {
      const idsInWeek = new Set();
      for (const cKey of Object.keys(w.cultos || {})) {
        for (const slot of w.cultos[cKey] || []) {
          if (slot?.songId) idsInWeek.add(String(slot.songId));
        }
      }
      for (const id of idsInWeek) {
        weekAppearances.set(id, (weekAppearances.get(id) ?? 0) + 1);
      }
    }
  }

  const filtered = state.songs.filter((song) => {
    if (query) {
      const hay = normalizeText(`${song.title} ${song.tone} ${song.version} ${(song.tags || []).join(' ')}`);
      if (!hay.includes(query)) return false;
    }

    if (categoryFilter === 'louvor' && song.category !== 'louvor') return false;
    if (categoryFilter === 'hino' && song.category !== 'hino') return false;
    if (categoryFilter === 'excluded' && !song.excludedFromAuto) return false;
    if (categoryFilter === 'unscheduled') {
      const count = weekAppearances.get(song.id) ?? 0;
      if (song.excludedFromAuto || count > 0) return false;
    }

    if (tagFilter !== 'all') {
      const tags = song.tags || [];
      if (!tags.includes(tagFilter)) return false;
    }

    return true;
  });

  if (!filtered.length) {
    grid.innerHTML = `
      <div class="col-span-full py-10 text-center text-xs text-slate-400">
        Nenhuma música encontrada com os filtros atuais.
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered
    .map((song) => {
      const weeksCount = weekAppearances.get(song.id) ?? 0;
      const isHino = song.category === 'hino';

      return `
        <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/55 border border-slate-200/80 dark:border-slate-700/80 flex flex-col justify-between gap-3">
          <div>
            <div class="flex items-start justify-between gap-2 mb-1">
              <h4 class="font-bold text-sm text-slate-900 dark:text-white leading-snug">${song.title}</h4>
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                isHino
                  ? 'bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200'
                  : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200'
              }">
                ${isHino ? 'Hino CC' : 'Louvor'}
              </span>
            </div>

            <div class="flex items-center gap-1.5 flex-wrap text-xs text-slate-500 dark:text-slate-400 mb-2">
              ${song.tone ? `<span class="font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 text-[11px]">Tom: ${song.tone}</span>` : ''}
              ${song.version ? `<span class="truncate max-w-[160px]">${song.version}</span>` : ''}
            </div>

            <div class="flex items-center gap-1 flex-wrap">
              <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                weeksCount > 0
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200'
                  : 'bg-slate-200/80 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
              }">
                ${weeksCount} ${weeksCount === 1 ? 'semana' : 'semanas'}
              </span>
              ${
                song.excludedFromAuto
                  ? `<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">Fora da auto</span>`
                  : ''
              }
              ${(song.tags || [])
                .map(
                  (t) =>
                    `<span class="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300">#${t}</span>`
                )
                .join('')}
            </div>
          </div>

          <div class="flex items-center justify-end gap-1.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
            <button
              type="button"
              data-edit-song-id="${song.id}"
              class="btn-edit-song px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition"
            >
              Editar
            </button>
            <button
              type="button"
              data-delete-song-id="${song.id}"
              class="btn-delete-song px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 transition"
            >
              Excluir
            </button>
          </div>
        </div>
      `;
    })
    .join('');
}

// Modal Trocar / Adicionar Música
function openSwapModal(context) {
  state.swapContext = context;
  const modal = $('swapModal');
  if (!modal) return;

  const weekObj = getCurrentWeekObj();
  const isAddCulto4 = context.mode === 'addCulto4';

  if ($('swapModalTitle')) {
    $('swapModalTitle').textContent = isAddCulto4 ? 'Adicionar Música ao Culto 4' : 'Trocar Música';
  }
  if ($('swapModalContext')) {
    $('swapModalContext').textContent = isAddCulto4
      ? `Semana ${weekObj?.week ?? state.selectedWeek} • ${getCultoDisplayName(weekObj, 4)}`
      : `Semana ${weekObj?.week ?? state.selectedWeek} • ${getCultoDisplayName(weekObj, context.cultoNum)} • ${context.slotLabel || ''}`;
  }

  const catRow = $('swapCategoryFilterRow');
  if (catRow) {
    catRow.classList.toggle('hidden', !isAddCulto4);
    catRow.classList.toggle('flex', isAddCulto4);
  }

  if ($('swapSearchInput')) $('swapSearchInput').value = '';
  if ($('swapCategorySelect')) $('swapCategorySelect').value = 'all';

  renderSwapSuggestions();
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  $('swapSearchInput')?.focus();
}

function closeSwapModal() {
  const modal = $('swapModal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  state.swapContext = null;
}

function renderSwapSuggestions() {
  const listEl = $('swapSuggestionsList');
  const ctx = state.swapContext;
  if (!listEl || !ctx) return;

  const search = normalizeText($('swapSearchInput')?.value || '');
  const weekObj = getCurrentWeekObj();

  // Conta uso total nas 12 semanas para sugerir menos usadas primeiro
  const usageMap = new Map();
  const usedInThisWeek = new Set();

  if (state.schedule?.weeks) {
    for (const w of state.schedule.weeks) {
      for (const cKey of Object.keys(w.cultos || {})) {
        for (const slot of w.cultos[cKey] || []) {
          if (slot?.songId) {
            const sid = String(slot.songId);
            usageMap.set(sid, (usageMap.get(sid) ?? 0) + 1);
            if (Number(w.week) === Number(weekObj?.week)) {
              usedInThisWeek.add(sid);
            }
          }
        }
      }
    }
  }

  let candidates = [...state.songs];

  if (ctx.mode === 'addCulto4') {
    const selectedCat = $('swapCategorySelect')?.value || 'all';
    if (selectedCat !== 'all') {
      candidates = candidates.filter((s) => s.category === selectedCat);
    }
  } else if (ctx.requiredCategory && ctx.requiredCategory !== 'any') {
    const matching = candidates.filter((s) => s.category === ctx.requiredCategory);
    if (matching.length > 0) candidates = matching;
  }

  if (search) {
    candidates = candidates.filter((s) => {
      const hay = normalizeText(`${s.title} ${s.tone} ${s.version} ${(s.tags || []).join(' ')}`);
      return hay.includes(search);
    });
  }

  candidates.sort((a, b) => {
    const aInWeek = usedInThisWeek.has(a.id) ? 1 : 0;
    const bInWeek = usedInThisWeek.has(b.id) ? 1 : 0;
    if (aInWeek !== bInWeek) return aInWeek - bInWeek;

    const uA = usageMap.get(a.id) ?? 0;
    const uB = usageMap.get(b.id) ?? 0;
    if (uA !== uB) return uA - uB;

    return a.title.localeCompare(b.title, 'pt-BR');
  });

  if (!candidates.length) {
    listEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Nenhuma música encontrada.</p>`;
    return;
  }

  listEl.innerHTML = candidates
    .map((song) => {
      const count = usageMap.get(song.id) ?? 0;
      const inWeek = usedInThisWeek.has(song.id);

      return `
        <button
          type="button"
          data-pick-song-id="${song.id}"
          class="btn-pick-swap-song w-full text-left p-3 rounded-xl bg-slate-50 hover:bg-indigo-50 dark:bg-slate-800/70 dark:hover:bg-indigo-950/50 border border-slate-200 dark:border-slate-700 hover:border-indigo-300 dark:hover:border-indigo-700 transition flex items-center justify-between gap-3"
        >
          <div class="min-w-0">
            <div class="font-bold text-sm text-slate-900 dark:text-white truncate">${song.title}</div>
            <div class="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              <span>${song.category === 'hino' ? 'Hino CC' : 'Louvor'}</span>
              ${song.tone ? `<span class="font-bold text-amber-700 dark:text-amber-300">Tom: ${song.tone}</span>` : ''}
              ${song.version ? `<span>• ${song.version}</span>` : ''}
            </div>
          </div>

          <div class="text-right shrink-0">
            <span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200">
              ${count}x na escala
            </span>
            ${inWeek ? `<div class="text-[10px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5">Já nesta semana</div>` : ''}
          </div>
        </button>
      `;
    })
    .join('');
}

async function handlePickSwapSong(songId) {
  const ctx = state.swapContext;
  const weekObj = getCurrentWeekObj();
  if (!ctx || !weekObj || !state.schedule) return;

  const nextSchedule = structuredClone(state.schedule);
  const wIdx = nextSchedule.weeks.findIndex((w) => Number(w.week) === Number(weekObj.week));
  if (wIdx < 0) return;

  const targetWeek = ensureWeekStructure(nextSchedule.weeks[wIdx], weekObj.week);

  if (ctx.mode === 'addCulto4') {
    const c4Slots = targetWeek.cultos[4] || [];
    const nextIdx = c4Slots.length + 1;
    c4Slots.push({
      slotId: `w${targetWeek.week}-c4-s${nextIdx}-${Date.now()}`,
      label: `Música ${nextIdx}`,
      requiredCategory: 'any',
      songId: String(songId),
    });
    targetWeek.cultos[4] = c4Slots;
    targetWeek.culto4Enabled = true;
  } else {
    const slotList = targetWeek.cultos[ctx.cultoNum] || [];
    if (slotList[ctx.slotIndex]) {
      slotList[ctx.slotIndex].songId = String(songId);
    }
  }

  nextSchedule.weeks[wIdx] = targetWeek;
  closeSwapModal();
  await persistSchedule(nextSchedule);
  renderWeekView();
  renderRepertoire();
  showToast('Música atualizada na escala!', 'success');
}

// Modal Criar / Editar Música
function renderTagCheckboxes(selectedTags = []) {
  const box = $('songTagsCheckboxes');
  if (!box) return;
  const set = new Set((selectedTags || []).map((t) => normalizeText(t)));

  box.innerHTML = AVAILABLE_TAGS.map((tag) => {
    const checked = set.has(tag);
    return `
      <label class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 cursor-pointer">
        <input type="checkbox" name="songTag" value="${tag}" class="accent-indigo-600" ${checked ? 'checked' : ''} />
        <span>${tag}</span>
      </label>
    `;
  }).join('');
}

function openSongFormModal(song = null) {
  const modal = $('songFormModal');
  if (!modal) return;

  if ($('songFormModalTitle')) {
    $('songFormModalTitle').textContent = song ? 'Editar Música' : 'Nova Música';
  }
  if ($('songFormId')) $('songFormId').value = song ? song.id : '';
  if ($('songTitleInput')) $('songTitleInput').value = song ? song.title : '';
  if ($('songCategorySelect')) $('songCategorySelect').value = song ? song.category : 'louvor';
  if ($('songToneInput')) $('songToneInput').value = song ? song.tone : '';
  if ($('songVersionInput')) $('songVersionInput').value = song ? song.version : '';
  if ($('songExcludedCheckbox')) $('songExcludedCheckbox').checked = song ? Boolean(song.excludedFromAuto) : false;

  renderTagCheckboxes(song?.tags || []);

  modal.classList.remove('hidden');
  modal.classList.add('flex');
  $('songTitleInput')?.focus();
}

function closeSongFormModal() {
  const modal = $('songFormModal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

async function handleSongFormSubmit(e) {
  e.preventDefault();

  const existingId = ($('songFormId')?.value || '').trim();
  const title = ($('songTitleInput')?.value || '').trim();
  if (!title) return;

  const category = $('songCategorySelect')?.value === 'hino' ? 'hino' : 'louvor';
  const tone = ($('songToneInput')?.value || '').trim();
  const version = ($('songVersionInput')?.value || '').trim();
  const excludedFromAuto = Boolean($('songExcludedCheckbox')?.checked);

  const tags = Array.from(document.querySelectorAll('#songTagsCheckboxes input[type="checkbox"]:checked')).map(
    (cb) => normalizeText(cb.value)
  );
  if (category === 'hino' && !tags.includes('hino')) {
    tags.push('hino');
  }

  const payload = {
    title,
    category,
    tone,
    version,
    tags,
    excludedFromAuto,
  };

  if (db) {
    try {
      if (existingId) {
        await updateDoc(doc(db, 'musicas', existingId), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
        showToast('Música atualizada no Firestore!', 'success');
      } else {
        await addDoc(collection(db, 'musicas'), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        showToast('Música cadastrada no Firestore!', 'success');
      }
      closeSongFormModal();
      return;
    } catch (err) {
      console.error('Erro ao salvar música no Firestore:', err);
      showToast('Erro ao salvar música no Firestore', 'error');
      return;
    }
  }

  // Fallback local caso Firestore não esteja configurado
  if (existingId) {
    state.songs = state.songs.map((s) => (s.id === existingId ? normalizeSong({ ...s, ...payload, id: existingId }) : s));
  } else {
    state.songs.push(normalizeSong({ ...payload, id: `local-song-${Date.now()}` }));
  }
  saveLocalFallback();
  renderRepertoire();
  renderWeekView();
  closeSongFormModal();
  showToast('Música salva localmente!', 'success');
}

async function handleDeleteSong(songId) {
  const song = getSongsById().get(String(songId));
  if (!song) return;

  const ok = window.confirm(`Excluir "${song.title}" do repertório?`);
  if (!ok) return;

  if (db) {
    try {
      await deleteDoc(doc(db, 'musicas', String(songId)));
      showToast('Música removida do Firestore!', 'success');
      return;
    } catch (err) {
      console.error('Erro ao excluir música:', err);
      showToast('Erro ao excluir música no Firestore', 'error');
      return;
    }
  }

  state.songs = state.songs.filter((s) => s.id !== String(songId));
  saveLocalFallback();
  renderRepertoire();
  renderWeekView();
  showToast('Música removida localmente!', 'success');
}

// Modal Gerenciar Equipe
function openTeamModal() {
  const modal = $('teamModal');
  if (!modal) return;
  renderTeamMembersList();
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  $('memberNameInput')?.focus();
}

function closeTeamModal() {
  const modal = $('teamModal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function renderTeamMembersList() {
  const listEl = $('teamMembersList');
  if (!listEl) return;

  if (!state.members.length) {
    listEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-6">Nenhum integrante cadastrado em "membrosEquipe".</p>`;
    return;
  }

  listEl.innerHTML = state.members
    .map(
      (m) => `
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
          <div>
            <div class="font-bold text-sm text-slate-900 dark:text-white">${m.name}</div>
            <div class="text-xs text-purple-700 dark:text-purple-300 font-semibold">${m.role}</div>
          </div>
          <button
            type="button"
            data-delete-member-id="${m.id}"
            class="btn-delete-member px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 transition"
          >
            Remover
          </button>
        </div>
      `
    )
    .join('');
}

async function handleMemberFormSubmit(e) {
  e.preventDefault();
  const name = ($('memberNameInput')?.value || '').trim();
  if (!name) return;

  const selectedRole = $('memberRoleSelect')?.value || 'vocal';
  const customRole = ($('memberCustomRoleInput')?.value || '').trim();
  const role = selectedRole === 'Outra' ? (customRole || 'outra') : selectedRole;

  const payload = {
    name,
    role,
    active: true,
  };

  if (db) {
    try {
      await addDoc(collection(db, 'membrosEquipe'), {
        ...payload,
        createdAt: serverTimestamp(),
      });
      if ($('memberNameInput')) $('memberNameInput').value = '';
      if ($('memberCustomRoleInput')) $('memberCustomRoleInput').value = '';
      showToast('Integrante adicionado ao Firestore!', 'success');
      return;
    } catch (err) {
      console.error('Erro ao adicionar integrante:', err);
      showToast('Erro ao salvar integrante no Firestore', 'error');
      return;
    }
  }

  state.members.push(normalizeMember({ ...payload, id: `local-member-${Date.now()}` }));
  saveLocalFallback();
  if ($('memberNameInput')) $('memberNameInput').value = '';
  if ($('memberCustomRoleInput')) $('memberCustomRoleInput').value = '';
  renderHeader();
  renderTeamMembersList();
  showToast('Integrante adicionado localmente!', 'success');
}

async function handleDeleteMember(memberId) {
  const member = getMembersById().get(String(memberId));
  if (!member) return;

  const ok = window.confirm(`Remover "${member.name}" da equipe?`);
  if (!ok) return;

  if (db) {
    try {
      await deleteDoc(doc(db, 'membrosEquipe', String(memberId)));
      showToast('Integrante removido do Firestore!', 'success');
      return;
    } catch (err) {
      console.error('Erro ao remover integrante:', err);
      showToast('Erro ao remover integrante no Firestore', 'error');
      return;
    }
  }

  state.members = state.members.filter((m) => m.id !== String(memberId));
  saveLocalFallback();
  renderHeader();
  renderTeamMembersList();
  showToast('Integrante removido localmente!', 'success');
}

// Modal Escalar Equipe por Culto
function openRosterModal(cultoNum) {
  const weekObj = getCurrentWeekObj();
  if (!weekObj) return;

  state.rosterCultoNum = Number(cultoNum);
  state.rosterDraft = { ...(weekObj.rosters?.[cultoNum] || {}) };

  if ($('rosterModalTitle')) {
    $('rosterModalTitle').textContent = `Escalar Equipe — ${getCultoDisplayName(weekObj, cultoNum)}`;
  }
  if ($('rosterModalSubtitle')) {
    $('rosterModalSubtitle').textContent = `Semana ${weekObj.week} • Marque quem participa e ajuste a função se necessário`;
  }

  renderRosterAssignmentList();
  const modal = $('rosterModal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
}

function closeRosterModal() {
  const modal = $('rosterModal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  state.rosterCultoNum = null;
  state.rosterDraft = {};
}

function renderRosterAssignmentList() {
  const listEl = $('rosterAssignmentList');
  if (!listEl) return;

  if (!state.members.length) {
    listEl.innerHTML = `
      <div class="text-center py-6 space-y-2">
        <p class="text-xs text-slate-400">Nenhum integrante cadastrado ainda.</p>
        <button type="button" id="btnEmptyRosterAdd" class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-purple-600 text-white">
          Cadastrar Integrantes
        </button>
      </div>
    `;
    $('btnEmptyRosterAdd')?.addEventListener('click', () => {
      closeRosterModal();
      openTeamModal();
    });
    return;
  }

  listEl.innerHTML = state.members
    .map((m) => {
      const isChecked = Object.prototype.hasOwnProperty.call(state.rosterDraft, m.id);
      const currentRole = isChecked ? state.rosterDraft[m.id] : m.role;

      return `
        <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <label class="flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              data-roster-member-id="${m.id}"
              class="roster-member-checkbox w-4 h-4 accent-purple-600 rounded"
              ${isChecked ? 'checked' : ''}
            />
            <span class="font-bold text-sm text-slate-900 dark:text-white">${m.name}</span>
          </label>

          <input
            type="text"
            data-roster-role-for="${m.id}"
            value="${currentRole}"
            placeholder="Função neste culto"
            class="roster-role-input px-3 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 sm:w-44"
          />
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.roster-member-checkbox').forEach((cb) => {
    cb.addEventListener('change', (ev) => {
      const mid = String(ev.target.dataset.rosterMemberId);
      const roleInput = listEl.querySelector(`.roster-role-input[data-roster-role-for="${mid}"]`);
      if (ev.target.checked) {
        const member = getMembersById().get(mid);
        state.rosterDraft[mid] = (roleInput?.value || member?.role || 'vocal').trim();
      } else {
        delete state.rosterDraft[mid];
      }
    });
  });

  listEl.querySelectorAll('.roster-role-input').forEach((inp) => {
    inp.addEventListener('input', (ev) => {
      const mid = String(ev.target.dataset.rosterRoleFor);
      const cb = listEl.querySelector(`.roster-member-checkbox[data-roster-member-id="${mid}"]`);
      if (cb?.checked) {
        state.rosterDraft[mid] = ev.target.value;
      }
    });
  });
}

async function saveRosterModalChanges() {
  const cultoNum = state.rosterCultoNum;
  const weekObj = getCurrentWeekObj();
  if (!cultoNum || !weekObj || !state.schedule) return;

  const nextSchedule = structuredClone(state.schedule);
  const wIdx = nextSchedule.weeks.findIndex((w) => Number(w.week) === Number(weekObj.week));
  if (wIdx < 0) return;

  const targetWeek = ensureWeekStructure(nextSchedule.weeks[wIdx], weekObj.week);
  const cleanedRoster = {};
  for (const [mid, role] of Object.entries(state.rosterDraft || {})) {
    const member = getMembersById().get(String(mid));
    cleanedRoster[String(mid)] = String(role || member?.role || 'vocal').trim();
  }

  targetWeek.rosters[cultoNum] = cleanedRoster;
  nextSchedule.weeks[wIdx] = targetWeek;

  closeRosterModal();
  await persistSchedule(nextSchedule);
  renderWeekView();
  showToast('Equipe escalada no culto!', 'success');
}

// Modal Renomear Culto
function openRenameCultoModal(cultoNum) {
  const weekObj = getCurrentWeekObj();
  if (!weekObj) return;

  if ($('renameCultoNumInput')) $('renameCultoNumInput').value = String(cultoNum);
  if ($('renameCultoModalTitle')) {
    $('renameCultoModalTitle').textContent = `Renomear ${DEFAULT_CULTO_NAMES[cultoNum] || `Culto ${cultoNum}`}`;
  }
  if ($('renameCultoNameInput')) {
    $('renameCultoNameInput').value = getCultoDisplayName(weekObj, cultoNum);
  }

  const modal = $('renameCultoModal');
  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    $('renameCultoNameInput')?.focus();
  }
}

function closeRenameCultoModal() {
  const modal = $('renameCultoModal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

async function applyCultoName(cultoNum, newName) {
  const weekObj = getCurrentWeekObj();
  if (!weekObj || !state.schedule) return;

  const nextSchedule = structuredClone(state.schedule);
  const wIdx = nextSchedule.weeks.findIndex((w) => Number(w.week) === Number(weekObj.week));
  if (wIdx < 0) return;

  const targetWeek = ensureWeekStructure(nextSchedule.weeks[wIdx], weekObj.week);
  const trimmed = String(newName || '').trim();
  targetWeek.cultoNames[cultoNum] = trimmed || DEFAULT_CULTO_NAMES[cultoNum] || `Culto ${cultoNum}`;
  nextSchedule.weeks[wIdx] = targetWeek;

  closeRenameCultoModal();
  await persistSchedule(nextSchedule);
  renderWeekView();
  showToast('Nome do culto atualizado!', 'success');
}

// Modal Texto / WhatsApp / JSON
function openDataModal({ title, subtitle = '', text = '', mode = 'text', whatsappUrl = '' }) {
  state.jsonMode = mode;
  const modal = $('dataModal');
  if (!modal) return;

  if ($('dataModalTitle')) $('dataModalTitle').textContent = title;
  if ($('dataModalSubtitle')) $('dataModalSubtitle').textContent = subtitle;
  if ($('dataModalTextarea')) {
    $('dataModalTextarea').value = text;
    $('dataModalTextarea').readOnly = mode !== 'json-import';
  }

  const waBtn = $('btnModalWhatsAppLink');
  if (waBtn) {
    if (whatsappUrl) {
      waBtn.href = whatsappUrl;
      waBtn.classList.remove('hidden');
      waBtn.classList.add('inline-flex');
    } else {
      waBtn.classList.add('hidden');
      waBtn.classList.remove('inline-flex');
    }
  }

  const importBtn = $('btnImportJsonConfirm');
  if (importBtn) {
    importBtn.classList.toggle('hidden', mode !== 'json-import');
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeDataModal() {
  const modal = $('dataModal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function buildWhatsAppUrl(text) {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

// Ações principais
async function handleAutoDistributePending() {
  if (!state.schedule) return;
  const { schedule: updated, placedCount } = distributePendingSongsIntoSchedule(state.songs, state.schedule);
  if (placedCount === 0) {
    showToast('Não há músicas pendentes ou slots disponíveis para realocar.', 'info');
    return;
  }
  await persistSchedule(updated);
  renderWeekView();
  renderRepertoire();
  showToast(`${placedCount} música(s) pendente(s) distribuída(s) nas 12 semanas!`, 'success');
}

async function handleAssignPendingSongToCurrentWeek(songId) {
  const weekObj = getCurrentWeekObj();
  if (!weekObj || !state.schedule) return;

  const song = getSongsById().get(String(songId));
  if (!song) return;

  const nextSchedule = structuredClone(state.schedule);
  const wIdx = nextSchedule.weeks.findIndex((w) => Number(w.week) === Number(weekObj.week));
  if (wIdx < 0) return;

  const targetWeek = ensureWeekStructure(nextSchedule.weeks[wIdx], weekObj.week);
  const cultosOrder = ['1', '2', '3', ...(targetWeek.culto4Enabled ? ['4'] : [])];

  let placed = false;
  for (const cKey of cultosOrder) {
    const slots = targetWeek.cultos[cKey] || [];
    const emptyIdx = slots.findIndex(
      (s) => !s.songId && (s.requiredCategory === 'any' || s.requiredCategory === song.category)
    );
    if (emptyIdx >= 0) {
      slots[emptyIdx].songId = song.id;
      placed = true;
      break;
    }
  }

  if (!placed) {
    // Se não houver slot vazio compatível, abre o modal de troca para o usuário escolher o slot
    openSwapModal({
      mode: 'replace',
      cultoNum: 1,
      slotIndex: song.category === 'hino' ? 3 : 0,
      requiredCategory: song.category,
      slotLabel: `Alocar "${song.title}"`,
    });
    if ($('swapSearchInput')) {
      $('swapSearchInput').value = song.title;
      renderSwapSuggestions();
    }
    return;
  }

  nextSchedule.weeks[wIdx] = targetWeek;
  await persistSchedule(nextSchedule);
  renderWeekView();
  renderRepertoire();
  showToast(`"${song.title}" alocada na Semana ${targetWeek.week}!`, 'success');
}

async function handleResetSchedule() {
  const ok = window.confirm('Gerar novamente toda a escala de 12 semanas a partir do repertório atual?');
  if (!ok) return;

  const fresh = generateTwelveWeekSchedule(state.songs);
  await persistSchedule(fresh);
  renderWeekView();
  renderRepertoire();
  showToast('Escala de 12 semanas gerada novamente!', 'success');
}

async function handleToggleCulto4() {
  const weekObj = getCurrentWeekObj();
  if (!weekObj || !state.schedule) return;

  const nextSchedule = structuredClone(state.schedule);
  const wIdx = nextSchedule.weeks.findIndex((w) => Number(w.week) === Number(weekObj.week));
  if (wIdx < 0) return;

  const targetWeek = ensureWeekStructure(nextSchedule.weeks[wIdx], weekObj.week);
  targetWeek.culto4Enabled = !targetWeek.culto4Enabled;
  nextSchedule.weeks[wIdx] = targetWeek;

  await persistSchedule(nextSchedule);
  renderWeekView();
  showToast(targetWeek.culto4Enabled ? 'Culto 4 ativado na semana!' : 'Culto 4 ocultado na semana.', 'info');
}

async function handleClearSlot(cultoNum, slotIndex) {
  const weekObj = getCurrentWeekObj();
  if (!weekObj || !state.schedule) return;

  const nextSchedule = structuredClone(state.schedule);
  const wIdx = nextSchedule.weeks.findIndex((w) => Number(w.week) === Number(weekObj.week));
  if (wIdx < 0) return;

  const targetWeek = ensureWeekStructure(nextSchedule.weeks[wIdx], weekObj.week);
  const list = targetWeek.cultos[cultoNum] || [];

  if (Number(cultoNum) === 4) {
    list.splice(slotIndex, 1);
  } else if (list[slotIndex]) {
    list[slotIndex].songId = null;
  }

  nextSchedule.weeks[wIdx] = targetWeek;
  await persistSchedule(nextSchedule);
  renderWeekView();
  renderRepertoire();
  showToast('Slot atualizado.', 'info');
}

async function handleToggleRehearsalCheck(songId, checked) {
  const weekObj = getCurrentWeekObj();
  if (!weekObj || !state.schedule) return;

  const nextSchedule = structuredClone(state.schedule);
  const wIdx = nextSchedule.weeks.findIndex((w) => Number(w.week) === Number(weekObj.week));
  if (wIdx < 0) return;

  const targetWeek = ensureWeekStructure(nextSchedule.weeks[wIdx], weekObj.week);
  targetWeek.rehearsalChecked[String(songId)] = Boolean(checked);
  nextSchedule.weeks[wIdx] = targetWeek;

  await persistSchedule(nextSchedule);
  renderRehearsalChecklist(targetWeek, getSongsById());
}

async function handleClearRehearsalCheck() {
  const weekObj = getCurrentWeekObj();
  if (!weekObj || !state.schedule) return;

  const nextSchedule = structuredClone(state.schedule);
  const wIdx = nextSchedule.weeks.findIndex((w) => Number(w.week) === Number(weekObj.week));
  if (wIdx < 0) return;

  const targetWeek = ensureWeekStructure(nextSchedule.weeks[wIdx], weekObj.week);
  targetWeek.rehearsalChecked = {};
  nextSchedule.weeks[wIdx] = targetWeek;

  await persistSchedule(nextSchedule);
  renderWeekView();
  showToast('Marcações de ensaio limpas!', 'info');
}

// Eventos
function bindEvents() {
  $('btnToggleTheme')?.addEventListener('click', () => {
    applyTheme(!document.documentElement.classList.contains('dark'));
  });

  $('btnPrevWeek')?.addEventListener('click', () => {
    state.selectedWeek = state.selectedWeek > 1 ? state.selectedWeek - 1 : TOTAL_WEEKS;
    renderWeekView();
  });

  $('btnNextWeek')?.addEventListener('click', () => {
    state.selectedWeek = state.selectedWeek < TOTAL_WEEKS ? state.selectedWeek + 1 : 1;
    renderWeekView();
  });

  $('weekTabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-week-tab');
    if (!btn) return;
    state.selectedWeek = Number(btn.dataset.week) || 1;
    renderWeekView();
  });

  $('btnAutoDistributePending')?.addEventListener('click', handleAutoDistributePending);

  $('pendingSongsChips')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-assign-pending');
    if (!btn) return;
    handleAssignPendingSongToCurrentWeek(btn.dataset.pendingSongId);
  });

  $('btnResetSchedule')?.addEventListener('click', handleResetSchedule);
  $('btnToggleCulto4')?.addEventListener('click', handleToggleCulto4);
  $('btnRemoveCulto4')?.addEventListener('click', handleToggleCulto4);
  $('btnAddCulto4Song')?.addEventListener('click', () => openSwapModal({ mode: 'addCulto4' }));

  // Delegação nos cultos (trocar, limpar, escalar, compartilhar, renomear)
  document.addEventListener('click', (e) => {
    const swapBtn = e.target.closest('.btn-swap-slot');
    if (swapBtn) {
      const cNum = Number(swapBtn.dataset.swapCulto);
      const sIdx = Number(swapBtn.dataset.swapIndex);
      const weekObj = getCurrentWeekObj();
      const slot = weekObj?.cultos?.[cNum]?.[sIdx];
      openSwapModal({
        mode: 'replace',
        cultoNum: cNum,
        slotIndex: sIdx,
        requiredCategory: slot?.requiredCategory || 'any',
        slotLabel: slot?.label || `Música ${sIdx + 1}`,
      });
      return;
    }

    const clearBtn = e.target.closest('.btn-clear-slot');
    if (clearBtn) {
      handleClearSlot(Number(clearBtn.dataset.clearCulto), Number(clearBtn.dataset.clearIndex));
      return;
    }

    const rosterBtn = e.target.closest('.btn-roster-culto');
    if (rosterBtn) {
      openRosterModal(Number(rosterBtn.dataset.rosterCulto));
      return;
    }

    const shareBtn = e.target.closest('.btn-share-culto');
    if (shareBtn) {
      const cNum = Number(shareBtn.dataset.shareCulto);
      const weekObj = getCurrentWeekObj();
      if (!weekObj) return;
      const text = formatCultoWhatsAppText(weekObj, cNum, getSongsById(), getMembersById());
      openDataModal({
        title: `WhatsApp — ${getCultoDisplayName(weekObj, cNum)}`,
        subtitle: `Semana ${weekObj.week}`,
        text,
        mode: 'whatsapp',
        whatsappUrl: buildWhatsAppUrl(text),
      });
      return;
    }

    const renameBtn = e.target.closest('.btn-rename-culto');
    if (renameBtn) {
      openRenameCultoModal(Number(renameBtn.dataset.renameCulto));
      return;
    }

    const editSongBtn = e.target.closest('.btn-edit-song');
    if (editSongBtn) {
      const song = getSongsById().get(String(editSongBtn.dataset.editSongId));
      if (song) openSongFormModal(song);
      return;
    }

    const deleteSongBtn = e.target.closest('.btn-delete-song');
    if (deleteSongBtn) {
      handleDeleteSong(deleteSongBtn.dataset.deleteSongId);
      return;
    }

    const deleteMemberBtn = e.target.closest('.btn-delete-member');
    if (deleteMemberBtn) {
      handleDeleteMember(deleteMemberBtn.dataset.deleteMemberId);
    }
  });

  // Checklist de ensaio
  $('rehearsalChecklist')?.addEventListener('change', (e) => {
    const cb = e.target.closest('.rehearsal-checkbox');
    if (!cb) return;
    handleToggleRehearsalCheck(cb.dataset.rehearsalSongId, cb.checked);
  });
  $('btnClearRehearsalCheck')?.addEventListener('click', handleClearRehearsalCheck);

  // Filtros do repertório
  $('searchRepertoire')?.addEventListener('input', renderRepertoire);
  $('filterCategory')?.addEventListener('change', renderRepertoire);
  $('filterTag')?.addEventListener('change', renderRepertoire);
  $('btnOpenAddSong')?.addEventListener('click', () => openSongFormModal(null));

  // Modal Swap
  $('btnCloseSwapModal')?.addEventListener('click', closeSwapModal);
  $('swapSearchInput')?.addEventListener('input', renderSwapSuggestions);
  $('swapCategorySelect')?.addEventListener('change', renderSwapSuggestions);
  $('swapSuggestionsList')?.addEventListener('click', (e) => {
    const pickBtn = e.target.closest('.btn-pick-swap-song');
    if (!pickBtn) return;
    handlePickSwapSong(pickBtn.dataset.pickSongId);
  });

  // Modal Song Form
  $('btnCloseSongFormModal')?.addEventListener('click', closeSongFormModal);
  $('btnCancelSongForm')?.addEventListener('click', closeSongFormModal);
  $('songForm')?.addEventListener('submit', handleSongFormSubmit);

  // Modal Equipe
  $('btnOpenTeamModal')?.addEventListener('click', openTeamModal);
  $('btnCloseTeamModal')?.addEventListener('click', closeTeamModal);
  $('memberForm')?.addEventListener('submit', handleMemberFormSubmit);
  $('memberRoleSelect')?.addEventListener('change', (e) => {
    $('customRoleWrapper')?.classList.toggle('hidden', e.target.value !== 'Outra');
  });

  // Modal Roster
  $('btnCloseRosterModal')?.addEventListener('click', closeRosterModal);
  $('btnSaveRosterModal')?.addEventListener('click', saveRosterModalChanges);
  $('btnRosterManageTeam')?.addEventListener('click', () => {
    closeRosterModal();
    openTeamModal();
  });
  $('btnRosterShareWhatsApp')?.addEventListener('click', async () => {
    await saveRosterModalChanges();
    const weekObj = getCurrentWeekObj();
    if (!weekObj || !state.rosterCultoNum) return;
    const text = formatCultoWhatsAppText(weekObj, state.rosterCultoNum, getSongsById(), getMembersById());
    openDataModal({
      title: `WhatsApp — ${getCultoDisplayName(weekObj, state.rosterCultoNum)}`,
      subtitle: `Semana ${weekObj.week}`,
      text,
      mode: 'whatsapp',
      whatsappUrl: buildWhatsAppUrl(text),
    });
  });

  // Modal Renomear Culto
  $('btnCloseRenameCultoModal')?.addEventListener('click', closeRenameCultoModal);
  $('btnCancelRenameCulto')?.addEventListener('click', closeRenameCultoModal);
  $('btnResetCultoName')?.addEventListener('click', () => {
    const cNum = Number($('renameCultoNumInput')?.value || 1);
    applyCultoName(cNum, DEFAULT_CULTO_NAMES[cNum]);
  });
  $('renameCultoForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const cNum = Number($('renameCultoNumInput')?.value || 1);
    const val = $('renameCultoNameInput')?.value || '';
    applyCultoName(cNum, val);
  });

  // Resumo da Semana p/ WhatsApp & JSON / Backup
  $('btnExportWeekText')?.addEventListener('click', () => {
    const weekObj = getCurrentWeekObj();
    if (!weekObj) return;
    const text = formatWeekWhatsAppText(weekObj, getSongsById(), getMembersById());
    openDataModal({
      title: `Resumo da Semana ${weekObj.week} — WhatsApp`,
      subtitle: 'Copie ou abra direto no WhatsApp',
      text,
      mode: 'whatsapp',
      whatsappUrl: buildWhatsAppUrl(text),
    });
  });

  $('btnOpenJsonModal')?.addEventListener('click', () => {
    const backupObj = {
      exportedAt: new Date().toISOString(),
      schedule: state.schedule,
      songsCount: state.songs.length,
      membersCount: state.members.length,
    };
    openDataModal({
      title: 'JSON / Backup da Escala (12 Semanas)',
      subtitle: 'Cole um JSON de escala válido e clique em "Importar JSON" para restaurar',
      text: JSON.stringify(backupObj, null, 2),
      mode: 'json-import',
    });
  });

  $('btnCloseDataModal')?.addEventListener('click', closeDataModal);
  $('btnCopyModalText')?.addEventListener('click', async () => {
    const txt = $('dataModalTextarea')?.value || '';
    try {
      await navigator.clipboard.writeText(txt);
      showToast('Copiado para a área de transferência!', 'success');
    } catch (_) {
      $('dataModalTextarea')?.select();
      document.execCommand('copy');
      showToast('Texto selecionado/copiado!', 'success');
    }
  });

  $('btnImportJsonConfirm')?.addEventListener('click', async () => {
    const raw = $('dataModalTextarea')?.value || '';
    try {
      const parsed = JSON.parse(raw);
      const candidateSchedule = parsed?.schedule || parsed;
      const norm = normalizeScheduleDoc(candidateSchedule);
      if (!norm) {
        showToast('JSON inválido: não contém uma escala com "weeks" válida.', 'error');
        return;
      }
      await persistSchedule(norm);
      closeDataModal();
      renderWeekView();
      renderRepertoire();
      showToast('Escala importada com sucesso!', 'success');
    } catch (err) {
      console.error('Erro ao importar JSON:', err);
      showToast('JSON malformado. Verifique a sintaxe.', 'error');
    }
  });
}

// Listeners em tempo real do Firestore
function startRealtimeListeners() {
  if (!db) {
    if (!state.schedule) {
      state.schedule = generateTwelveWeekSchedule(state.songs);
    }
    renderHeader();
    renderWeekView();
    renderRepertoire();
    return;
  }

  // 1. Coleção musicas
  onSnapshot(
    collection(db, 'musicas'),
    (snap) => {
      state.songs = snap.docs.map((d, idx) => normalizeSong({ id: d.id, ...d.data() }, idx));
      saveLocalFallback();
      renderRepertoire();
      renderWeekView();
    },
    (err) => {
      console.error('Erro no listener de musicas:', err);
      showToast('Erro ao ler coleção "musicas" no Firestore', 'error');
    }
  );

  // 2. Coleção membrosEquipe
  onSnapshot(
    collection(db, 'membrosEquipe'),
    (snap) => {
      state.members = snap.docs.map((d, idx) => normalizeMember({ id: d.id, ...d.data() }, idx));
      saveLocalFallback();
      renderHeader();
      renderTeamMembersList();
      renderWeekView();
    },
    (err) => {
      console.error('Erro no listener de membrosEquipe:', err);
      showToast('Erro ao ler coleção "membrosEquipe" no Firestore', 'error');
    }
  );

  // 3. Documento escalas12Semanas/principal
  const scheduleDocRef = doc(db, SCHEDULE_DOC_PATH[0], SCHEDULE_DOC_PATH[1]);
  onSnapshot(
    scheduleDocRef,
    async (snap) => {
      if (snap.exists()) {
        const norm = normalizeScheduleDoc(snap.data());
        if (norm) {
          state.schedule = norm;
          saveLocalFallback();
          renderWeekView();
          renderRepertoire();
          return;
        }
      }

      // Se o documento ainda não existe, gera uma escala inicial e salva
      const initial = generateTwelveWeekSchedule(state.songs);
      state.schedule = initial;
      saveLocalFallback();
      renderWeekView();
      renderRepertoire();

      try {
        await setDoc(scheduleDocRef, {
          ...initial,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Não foi possível criar escalas12Semanas/principal automaticamente:', err);
      }
    },
    (err) => {
      console.error('Erro no listener de escalas12Semanas/principal:', err);
      showToast('Erro ao ler escala no Firestore', 'error');
    }
  );
}

// Inicialização
initTheme();
loadLocalFallback();
bindEvents();
renderHeader();
renderWeekView();
renderRepertoire();
startRealtimeListeners();