import { escapeHtml, isExcludedFromAuto, toneDistance } from './config.js';
import {
  getCultoName,
  getCultoRoster,
  getPendingSongs,
  getScheduledSongIds,
  getSongById,
  getSongWeeks,
  getWeeklyRehearsalItems,
  state,
} from './state-and-schedule.js';

export function renderCoverage() {
  const activeLouvores = state.songs.filter((s) => s.category === 'louvor' && !isExcludedFromAuto(s));
  const activeHinos = state.songs.filter((s) => s.category === 'hino' && !isExcludedFromAuto(s));
  const scheduled = getScheduledSongIds();

  const coveredLouvores = activeLouvores.filter((s) => scheduled.has(s.id)).length;
  const coveredHinos = activeHinos.filter((s) => scheduled.has(s.id)).length;

  const louvorPct = activeLouvores.length
    ? Math.round((coveredLouvores / activeLouvores.length) * 100)
    : 100;
  const hinoPct = activeHinos.length
    ? Math.round((coveredHinos / activeHinos.length) * 100)
    : 100;

  document.getElementById('louvorCoverageCount').textContent = coveredLouvores;
  document.getElementById('louvorCoverageTotal').textContent = `/ ${activeLouvores.length} músicas`;
  document.getElementById('louvorCoverageBadge').textContent = `${louvorPct}%`;
  document.getElementById('louvorCoverageBar').style.width = `${louvorPct}%`;

  document.getElementById('hinoCoverageCount').textContent = coveredHinos;
  document.getElementById('hinoCoverageTotal').textContent = `/ ${activeHinos.length} hinos`;
  document.getElementById('hinoCoverageBadge').textContent = `${hinoPct}%`;
  document.getElementById('hinoCoverageBar').style.width = `${hinoPct}%`;

  const pending = getPendingSongs();
  document.getElementById('pendingSongsCount').textContent = pending.length;
  const btnAuto = document.getElementById('btnAutoDistributePending');
  btnAuto.disabled = pending.length === 0;

  const chipsContainer = document.getElementById('pendingSongsChips');
  if (pending.length === 0) {
    chipsContainer.innerHTML = `<span class="text-xs text-emerald-600 dark:text-emerald-400 font-medium">✓ Todas as músicas ativas do repertório já aparecem nas 12 semanas!</span>`;
  } else {
    chipsContainer.innerHTML = pending
      .map((song) => {
        const isHino = song.category === 'hino';
        const badgeClass = isHino
          ? 'bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/60'
          : 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800/60';
        return `
          <button
            type="button"
            data-allocate-song="${escapeHtml(song.id)}"
            class="btn-allocate-pending inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${badgeClass}"
            title="Clique para alocar na Semana ${state.selectedWeek}"
          >
            <span>${escapeHtml(song.title)}</span>
            ${song.tone ? `<span class="opacity-75 font-semibold">(${escapeHtml(song.tone)})</span>` : ''}
          </button>
        `;
      })
      .join('');
  }
}

export function renderWeekTabs() {
  const container = document.getElementById('weekTabs');
  container.innerHTML = state.weeks
    .map((w) => {
      const month = Math.ceil(w.weekNumber / 4);
      const isSelected = w.weekNumber === state.selectedWeek;
      const hasCulto4 = Boolean(w.culto4?.enabled);
      return `
        <button
          type="button"
          data-week="${w.weekNumber}"
          class="week-tab-btn relative flex flex-col items-center justify-center py-2 px-1.5 rounded-xl border text-xs font-semibold transition ${
            isSelected
              ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
              : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/70 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
          }"
        >
          <span>Sem ${w.weekNumber}</span>
          <span class="text-[10px] ${isSelected ? 'text-indigo-100' : 'text-slate-400 dark:text-slate-500'}">Mês ${month}</span>
          ${hasCulto4 ? `<span class="mt-0.5 px-1.5 py-0.2 rounded text-[9px] font-bold ${isSelected ? 'bg-white/20 text-white' : 'bg-teal-100 text-teal-800 dark:bg-teal-900/60 dark:text-teal-300'}">+C4</span>` : ''}
        </button>
      `;
    })
    .join('');

  const currentWeek = state.weeks[state.selectedWeek - 1];
  const month = Math.ceil(state.selectedWeek / 4);
  document.getElementById('selectedWeekTitle').textContent = `Semana ${state.selectedWeek} — Mês ${month}`;

  const c1Label = getCultoName(1);
  const c2Label = getCultoName(2);
  const c3Label = getCultoName(3);
  const c4Label = getCultoName(4);
  const c4Status = currentWeek?.culto4?.enabled
    ? `${c4Label} ativo (${(currentWeek.culto4.musicas || []).length} música(s))`
    : `${c4Label} opcional`;

  document.getElementById('selectedWeekSubtitle').textContent =
    `${c1Label}: 3 louvores + 1 hino • ${c2Label}: 2 músicas • ${c3Label}: 1 louvor • ${c4Status}`;

  const btnC4 = document.getElementById('btnToggleCulto4');
  if (currentWeek?.culto4?.enabled) {
    btnC4.textContent = `${c4Label} Ativo`;
    btnC4.className =
      'px-3 py-1.5 rounded-xl text-xs font-semibold bg-teal-100 text-teal-900 dark:bg-teal-900/60 dark:text-teal-200 border border-teal-300 dark:border-teal-700 transition';
  } else {
    btnC4.textContent = `+ Criar / Abrir ${c4Label}`;
    btnC4.className =
      'px-3 py-1.5 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-white shadow-sm transition';
  }
}

export function renderSongSlotCard({ song, slotLabel, badgeText, badgeClass, swapPayload, prevSong = null, canRemove = false, removePayload = null }) {
  if (!song) {
    return `
      <div class="p-3.5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-800/30">
        <div>
          <span class="text-[11px] font-bold uppercase tracking-wider text-slate-400">${escapeHtml(slotLabel)}</span>
          <p class="text-sm font-medium text-slate-500 dark:text-slate-400">Nenhuma música selecionada</p>
        </div>
        <button
          type="button"
          data-swap='${escapeHtml(JSON.stringify(swapPayload))}'
          class="btn-swap-slot px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition"
        >
          Escolher
        </button>
      </div>
    `;
  }

  const tagsHtml = (song.tags || [])
    .map(
      (tag) =>
        `<span class="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/70">#${escapeHtml(tag)}</span>`
    )
    .join('');

  const excludedBadge = isExcludedFromAuto(song)
    ? `<span class="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">Fora da escala auto</span>`
    : '';

  let toneHint = '';
  if (prevSong && prevSong.tone && song.tone) {
    const dist = toneDistance(prevSong.tone, song.tone);
    if (dist === 0) {
      toneHint = `<span class="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">Mesmo tom (${escapeHtml(prevSong.tone)})</span>`;
    } else if (dist <= 2) {
      toneHint = `<span class="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">Transição próxima (${escapeHtml(prevSong.tone)} → ${escapeHtml(song.tone)})</span>`;
    } else if (dist < 99) {
      toneHint = `<span class="text-[11px] text-slate-500 dark:text-slate-400">${escapeHtml(prevSong.tone)} → ${escapeHtml(song.tone)}</span>`;
    }
  }

  return `
    <div class="p-3.5 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/45 hover:border-indigo-300 dark:hover:border-indigo-700 transition">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-[11px] font-bold uppercase tracking-wider text-slate-400">${escapeHtml(slotLabel)}</span>
            <span class="px-2 py-0.5 rounded-md text-[11px] font-bold ${badgeClass}">${escapeHtml(badgeText)}</span>
            ${song.tone ? `<span class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-900 text-white dark:bg-white dark:text-slate-900">Tom: ${escapeHtml(song.tone)}</span>` : ''}
            ${excludedBadge}
            ${toneHint}
          </div>
          <h4 class="text-sm sm:text-base font-bold mt-1 truncate">${escapeHtml(song.title)}</h4>
          ${song.version ? `<p class="text-xs text-slate-500 dark:text-slate-400 truncate">Versão: ${escapeHtml(song.version)}</p>` : ''}
          ${tagsHtml ? `<div class="flex flex-wrap gap-1.5 mt-2">${tagsHtml}</div>` : ''}
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-swap='${escapeHtml(JSON.stringify(swapPayload))}'
            class="btn-swap-slot px-3 py-1.5 rounded-lg text-xs font-semibold bg-white hover:bg-indigo-50 dark:bg-slate-900 dark:hover:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-slate-200 dark:border-slate-700 transition"
          >
            Trocar
          </button>
          ${
            canRemove && removePayload
              ? `<button
                  type="button"
                  data-remove-c4='${escapeHtml(JSON.stringify(removePayload))}'
                  class="btn-remove-c4 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800/60 transition"
                  title="Remover música do 4º culto"
                >
                  ✕
                </button>`
              : ''
          }
        </div>
      </div>
    </div>
  `;
}

export function renderCultoRosterBox(week, cultoNum) {
  const roster = getCultoRoster(week, cultoNum);
  const cultoLabel = getCultoName(cultoNum);
  if (roster.length === 0) {
    return `
      <div class="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span>Equipe do ${escapeHtml(cultoLabel)}: nenhum integrante escalado ainda.</span>
        <button type="button" data-roster-culto="${cultoNum}" class="btn-roster-culto font-semibold text-purple-600 dark:text-purple-400 hover:underline">
          + Escalar
        </button>
      </div>
    `;
  }

  return `
    <div>
      <div class="flex items-center justify-between gap-2 mb-2">
        <span class="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Equipe Escalada — ${escapeHtml(cultoLabel)} (${roster.length})
        </span>
        <button type="button" data-roster-culto="${cultoNum}" class="btn-roster-culto text-[11px] font-semibold text-purple-600 dark:text-purple-400 hover:underline">
          Editar equipe
        </button>
      </div>
      <div class="flex flex-wrap gap-1.5">
        ${roster
          .map(
            (person) => `
          <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-purple-50 dark:bg-purple-950/40 text-purple-900 dark:text-purple-200 border border-purple-200/80 dark:border-purple-800/60">
            <span class="font-semibold">${escapeHtml(person.name)}</span>
            <span class="text-[11px] opacity-75">• ${escapeHtml(person.role)}</span>
          </span>
        `
          )
          .join('')}
      </div>
    </div>
  `;
}

export function renderSelectedWeek() {
  const week = state.weeks[state.selectedWeek - 1];
  if (!week) return;

  [1, 2, 3, 4].forEach((num) => {
    const headingEl = document.getElementById(`culto${num}Heading`);
    if (headingEl) headingEl.textContent = getCultoName(num);
  });

  const c1Louvores = (week.culto1.louvores || []).map(getSongById).filter(Boolean);
  const c1Hino = getSongById(week.culto1.hino);

  const c1Container = document.getElementById('culto1Slots');
  const c1Cards = c1Louvores.map((song, idx) =>
    renderSongSlotCard({
      song,
      slotLabel: `Louvor ${idx + 1} • ${getCultoName(1)}`,
      badgeText: 'Louvor',
      badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300',
      swapPayload: { weekNumber: week.weekNumber, culto: 1, index: idx, category: 'louvor' },
      prevSong: idx > 0 ? c1Louvores[idx - 1] : null,
    })
  );

  const prevBeforeHino = c1Louvores[c1Louvores.length - 1] || null;
  c1Cards.push(
    renderSongSlotCard({
      song: c1Hino,
      slotLabel: `Hino Cantor Cristão • ${getCultoName(1)}`,
      badgeText: 'Hino CC',
      badgeClass: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-300',
      swapPayload: { weekNumber: week.weekNumber, culto: 1, index: 'hino', category: 'hino' },
      prevSong: prevBeforeHino,
    })
  );
  c1Container.innerHTML = c1Cards.join('');

  const tones = [...c1Louvores.map((s) => s.tone), c1Hino?.tone].filter(Boolean);
  document.getElementById('culto1ToneSummary').textContent = tones.length
    ? `Tons: ${tones.join(' → ')}`
    : 'Tons não informados';

  const c2Louvor = getSongById(week.culto2.louvor);
  const c2Hino = getSongById(week.culto2.hino);
  document.getElementById('culto2Slots').innerHTML = [
    renderSongSlotCard({
      song: c2Louvor,
      slotLabel: `Música 1 (Louvor) • ${getCultoName(2)}`,
      badgeText: 'Louvor',
      badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300',
      swapPayload: { weekNumber: week.weekNumber, culto: 2, index: 'louvor', category: 'louvor' },
    }),
    renderSongSlotCard({
      song: c2Hino,
      slotLabel: `Música 2 (Hino CC) • ${getCultoName(2)}`,
      badgeText: 'Hino CC',
      badgeClass: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-300',
      swapPayload: { weekNumber: week.weekNumber, culto: 2, index: 'hino', category: 'hino' },
      prevSong: c2Louvor,
    }),
  ].join('');

  const c3Louvor = getSongById(week.culto3.louvor);
  document.getElementById('culto3Slots').innerHTML = renderSongSlotCard({
    song: c3Louvor,
    slotLabel: `Louvor do Culto • ${getCultoName(3)}`,
    badgeText: 'Louvor',
    badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300',
    swapPayload: { weekNumber: week.weekNumber, culto: 3, index: 'louvor', category: 'louvor' },
  });

  const c4Card = document.getElementById('culto4Card');
  if (week.culto4?.enabled) {
    c4Card.classList.remove('hidden');
    const c4Songs = (week.culto4.musicas || []).map(getSongById).filter(Boolean);
    const c4Container = document.getElementById('culto4Slots');
    if (c4Songs.length === 0) {
      c4Container.innerHTML = `
        <div class="p-4 rounded-xl border border-dashed border-teal-300 dark:border-teal-800 text-center space-y-2">
          <p class="text-sm text-slate-600 dark:text-slate-300">Nenhuma música adicionada ao ${escapeHtml(getCultoName(4))} ainda.</p>
          <button type="button" id="btnEmptyAddCulto4" class="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-white transition">
            + Adicionar primeira música
          </button>
        </div>
      `;
    } else {
      c4Container.innerHTML = c4Songs
        .map((song, idx) => {
          const isHino = song.category === 'hino';
          return renderSongSlotCard({
            song,
            slotLabel: `Música ${idx + 1} • ${getCultoName(4)}`,
            badgeText: isHino ? 'Hino CC' : 'Louvor',
            badgeClass: isHino
              ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-300'
              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300',
            swapPayload: { weekNumber: week.weekNumber, culto: 4, index: idx, category: 'all' },
            prevSong: idx > 0 ? c4Songs[idx - 1] : null,
            canRemove: true,
            removePayload: { weekNumber: week.weekNumber, index: idx },
          });
        })
        .join('');
    }
  } else {
    c4Card.classList.add('hidden');
  }

  [1, 2, 3, 4].forEach((num) => {
    const box = document.getElementById(`culto${num}RosterBox`);
    if (box) box.innerHTML = renderCultoRosterBox(week, num);
  });

  renderRehearsalChecklist(week);
}

export function renderRehearsalChecklist(week) {
  const items = getWeeklyRehearsalItems(week);
  const weekChecks = state.rehearsalChecked[week.weekNumber] || {};
  const checkedCount = items.filter((_, idx) => Boolean(weekChecks[idx])).length;
  const total = items.length || 5;
  const pct = Math.round((checkedCount / total) * 100);

  document.getElementById('rehearsalBadge').textContent = `${checkedCount} / ${items.length}`;
  document.getElementById('rehearsalPct').textContent = `${pct}%`;
  document.getElementById('rehearsalBar').style.width = `${pct}%`;

  const container = document.getElementById('rehearsalChecklist');
  if (items.length === 0) {
    container.innerHTML = `<p class="text-xs text-slate-500 dark:text-slate-400">Cadastre músicas para montar o checklist de ensaio.</p>`;
    return;
  }

  container.innerHTML = items
    .map((item, idx) => {
      const checked = Boolean(weekChecks[idx]);
      return `
        <label class="flex items-start gap-3 p-3 rounded-xl border transition cursor-pointer ${
          checked
            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'
            : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/80 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700'
        }">
          <input
            type="checkbox"
            data-rehearsal-idx="${idx}"
            ${checked ? 'checked' : ''}
            class="rehearsal-checkbox mt-0.5 w-4 h-4 accent-emerald-600 rounded cursor-pointer"
          />
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200">${escapeHtml(item.label)}</span>
              ${item.song.tone ? `<span class="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">Tom: ${escapeHtml(item.song.tone)}</span>` : ''}
            </div>
            <p class="text-sm font-semibold mt-1 ${checked ? 'line-through opacity-70' : ''}">${escapeHtml(item.song.title)}</p>
            ${item.song.version ? `<p class="text-[11px] text-slate-500 dark:text-slate-400 truncate">${escapeHtml(item.song.version)}</p>` : ''}
          </div>
        </label>
      `;
    })
    .join('');
}

export function renderRepertoire() {
  const query = document.getElementById('searchRepertoire').value.trim().toLowerCase();
  const catFilter = document.getElementById('filterCategory').value;
  const tagFilter = document.getElementById('filterTag').value;
  const scheduled = getScheduledSongIds();

  document.getElementById('repertoireTotalCount').textContent = state.songs.length;

  const filtered = state.songs.filter((song) => {
    if (catFilter === 'louvor' && song.category !== 'louvor') return false;
    if (catFilter === 'hino' && song.category !== 'hino') return false;
    if (catFilter === 'excluded' && !isExcludedFromAuto(song)) return false;
    if (catFilter === 'unscheduled' && (isExcludedFromAuto(song) || scheduled.has(song.id))) return false;
    if (tagFilter !== 'all' && !(song.tags || []).includes(tagFilter)) return false;

    if (query) {
      const hay = [
        song.title,
        song.version,
        song.tone,
        song.category,
        ...(song.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const grid = document.getElementById('repertoireGrid');
  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full py-10 text-center text-sm text-slate-500 dark:text-slate-400">
        Nenhuma música encontrada com os filtros atuais.
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered
    .map((song) => {
      const weeksList = getSongWeeks(song.id);
      const isHino = song.category === 'hino';
      const excluded = isExcludedFromAuto(song);

      const weeksBadge = excluded
        ? `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">Fora da escala auto</span>`
        : weeksList.length > 0
        ? `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300">Sem: ${weeksList.join(', ')}</span>`
        : `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-300">Não escalada</span>`;

      const tagsHtml = (song.tags || [])
        .map((t) => `<span class="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">#${escapeHtml(t)}</span>`)
        .join('');

      return `
        <div class="p-4 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/35 flex flex-col justify-between gap-3 hover:border-indigo-300 dark:hover:border-indigo-700 transition">
          <div>
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="px-2 py-0.5 rounded-md text-[11px] font-bold ${
                  isHino
                    ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-300'
                    : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300'
                }">${isHino ? 'Hino CC' : 'Louvor'}</span>
                ${song.tone ? `<span class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-200/90 dark:bg-slate-700 text-slate-800 dark:text-slate-100">Tom: ${escapeHtml(song.tone)}</span>` : ''}
              </div>
              ${weeksBadge}
            </div>
            <h3 class="text-sm sm:text-base font-bold mt-2">${escapeHtml(song.title)}</h3>
            ${song.version ? `<p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${escapeHtml(song.version)}</p>` : ''}
            ${tagsHtml ? `<div class="flex flex-wrap gap-1 mt-2.5">${tagsHtml}</div>` : ''}
          </div>

          <div class="pt-2.5 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-2">
            <button
              type="button"
              data-quick-week="${escapeHtml(song.id)}"
              class="btn-quick-week text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              + Alocar na Sem ${state.selectedWeek}
            </button>
            <button
              type="button"
              data-edit-song="${escapeHtml(song.id)}"
              class="btn-edit-song px-2.5 py-1 rounded-lg text-xs font-semibold bg-white hover:bg-slate-100 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition"
            >
              Editar
            </button>
          </div>
        </div>
      `;
    })
    .join('');
}

export function renderAll() {
  renderCoverage();
  renderWeekTabs();
  renderSelectedWeek();
  renderRepertoire();
}