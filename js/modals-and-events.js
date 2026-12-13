import { addDoc, deleteDoc, doc, updateDoc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { db } from '../firebase-config.js';
import {
  AVAILABLE_TAGS,
  DEFAULT_CULTO_NAMES,
  DEFAULT_ROLES,
  escapeHtml,
  isExcludedFromAuto,
  membrosRef,
  musicasRef,
  normalizeTags,
  showToast,
  sortSongsLiturgicalAndTonal,
  THEME_KEY,
  toneDistance,
} from './config.js';
import {
  generateDefaultSchedule,
  getCultoName,
  getCultoRoster,
  getPendingSongs,
  getSongById,
  getWeeklyRehearsalItems,
  loadFromFirestore,
  saveScheduleToFirestore,
  state,
} from './state-and-schedule.js';
import { renderAll } from './ui-render.js';

let swapContext = null;
let rosterModalCulto = null;
let rosterDraft = [];

function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.classList.toggle('dark', isDark);
  document.getElementById('iconSun').classList.toggle('hidden', !isDark);
  document.getElementById('iconMoon').classList.toggle('hidden', isDark);
  localStorage.setItem(THEME_KEY, theme);
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  applyTheme(saved === 'light' || saved === 'dark' ? saved : 'dark');
}

function openRenameCultoModal(cultoNum) {
  const num = Number(cultoNum);
  if (![1, 2, 3, 4].includes(num)) return;
  document.getElementById('renameCultoNumInput').value = String(num);
  document.getElementById('renameCultoModalTitle').textContent = `Renomear ${DEFAULT_CULTO_NAMES[num]}`;
  document.getElementById('renameCultoNameInput').value = getCultoName(num);
  const modal = document.getElementById('renameCultoModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  document.getElementById('renameCultoNameInput').focus();
}

function closeRenameCultoModal() {
  const modal = document.getElementById('renameCultoModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

async function handleRenameCultoSubmit(e) {
  e.preventDefault();
  const num = Number(document.getElementById('renameCultoNumInput').value);
  if (![1, 2, 3, 4].includes(num)) return;
  const typed = document.getElementById('renameCultoNameInput').value.trim();
  state.cultoNames[num] = typed || DEFAULT_CULTO_NAMES[num];
  closeRenameCultoModal();
  renderAll();
  await saveScheduleToFirestore();
  showToast(`Nome atualizado para "${getCultoName(num)}".`);
}

function toggleCustomRoleInput() {
  const roleVal = document.getElementById('memberRoleSelect').value;
  document.getElementById('customRoleWrapper').classList.toggle('hidden', roleVal !== 'Outra');
}

function renderTeamMembersList() {
  document.getElementById('headerTeamCount').textContent = state.team.length;
  const listEl = document.getElementById('teamMembersList');
  if (state.team.length === 0) {
    listEl.innerHTML = `<p class="text-sm text-slate-500 dark:text-slate-400 text-center py-6">Nenhum integrante cadastrado ainda. Adicione acima.</p>`;
    return;
  }

  listEl.innerHTML = state.team
    .map(
      (m) => `
      <div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80">
        <div>
          <p class="text-sm font-bold">${escapeHtml(m.name)}</p>
          <p class="text-xs text-slate-500 dark:text-slate-400">Função padrão: <span class="font-semibold text-purple-600 dark:text-purple-400">${escapeHtml(m.role)}</span></p>
        </div>
        <button
          type="button"
          data-delete-member="${escapeHtml(m.id)}"
          class="btn-delete-member px-2.5 py-1 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 transition"
        >
          Remover
        </button>
      </div>
    `
    )
    .join('');
}

function openTeamModal() {
  renderTeamMembersList();
  toggleCustomRoleInput();
  const modal = document.getElementById('teamModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  document.getElementById('memberNameInput').focus();
}

function closeTeamModal() {
  const modal = document.getElementById('teamModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

async function handleAddMember(e) {
  e.preventDefault();
  const name = document.getElementById('memberNameInput').value.trim();
  if (!name) return;
  let role = document.getElementById('memberRoleSelect').value;
  if (role === 'Outra') {
    role = document.getElementById('memberCustomRoleInput').value.trim() || 'apoio';
  }

  try {
    const docRef = await addDoc(membrosRef, {
      nome: name,
      funcao: role,
      ativo: true,
    });
    state.team.push({ id: docRef.id, name, role, ativo: true });
    state.team.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    document.getElementById('memberForm').reset();
    toggleCustomRoleInput();
    renderTeamMembersList();
    renderAll();
    showToast(`"${name}" adicionado à equipe.`);
  } catch (err) {
    console.error('Erro ao adicionar integrante:', err);
    showToast(`Erro ao salvar integrante: ${err.message}`, 'warning');
  }
}

async function handleDeleteMember(memberId) {
  const member = state.team.find((m) => m.id === memberId);
  if (!member) return;
  try {
    await deleteDoc(doc(db, 'membrosEquipe', memberId));
    state.team = state.team.filter((m) => m.id !== memberId);
    state.weeks.forEach((w) => {
      [1, 2, 3, 4].forEach((num) => {
        const cKey = `culto${num}`;
        if (Array.isArray(w[cKey]?.equipe)) {
          w[cKey].equipe = w[cKey].equipe.filter((item) => item.memberId !== memberId);
        }
      });
    });
    await saveScheduleToFirestore(false);
    renderTeamMembersList();
    renderAll();
    showToast(`"${member.name}" removido da equipe.`);
  } catch (err) {
    console.error('Erro ao remover integrante:', err);
    showToast(`Erro ao remover integrante: ${err.message}`, 'warning');
  }
}

function openRosterModal(cultoNum) {
  const week = state.weeks[state.selectedWeek - 1];
  if (!week) return;
  rosterModalCulto = Number(cultoNum);
  const currentRoster = getCultoRoster(week, rosterModalCulto);
  rosterDraft = currentRoster.map((r) => ({ memberId: r.memberId, role: r.role }));

  document.getElementById('rosterModalTitle').textContent = `Escalar Equipe — ${getCultoName(rosterModalCulto)}`;
  document.getElementById('rosterModalSubtitle').textContent =
    `Semana ${week.weekNumber} • ${getCultoName(rosterModalCulto)}`;

  renderRosterAssignmentList();
  const modal = document.getElementById('rosterModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeRosterModal() {
  const modal = document.getElementById('rosterModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  rosterModalCulto = null;
  rosterDraft = [];
}

function renderRosterAssignmentList() {
  const container = document.getElementById('rosterAssignmentList');
  if (state.team.length === 0) {
    container.innerHTML = `
      <div class="text-center py-8 space-y-2">
        <p class="text-sm text-slate-500 dark:text-slate-400">Nenhum integrante cadastrado na equipe ainda.</p>
        <button type="button" id="btnRosterEmptyAdd" class="px-4 py-2 rounded-xl text-xs font-semibold bg-purple-600 text-white">Cadastrar Integrantes</button>
      </div>
    `;
    return;
  }

  container.innerHTML = state.team
    .map((member) => {
      const assigned = rosterDraft.find((d) => d.memberId === member.id);
      const isChecked = Boolean(assigned);
      const activeRole = assigned ? assigned.role : member.role;
      const roleOptions = [...new Set([...DEFAULT_ROLES, member.role, activeRole].filter(Boolean))];

      return `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl border transition ${
          isChecked
            ? 'bg-purple-50/70 dark:bg-purple-950/30 border-purple-300 dark:border-purple-700'
            : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700'
        }">
          <label class="flex items-center gap-3 cursor-pointer flex-1 min-w-0">
            <input
              type="checkbox"
              data-roster-member="${escapeHtml(member.id)}"
              ${isChecked ? 'checked' : ''}
              class="roster-member-checkbox w-4 h-4 accent-purple-600 rounded cursor-pointer"
            />
            <div class="min-w-0">
              <p class="text-sm font-bold truncate">${escapeHtml(member.name)}</p>
              <p class="text-[11px] text-slate-500 dark:text-slate-400">Padrão: ${escapeHtml(member.role)}</p>
            </div>
          </label>
          <div class="flex items-center gap-2 pl-7 sm:pl-0">
            <span class="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Função:</span>
            <select
              data-roster-role-for="${escapeHtml(member.id)}"
              ${!isChecked ? 'disabled' : ''}
              class="roster-role-select px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-45"
            >
              ${roleOptions
                .map((r) => `<option value="${escapeHtml(r)}" ${r === activeRole ? 'selected' : ''}>${escapeHtml(r)}</option>`)
                .join('')}
            </select>
          </div>
        </div>
      `;
    })
    .join('');
}

async function saveRosterDraft() {
  const week = state.weeks[state.selectedWeek - 1];
  if (!week || !rosterModalCulto) return false;
  const cKey = `culto${rosterModalCulto}`;
  week[cKey].equipe = rosterDraft.map((d) => ({ memberId: d.memberId, role: d.role }));
  renderAll();
  await saveScheduleToFirestore();
  return true;
}

function buildCultoWhatsAppText(week, cultoNum) {
  const cKey = `culto${cultoNum}`;
  const cultoLabel = getCultoName(cultoNum);
  const month = Math.ceil(week.weekNumber / 4);
  const lines = [`*${cultoLabel} — Semana ${week.weekNumber} (Mês ${month})*`, ''];

  lines.push('*Repertório:*');
  if (cultoNum === 1) {
    const louvores = (week.culto1.louvores || []).map(getSongById).filter(Boolean);
    louvores.forEach((s, idx) => {
      lines.push(`${idx + 1}. ${s.title}${s.tone ? ` (Tom: ${s.tone})` : ''} — Louvor`);
    });
    const hino = getSongById(week.culto1.hino);
    if (hino) {
      lines.push(`${louvores.length + 1}. ${hino.title}${hino.tone ? ` (Tom: ${hino.tone})` : ''} — Hino CC`);
    }
  } else if (cultoNum === 2) {
    const l = getSongById(week.culto2.louvor);
    const h = getSongById(week.culto2.hino);
    if (l) lines.push(`1. ${l.title}${l.tone ? ` (Tom: ${l.tone})` : ''} — Louvor`);
    if (h) lines.push(`2. ${h.title}${h.tone ? ` (Tom: ${h.tone})` : ''} — Hino CC`);
  } else if (cultoNum === 3) {
    const l = getSongById(week.culto3.louvor);
    if (l) lines.push(`1. ${l.title}${l.tone ? ` (Tom: ${l.tone})` : ''} — Louvor`);
  } else if (cultoNum === 4) {
    const songs = (week[cKey]?.musicas || []).map(getSongById).filter(Boolean);
    if (songs.length === 0) {
      lines.push('_Nenhuma música cadastrada ainda._');
    } else {
      songs.forEach((s, idx) => {
        const tipo = s.category === 'hino' ? 'Hino CC' : 'Louvor';
        lines.push(`${idx + 1}. ${s.title}${s.tone ? ` (Tom: ${s.tone})` : ''} — ${tipo}`);
      });
    }
  }

  const roster = getCultoRoster(week, cultoNum);
  lines.push('', '*Equipe Escalada:*');
  if (roster.length === 0) {
    lines.push('_Equipe ainda não definida._');
  } else {
    roster.forEach((person) => {
      lines.push(`• ${person.name} — ${person.role}`);
    });
  }

  return lines.join('\n');
}

function openWhatsAppShareModal(cultoNum) {
  const week = state.weeks[state.selectedWeek - 1];
  if (!week) return;
  const text = buildCultoWhatsAppText(week, cultoNum);
  const cultoLabel = getCultoName(cultoNum);

  document.getElementById('dataModalTitle').textContent = `Compartilhar no WhatsApp — ${cultoLabel}`;
  document.getElementById('dataModalSubtitle').textContent =
    `Semana ${week.weekNumber} • ${cultoLabel} (repertório + equipe)`;
  const textarea = document.getElementById('dataModalTextarea');
  textarea.value = text;
  textarea.readOnly = false;

  const waLink = document.getElementById('btnModalWhatsAppLink');
  waLink.href = `https://wa.me/?text=${encodeURIComponent(text)}`;
  waLink.classList.remove('hidden');
  waLink.classList.add('inline-flex');

  document.getElementById('btnCopyModalText').classList.remove('hidden');
  document.getElementById('btnImportJsonConfirm').classList.add('hidden');

  const modal = document.getElementById('dataModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function openSwapModal(payload) {
  swapContext = payload;
  const week = state.weeks[payload.weekNumber - 1];
  const cultoLabel = getCultoName(payload.culto);
  document.getElementById('swapModalTitle').textContent =
    payload.culto === 4 && payload.isNew ? `Adicionar Música — ${cultoLabel}` : `Trocar Música — ${cultoLabel}`;
  document.getElementById('swapModalContext').textContent =
    `Semana ${payload.weekNumber} • ${cultoLabel}`;

  const catRow = document.getElementById('swapCategoryFilterRow');
  const catSelect = document.getElementById('swapCategorySelect');
  if (payload.category === 'all') {
    catRow.classList.remove('hidden');
    catRow.classList.add('flex');
    catSelect.value = 'all';
  } else {
    catRow.classList.add('hidden');
    catRow.classList.remove('flex');
  }

  const searchInput = document.getElementById('swapSearchInput');
  searchInput.value = '';
  renderSwapSuggestions(week);

  const modal = document.getElementById('swapModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
  searchInput.focus();
}

function closeSwapModal() {
  const modal = document.getElementById('swapModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
  swapContext = null;
}

function renderSwapSuggestions(week) {
  if (!swapContext) return;
  const query = document.getElementById('swapSearchInput').value.trim().toLowerCase();
  const selectedCatFilter =
    swapContext.category === 'all' ? document.getElementById('swapCategorySelect').value : swapContext.category;

  let anchorSong = null;
  if (swapContext.culto === 1 && typeof swapContext.index === 'number' && swapContext.index > 0) {
    anchorSong = getSongById(week.culto1.louvores[swapContext.index - 1]);
  } else if (swapContext.culto === 1 && swapContext.index === 'hino') {
    const lastLouvorId = week.culto1.louvores[week.culto1.louvores.length - 1];
    anchorSong = getSongById(lastLouvorId);
  } else if (swapContext.culto === 2 && swapContext.index === 'hino') {
    anchorSong = getSongById(week.culto2.louvor);
  }

  const candidates = state.songs.filter((song) => {
    if (selectedCatFilter !== 'all' && song.category !== selectedCatFilter) return false;
    if (query) {
      const hay = [song.title, song.version, song.tone, song.category, ...(song.tags || [])]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  candidates.sort((a, b) => {
    const aEx = isExcludedFromAuto(a) ? 1 : 0;
    const bEx = isExcludedFromAuto(b) ? 1 : 0;
    if (aEx !== bEx) return aEx - bEx;

    if (swapContext.culto === 3) {
      const aPrimeira = (a.tags || []).includes('primeira') ? 0 : 1;
      const bPrimeira = (b.tags || []).includes('primeira') ? 0 : 1;
      if (aPrimeira !== bPrimeira) return aPrimeira - bPrimeira;
    }

    if (anchorSong && anchorSong.tone && song.tone) {
      const distA = toneDistance(anchorSong.tone, a.tone);
      const distB = toneDistance(anchorSong.tone, b.tone);
      if (distA !== distB) return distA - distB;
    }

    return a.title.localeCompare(b.title, 'pt-BR');
  });

  const listEl = document.getElementById('swapSuggestionsList');
  if (candidates.length === 0) {
    listEl.innerHTML = `<p class="text-sm text-slate-500 dark:text-slate-400 text-center py-6">Nenhuma música encontrada.</p>`;
    return;
  }

  listEl.innerHTML = candidates
    .map((song) => {
      const tagsText = (song.tags || []).map((t) => `#${t}`).join(' ');
      const exBadge = isExcludedFromAuto(song)
        ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">Fora da auto</span>`
        : '';
      return `
        <button
          type="button"
          data-pick-song="${escapeHtml(song.id)}"
          class="btn-pick-swap-song w-full text-left p-3 rounded-xl border border-slate-200/90 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-indigo-600 bg-slate-50/60 dark:bg-slate-800/40 hover:bg-indigo-50/50 dark:hover:bg-indigo-950/30 transition flex items-center justify-between gap-3"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-sm font-bold truncate">${escapeHtml(song.title)}</span>
              ${song.tone ? `<span class="px-2 py-0.5 rounded text-[11px] font-bold bg-slate-900 text-white dark:bg-white dark:text-slate-900">${escapeHtml(song.tone)}</span>` : ''}
              ${exBadge}
            </div>
            <p class="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              ${song.version ? `${escapeHtml(song.version)} • ` : ''}${escapeHtml(tagsText || song.category)}
            </p>
          </div>
          <span class="text-xs font-semibold text-indigo-600 dark:text-indigo-400 shrink-0">Selecionar →</span>
        </button>
      `;
    })
    .join('');
}

async function applySwapSelection(songId) {
  if (!swapContext) return;
  const week = state.weeks[swapContext.weekNumber - 1];
  if (!week) return;

  if (swapContext.culto === 1) {
    if (swapContext.index === 'hino') {
      week.culto1.hino = songId;
    } else {
      week.culto1.louvores[swapContext.index] = songId;
    }
  } else if (swapContext.culto === 2) {
    if (swapContext.index === 'hino') {
      week.culto2.hino = songId;
    } else {
      week.culto2.louvor = songId;
    }
  } else if (swapContext.culto === 3) {
    week.culto3.louvor = songId;
  } else if (swapContext.culto === 4) {
    week.culto4.enabled = true;
    if (!Array.isArray(week.culto4.musicas)) week.culto4.musicas = [];
    if (swapContext.isNew || swapContext.index === 'new') {
      week.culto4.musicas.push(songId);
    } else {
      week.culto4.musicas[swapContext.index] = songId;
    }
  }

  closeSwapModal();
  renderAll();
  await saveScheduleToFirestore();
  showToast('Escala atualizada e salva no Firestore.');
}

function renderTagCheckboxes(selectedTags = []) {
  const container = document.getElementById('songTagsCheckboxes');
  container.innerHTML = AVAILABLE_TAGS.map((tag) => {
    const checked = selectedTags.includes(tag);
    return `
      <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition ${
        checked
          ? 'bg-indigo-600 text-white border-indigo-600'
          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
      }">
        <input type="checkbox" name="songTag" value="${tag}" ${checked ? 'checked' : ''} class="sr-only song-tag-checkbox" />
        <span>#${tag}</span>
      </label>
    `;
  }).join('');
}

function openSongFormModal(songId = null) {
  const modal = document.getElementById('songFormModal');
  const form = document.getElementById('songForm');
  form.reset();

  if (songId) {
    const song = getSongById(songId);
    if (!song) return;
    document.getElementById('songFormModalTitle').textContent = 'Editar Música';
    document.getElementById('songFormId').value = song.id;
    document.getElementById('songTitleInput').value = song.title;
    document.getElementById('songCategorySelect').value = song.category;
    document.getElementById('songToneInput').value = song.tone || '';
    document.getElementById('songVersionInput').value = song.version || '';
    document.getElementById('songExcludedCheckbox').checked = isExcludedFromAuto(song);
    renderTagCheckboxes(song.tags || []);
  } else {
    document.getElementById('songFormModalTitle').textContent = 'Nova Música';
    document.getElementById('songFormId').value = '';
    document.getElementById('songExcludedCheckbox').checked = false;
    renderTagCheckboxes([]);
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
  document.getElementById('songTitleInput').focus();
}

function closeSongFormModal() {
  const modal = document.getElementById('songFormModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

async function handleSongFormSubmit(e) {
  e.preventDefault();
  const id = document.getElementById('songFormId').value.trim();
  const title = document.getElementById('songTitleInput').value.trim();
  if (!title) return;

  const category = document.getElementById('songCategorySelect').value;
  const tone = document.getElementById('songToneInput').value.trim();
  const version = document.getElementById('songVersionInput').value.trim();
  const foraDasEscalas = document.getElementById('songExcludedCheckbox').checked;
  const tags = Array.from(document.querySelectorAll('.song-tag-checkbox:checked')).map((cb) => cb.value);
  if (category === 'hino' && !tags.includes('hino')) {
    tags.push('hino');
  }

  const firestorePayload = {
    titulo: title,
    categoria: category,
    category,
    tom: tone,
    versao: version,
    tags,
    foraDasEscalas,
  };

  try {
    if (id) {
      await updateDoc(doc(db, 'musicas', id), firestorePayload);
      const idx = state.songs.findIndex((s) => s.id === id);
      if (idx >= 0) {
        state.songs[idx] = { ...state.songs[idx], title, category, tone, version, tags, foraDasEscalas };
      }
      showToast('Música atualizada no Firestore.');
    } else {
      const created = await addDoc(musicasRef, {
        ...firestorePayload,
        fase: 'pronta',
        observacoes: '',
      });
      state.songs.push({
        id: created.id,
        title,
        category,
        tone,
        version,
        tags,
        foraDasEscalas,
        fase: 'pronta',
        observacoes: '',
      });
      showToast('Música cadastrada no Firestore.');
    }

    state.songs.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
    closeSongFormModal();
    renderAll();
  } catch (err) {
    console.error('Erro ao salvar música:', err);
    showToast(`Erro ao salvar no Firestore: ${err.message}`, 'warning');
  }
}

async function allocatePendingSongToCurrentWeek(songId) {
  const song = getSongById(songId);
  if (!song) return;
  const week = state.weeks[state.selectedWeek - 1];
  if (!week) return;

  if (song.category === 'hino') {
    week.culto2.hino = song.id;
  } else {
    week.culto1.louvores[2] = song.id;
    const sorted = sortSongsLiturgicalAndTonal(
      week.culto1.louvores.map(getSongById).filter(Boolean)
    );
    week.culto1.louvores = sorted.map((s) => s.id);
  }

  renderAll();
  await saveScheduleToFirestore();
  showToast(`"${song.title}" alocada na Semana ${week.weekNumber}.`);
}

async function autoDistributePending() {
  const pending = getPendingSongs();
  if (pending.length === 0) return;

  pending.forEach((song, idx) => {
    const week = state.weeks[idx % 12];
    if (song.category === 'hino') {
      week.culto2.hino = song.id;
    } else {
      week.culto2.louvor = song.id;
    }
  });

  renderAll();
  await saveScheduleToFirestore();
  showToast(`${pending.length} música(s) distribuída(s) nas 12 semanas e salva(s).`);
}

function buildWeekShareText(week) {
  const month = Math.ceil(week.weekNumber / 4);
  const c1L = (week.culto1.louvores || []).map(getSongById).filter(Boolean);
  const c1H = getSongById(week.culto1.hino);
  const c2L = getSongById(week.culto2.louvor);
  const c2H = getSongById(week.culto2.hino);
  const c3L = getSongById(week.culto3.louvor);
  const c1Roster = getCultoRoster(week, 1);
  const c2Roster = getCultoRoster(week, 2);
  const c3Roster = getCultoRoster(week, 3);

  const lines = [
    `*ESCALA DE LOUVOR — SEMANA ${week.weekNumber} (MÊS ${month})*`,
    '',
    `*${getCultoName(1)}:*`,
    ...c1L.map((s, i) => `${i + 1}. ${s.title}${s.tone ? ` (${s.tone})` : ''} — Louvor`),
    c1H ? `${c1L.length + 1}. ${c1H.title}${c1H.tone ? ` (${c1H.tone})` : ''} — Hino CC` : null,
    c1Roster.length ? `Equipe: ${c1Roster.map((p) => `${p.name} [${p.role}]`).join(', ')}` : null,
    '',
    `*${getCultoName(2)}:*`,
    c2L ? `1. ${c2L.title}${c2L.tone ? ` (${c2L.tone})` : ''} — Louvor` : null,
    c2H ? `2. ${c2H.title}${c2H.tone ? ` (${c2H.tone})` : ''} — Hino CC` : null,
    c2Roster.length ? `Equipe: ${c2Roster.map((p) => `${p.name} [${p.role}]`).join(', ')}` : null,
    '',
    `*${getCultoName(3)}:*`,
    c3L ? `1. ${c3L.title}${c3L.tone ? ` (${c3L.tone})` : ''} — Louvor` : null,
    c3Roster.length ? `Equipe: ${c3Roster.map((p) => `${p.name} [${p.role}]`).join(', ')}` : null,
  ];

  if (week.culto4?.enabled) {
    const c4Songs = (week.culto4.musicas || []).map(getSongById).filter(Boolean);
    const c4Roster = getCultoRoster(week, 4);
    lines.push('', `*${getCultoName(4)}:*`);
    c4Songs.forEach((s, i) => {
      lines.push(`${i + 1}. ${s.title}${s.tone ? ` (${s.tone})` : ''} — ${s.category === 'hino' ? 'Hino CC' : 'Louvor'}`);
    });
    if (c4Roster.length) {
      lines.push(`Equipe: ${c4Roster.map((p) => `${p.name} [${p.role}]`).join(', ')}`);
    }
  }

  const rehearsal = getWeeklyRehearsalItems(week);
  lines.push('', '*Checklist do Ensaio (5 músicas):*');
  rehearsal.forEach((item, idx) => {
    lines.push(`[ ] ${idx + 1}. ${item.song.title}${item.song.tone ? ` (${item.song.tone})` : ''} (${item.label})`);
  });

  return lines.filter((l) => l !== null).join('\n');
}

function openJsonModal() {
  const payload = {
    exportedAt: new Date().toISOString(),
    selectedWeek: state.selectedWeek,
    nomesCultos: state.cultoNames,
    songs: state.songs,
    team: state.team,
    weeks: state.weeks,
    rehearsalChecked: state.rehearsalChecked,
  };

  document.getElementById('dataModalTitle').textContent = 'Exportar / Importar JSON';
  document.getElementById('dataModalSubtitle').textContent =
    'Copie o JSON para backup ou cole um JSON válido e clique em "Importar JSON".';
  const textarea = document.getElementById('dataModalTextarea');
  textarea.value = JSON.stringify(payload, null, 2);
  textarea.readOnly = false;

  const waLink = document.getElementById('btnModalWhatsAppLink');
  waLink.classList.add('hidden');
  waLink.classList.remove('inline-flex');

  document.getElementById('btnCopyModalText').classList.remove('hidden');
  document.getElementById('btnImportJsonConfirm').classList.remove('hidden');

  const modal = document.getElementById('dataModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function openWeekTextModal() {
  const week = state.weeks[state.selectedWeek - 1];
  const text = buildWeekShareText(week);

  document.getElementById('dataModalTitle').textContent = `Resumo da Semana ${week.weekNumber}`;
  document.getElementById('dataModalSubtitle').textContent =
    'Pronto para copiar e colar no WhatsApp da equipe.';
  const textarea = document.getElementById('dataModalTextarea');
  textarea.value = text;
  textarea.readOnly = false;

  const waLink = document.getElementById('btnModalWhatsAppLink');
  waLink.href = `https://wa.me/?text=${encodeURIComponent(text)}`;
  waLink.classList.remove('hidden');
  waLink.classList.add('inline-flex');

  document.getElementById('btnCopyModalText').classList.remove('hidden');
  document.getElementById('btnImportJsonConfirm').classList.add('hidden');

  const modal = document.getElementById('dataModal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeDataModal() {
  const modal = document.getElementById('dataModal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

async function handleImportJson() {
  const raw = document.getElementById('dataModalTextarea').value.trim();
  if (!raw) return;

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed.songs)) {
      state.songs = parsed.songs.map((s) => ({
        ...s,
        tags: normalizeTags(s.tags),
        foraDasEscalas: Boolean(s.foraDasEscalas),
      }));
    }
    if (Array.isArray(parsed.team)) {
      state.team = parsed.team;
    }
    if (parsed.nomesCultos && typeof parsed.nomesCultos === 'object') {
      state.cultoNames = { ...DEFAULT_CULTO_NAMES, ...parsed.nomesCultos };
    }
    if (Array.isArray(parsed.weeks) && parsed.weeks.length === 12) {
      state.weeks = parsed.weeks;
    }
    if (parsed.rehearsalChecked && typeof parsed.rehearsalChecked === 'object') {
      state.rehearsalChecked = parsed.rehearsalChecked;
    }
    await saveScheduleToFirestore();
    closeDataModal();
    renderAll();
    showToast('Dados importados e salvos com sucesso.');
  } catch (err) {
    showToast(`JSON inválido: ${err.message}`, 'warning');
  }
}

async function handleResetSchedule() {
  const confirmed = window.confirm(
    'Deseja resetar a escala de 12 semanas para o padrão gerado automaticamente a partir do repertório?'
  );
  if (!confirmed) return;
  state.weeks = generateDefaultSchedule(state.songs);
  state.rehearsalChecked = {};
  await saveScheduleToFirestore();
  renderAll();
  showToast('Escala resetada para o padrão de 12 semanas.');
}

function bindEvents() {
  document.getElementById('btnToggleTheme').addEventListener('click', () => {
    const isDark = document.documentElement.classList.contains('dark');
    applyTheme(isDark ? 'light' : 'dark');
  });

  document.getElementById('btnOpenTeamModal').addEventListener('click', openTeamModal);
  document.getElementById('btnCloseTeamModal').addEventListener('click', closeTeamModal);
  document.getElementById('memberRoleSelect').addEventListener('change', toggleCustomRoleInput);
  document.getElementById('memberForm').addEventListener('submit', handleAddMember);

  document.getElementById('teamMembersList').addEventListener('click', (e) => {
    const btn = e.target.closest('.btn-delete-member');
    if (btn) handleDeleteMember(btn.dataset.deleteMember);
  });

  document.addEventListener('click', (e) => {
    const renameBtn = e.target.closest('.btn-rename-culto');
    if (renameBtn) {
      openRenameCultoModal(renameBtn.dataset.renameCulto);
      return;
    }

    const rosterBtn = e.target.closest('.btn-roster-culto');
    if (rosterBtn) {
      openRosterModal(rosterBtn.dataset.rosterCulto);
      return;
    }

    const waBtn = e.target.closest('.btn-share-culto');
    if (waBtn) {
      openWhatsAppShareModal(waBtn.dataset.shareCulto);
    }
  });

  document.getElementById('btnCloseRenameCultoModal').addEventListener('click', closeRenameCultoModal);
  document.getElementById('btnCancelRenameCulto').addEventListener('click', closeRenameCultoModal);
  document.getElementById('btnResetCultoName').addEventListener('click', () => {
    const num = Number(document.getElementById('renameCultoNumInput').value);
    document.getElementById('renameCultoNameInput').value = DEFAULT_CULTO_NAMES[num] || `Culto ${num}`;
  });
  document.getElementById('renameCultoForm').addEventListener('submit', handleRenameCultoSubmit);

  document.getElementById('btnCloseRosterModal').addEventListener('click', closeRosterModal);
  document.getElementById('btnSaveRosterModal').addEventListener('click', async () => {
    await saveRosterDraft();
    closeRosterModal();
    showToast('Equipe do culto salva.');
  });
  document.getElementById('btnRosterShareWhatsApp').addEventListener('click', async () => {
    const cultoNum = rosterModalCulto;
    await saveRosterDraft();
    closeRosterModal();
    if (cultoNum) openWhatsAppShareModal(cultoNum);
  });
  document.getElementById('btnRosterManageTeam').addEventListener('click', () => {
    closeRosterModal();
    openTeamModal();
  });
  document.getElementById('rosterAssignmentList').addEventListener('click', (e) => {
    if (e.target.id === 'btnRosterEmptyAdd') {
      closeRosterModal();
      openTeamModal();
    }
  });
  document.getElementById('rosterAssignmentList').addEventListener('change', (e) => {
    const cb = e.target.closest('.roster-member-checkbox');
    if (cb) {
      const memberId = cb.dataset.rosterMember;
      const member = state.team.find((m) => m.id === memberId);
      const roleSelect = document.querySelector(`.roster-role-select[data-roster-role-for="${memberId}"]`);
      if (cb.checked) {
        if (roleSelect) roleSelect.disabled = false;
        if (!rosterDraft.some((d) => d.memberId === memberId)) {
          rosterDraft.push({ memberId, role: roleSelect?.value || member?.role || 'vocal' });
        }
      } else {
        if (roleSelect) roleSelect.disabled = true;
        rosterDraft = rosterDraft.filter((d) => d.memberId !== memberId);
      }
      renderRosterAssignmentList();
      return;
    }

    const roleSel = e.target.closest('.roster-role-select');
    if (roleSel) {
      const memberId = roleSel.dataset.rosterRoleFor;
      const item = rosterDraft.find((d) => d.memberId === memberId);
      if (item) item.role = roleSel.value;
    }
  });

  document.getElementById('weekTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.week-tab-btn');
    if (!btn) return;
    state.selectedWeek = Number(btn.dataset.week);
    renderAll();
  });

  document.getElementById('btnPrevWeek').addEventListener('click', () => {
    state.selectedWeek = state.selectedWeek > 1 ? state.selectedWeek - 1 : 12;
    renderAll();
  });

  document.getElementById('btnNextWeek').addEventListener('click', () => {
    state.selectedWeek = state.selectedWeek < 12 ? state.selectedWeek + 1 : 1;
    renderAll();
  });

  document.getElementById('btnToggleCulto4').addEventListener('click', async () => {
    const week = state.weeks[state.selectedWeek - 1];
    if (!week) return;
    week.culto4.enabled = true;
    renderAll();
    await saveScheduleToFirestore();
  });

  document.getElementById('btnRemoveCulto4').addEventListener('click', async () => {
    const week = state.weeks[state.selectedWeek - 1];
    if (!week) return;
    week.culto4.enabled = false;
    renderAll();
    await saveScheduleToFirestore();
    showToast(`${getCultoName(4)} ocultado na Semana ${week.weekNumber}.`);
  });

  document.getElementById('btnAddCulto4Song').addEventListener('click', () => {
    openSwapModal({ weekNumber: state.selectedWeek, culto: 4, index: 'new', category: 'all', isNew: true });
  });

  document.getElementById('culto4Slots').addEventListener('click', (e) => {
    if (e.target.id === 'btnEmptyAddCulto4') {
      openSwapModal({ weekNumber: state.selectedWeek, culto: 4, index: 'new', category: 'all', isNew: true });
      return;
    }
    const removeBtn = e.target.closest('.btn-remove-c4');
    if (removeBtn) {
      const payload = JSON.parse(removeBtn.dataset.removeC4);
      const week = state.weeks[payload.weekNumber - 1];
      if (week?.culto4?.musicas) {
        week.culto4.musicas.splice(payload.index, 1);
        renderAll();
        saveScheduleToFirestore();
        showToast('Música removida do 4º culto.');
      }
    }
  });

  document.addEventListener('click', (e) => {
    const swapBtn = e.target.closest('.btn-swap-slot');
    if (swapBtn) {
      const payload = JSON.parse(swapBtn.dataset.swap);
      openSwapModal(payload);
    }
  });

  document.getElementById('btnCloseSwapModal').addEventListener('click', closeSwapModal);
  document.getElementById('swapSearchInput').addEventListener('input', () => {
    const week = state.weeks[state.selectedWeek - 1];
    renderSwapSuggestions(week);
  });
  document.getElementById('swapCategorySelect').addEventListener('change', () => {
    const week = state.weeks[state.selectedWeek - 1];
    renderSwapSuggestions(week);
  });
  document.getElementById('swapSuggestionsList').addEventListener('click', (e) => {
    const pickBtn = e.target.closest('.btn-pick-swap-song');
    if (pickBtn) applySwapSelection(pickBtn.dataset.pickSong);
  });

  document.getElementById('btnOpenAddSong').addEventListener('click', () => openSongFormModal(null));
  document.getElementById('btnCloseSongFormModal').addEventListener('click', closeSongFormModal);
  document.getElementById('btnCancelSongForm').addEventListener('click', closeSongFormModal);
  document.getElementById('songForm').addEventListener('submit', handleSongFormSubmit);
  document.getElementById('songTagsCheckboxes').addEventListener('change', (e) => {
    const cb = e.target.closest('.song-tag-checkbox');
    if (!cb) return;
    const label = cb.closest('label');
    if (cb.checked) {
      label.className =
        'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition bg-indigo-600 text-white border-indigo-600';
    } else {
      label.className =
        'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
    }
  });

  document.getElementById('repertoireGrid').addEventListener('click', (e) => {
    const editBtn = e.target.closest('.btn-edit-song');
    if (editBtn) {
      openSongFormModal(editBtn.dataset.editSong);
      return;
    }
    const quickBtn = e.target.closest('.btn-quick-week');
    if (quickBtn) {
      allocatePendingSongToCurrentWeek(quickBtn.dataset.quickWeek);
    }
  });

  document.getElementById('pendingSongsChips').addEventListener('click', (e) => {
    const chipBtn = e.target.closest('.btn-allocate-pending');
    if (chipBtn) {
      allocatePendingSongToCurrentWeek(chipBtn.dataset.allocateSong);
    }
  });

  document.getElementById('btnAutoDistributePending').addEventListener('click', autoDistributePending);

  document.getElementById('rehearsalChecklist').addEventListener('change', async (e) => {
    const cb = e.target.closest('.rehearsal-checkbox');
    if (!cb) return;
    const idx = Number(cb.dataset.rehearsalIdx);
    const wNum = state.selectedWeek;
    if (!state.rehearsalChecked[wNum]) state.rehearsalChecked[wNum] = {};
    state.rehearsalChecked[wNum][idx] = cb.checked;
    const week = state.weeks[wNum - 1];
    renderAll();
    if (week) await saveScheduleToFirestore(false);
  });

  document.getElementById('btnClearRehearsalCheck').addEventListener('click', async () => {
    state.rehearsalChecked[state.selectedWeek] = {};
    renderAll();
    await saveScheduleToFirestore(false);
    showToast('Checklist do ensaio limpo.');
  });

  document.getElementById('searchRepertoire').addEventListener('input', renderAll);
  document.getElementById('filterCategory').addEventListener('change', renderAll);
  document.getElementById('filterTag').addEventListener('change', renderAll);

  document.getElementById('btnOpenJsonModal').addEventListener('click', openJsonModal);
  document.getElementById('btnExportWeekText').addEventListener('click', openWeekTextModal);
  document.getElementById('btnCloseDataModal').addEventListener('click', closeDataModal);
  document.getElementById('btnCopyModalText').addEventListener('click', async () => {
    const text = document.getElementById('dataModalTextarea').value;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copiado para a área de transferência!');
    } catch {
      document.getElementById('dataModalTextarea').select();
      document.execCommand('copy');
      showToast('Copiado para a área de transferência!');
    }
  });
  document.getElementById('btnImportJsonConfirm').addEventListener('click', handleImportJson);
  document.getElementById('btnResetSchedule').addEventListener('click', handleResetSchedule);

  ['renameCultoModal', 'teamModal', 'rosterModal', 'swapModal', 'songFormModal', 'dataModal'].forEach((id) => {
    document.getElementById(id).addEventListener('click', (e) => {
      if (e.target.id === id) {
        if (id === 'renameCultoModal') closeRenameCultoModal();
        if (id === 'teamModal') closeTeamModal();
        if (id === 'rosterModal') closeRosterModal();
        if (id === 'swapModal') closeSwapModal();
        if (id === 'songFormModal') closeSongFormModal();
        if (id === 'dataModal') closeDataModal();
      }
    });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeRenameCultoModal();
      closeTeamModal();
      closeRosterModal();
      closeSwapModal();
      closeSongFormModal();
      closeDataModal();
    }
  });
}

async function init() {
  initTheme();
  bindEvents();
  await loadFromFirestore();
  renderAll();
}

init();