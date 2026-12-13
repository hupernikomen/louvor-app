// scheduler.js
// Motor de escala de 12 semanas para o ministério de louvor

export const TOTAL_WEEKS = 12;

export const DEFAULT_CULTO_NAMES = {
  1: 'Culto 1',
  2: 'Culto 2',
  3: 'Culto 3',
  4: 'Culto 4',
};

export const AVAILABLE_TAGS = ['primeira', 'ceia', 'quarta', 'quinta', 'hino'];

export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function normalizeSong(raw, index = 0) {
  const id = String(raw?.id ?? raw?.docId ?? `song-${index}`);
  const title = String(raw?.title ?? raw?.titulo ?? raw?.nome ?? 'Sem título').trim() || 'Sem título';

  const rawCategory = normalizeText(raw?.category ?? raw?.categoria ?? raw?.tipo ?? '');
  const rawTags = Array.isArray(raw?.tags)
    ? raw.tags.map((t) => normalizeText(t)).filter(Boolean)
    : typeof raw?.tags === 'string'
      ? raw.tags.split(',').map((t) => normalizeText(t)).filter(Boolean)
      : [];

  const isHino =
    rawCategory.includes('hino') ||
    rawCategory.includes('cc') ||
    rawTags.includes('hino') ||
    /^cc\s*\d+/i.test(title) ||
    /^hino\s*\d+/i.test(title);

  const category = isHino ? 'hino' : 'louvor';
  const tone = String(raw?.tone ?? raw?.tom ?? '').trim();
  const version = String(raw?.version ?? raw?.versao ?? '').trim();

  const excludedFromAuto = Boolean(
    raw?.excludedFromAuto ??
    raw?.excludeFromAuto ??
    raw?.excluirEscala ??
    raw?.foraDaEscala ??
    false
  );

  return {
    id,
    title,
    category,
    tone,
    version,
    tags: rawTags,
    excludedFromAuto,
  };
}

export function normalizeMember(raw, index = 0) {
  const id = String(raw?.id ?? raw?.docId ?? `member-${index}`);
  const name = String(raw?.name ?? raw?.nome ?? 'Integrante').trim() || 'Integrante';
  const role = String(raw?.role ?? raw?.funcao ?? raw?.instrumento ?? 'vocal').trim() || 'vocal';
  const active = raw?.active !== false && raw?.ativo !== false;

  return {
    id,
    name,
    role,
    active,
  };
}

function getPreferredTagsForWeek(weekNumber) {
  const tags = new Set();
  if (weekNumber === 1) {
    tags.add('primeira');
  }
  // A cada 4 semanas (1, 5, 9), marca também 'ceia' como preferência leve
  if ((weekNumber - 1) % 4 === 0) {
    tags.add('ceia');
  }
  return tags;
}

function scoreSongForWeek(song, weekNumber, usageCount, lastUsedWeek, preferredTags) {
  let score = 0;

  // Menos vezes usada = maior prioridade
  score += (10 - Math.min(usageCount, 10)) * 20;

  // Mais tempo sem aparecer = maior prioridade
  if (lastUsedWeek == null) {
    score += 35;
  } else {
    const gap = Math.max(0, weekNumber - lastUsedWeek);
    score += Math.min(gap, 8) * 6;
  }

  // Preferência de tags da semana (bônus leve)
  if (preferredTags.size > 0 && Array.isArray(song.tags)) {
    const matches = song.tags.filter((t) => preferredTags.has(t)).length;
    score += matches * 8;
  }

  // Pequeno desempate determinístico por id/título
  const tieBreaker = (normalizeText(song.title).charCodeAt(0) % 7) * 0.1;
  return score + tieBreaker;
}

function createEmptyWeek(weekNumber) {
  return {
    week: weekNumber,
    cultos: {
      1: [
        { slotId: 'c1-s1', label: 'Louvor 1', requiredCategory: 'louvor', songId: null },
        { slotId: 'c1-s2', label: 'Louvor 2', requiredCategory: 'louvor', songId: null },
        { slotId: 'c1-s3', label: 'Louvor 3', requiredCategory: 'louvor', songId: null },
        { slotId: 'c1-s4', label: 'Hino CC', requiredCategory: 'hino', songId: null },
      ],
      2: [
        { slotId: 'c2-s1', label: 'Música 1', requiredCategory: 'any', songId: null },
        { slotId: 'c2-s2', label: 'Música 2', requiredCategory: 'any', songId: null },
      ],
      3: [
        { slotId: 'c3-s1', label: 'Louvor', requiredCategory: 'louvor', songId: null },
      ],
      4: [],
    },
    culto4Enabled: false,
    cultoNames: { ...DEFAULT_CULTO_NAMES },
    rosters: {
      1: {},
      2: {},
      3: {},
      4: {},
    },
    rehearsalChecked: {},
  };
}

export function generateTwelveWeekSchedule(songsInput = []) {
  const songs = songsInput.map((s, idx) => normalizeSong(s, idx));
  const eligibleSongs = songs.filter((s) => !s.excludedFromAuto);

  const louvores = eligibleSongs.filter((s) => s.category === 'louvor');
  const hinos = eligibleSongs.filter((s) => s.category === 'hino');

  const usageCount = new Map();
  const lastUsedWeek = new Map();
  const usedInCurrentWeek = new Set();

  for (const s of eligibleSongs) {
    usageCount.set(s.id, 0);
    lastUsedWeek.set(s.id, null);
  }

  const pickSong = (pool, fallbackPool, weekNumber, preferredTags) => {
    const tryPool = (candidates, allowRepeatInWeek) => {
      const filtered = allowRepeatInWeek
        ? candidates
        : candidates.filter((s) => !usedInCurrentWeek.has(s.id));

      if (!filtered.length) return null;

      let best = filtered[0];
      let bestScore = scoreSongForWeek(
        best,
        weekNumber,
        usageCount.get(best.id) ?? 0,
        lastUsedWeek.get(best.id) ?? null,
        preferredTags
      );

      for (let i = 1; i < filtered.length; i++) {
        const candidate = filtered[i];
        const sc = scoreSongForWeek(
          candidate,
          weekNumber,
          usageCount.get(candidate.id) ?? 0,
          lastUsedWeek.get(candidate.id) ?? null,
          preferredTags
        );
        if (sc > bestScore) {
          best = candidate;
          bestScore = sc;
        }
      }

      return best;
    };

    const chosen =
      tryPool(pool, false) ||
      tryPool(fallbackPool, false) ||
      tryPool(pool, true) ||
      tryPool(fallbackPool, true) ||
      null;

    if (chosen) {
      usedInCurrentWeek.add(chosen.id);
      usageCount.set(chosen.id, (usageCount.get(chosen.id) ?? 0) + 1);
      lastUsedWeek.set(chosen.id, weekNumber);
      return chosen.id;
    }

    return null;
  };

  const weeks = [];

  for (let w = 1; w <= TOTAL_WEEKS; w++) {
    usedInCurrentWeek.clear();
    const preferredTags = getPreferredTagsForWeek(w);
    const weekObj = createEmptyWeek(w);

    // Culto 1: 3 louvores + 1 hino
    weekObj.cultos[1][0].songId = pickSong(louvores, hinos, w, preferredTags);
    weekObj.cultos[1][1].songId = pickSong(louvores, hinos, w, preferredTags);
    weekObj.cultos[1][2].songId = pickSong(louvores, hinos, w, preferredTags);
    weekObj.cultos[1][3].songId = pickSong(hinos, louvores, w, preferredTags);

    // Culto 2: 2 músicas (preferência por louvores, fallback para hinos)
    weekObj.cultos[2][0].songId = pickSong(louvores, hinos, w, preferredTags);
    weekObj.cultos[2][1].songId = pickSong(louvores, hinos, w, preferredTags);

    // Culto 3: 1 louvor
    weekObj.cultos[3][0].songId = pickSong(louvores, hinos, w, preferredTags);

    weeks.push(weekObj);
  }

  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    weeks,
  };
}

export function collectScheduledSongIds(schedule) {
  const set = new Set();
  if (!schedule || !Array.isArray(schedule.weeks)) return set;

  for (const w of schedule.weeks) {
    if (!w?.cultos) continue;
    for (const cKey of Object.keys(w.cultos)) {
      const slots = w.cultos[cKey];
      if (!Array.isArray(slots)) continue;
      for (const slot of slots) {
        if (slot?.songId) {
          set.add(String(slot.songId));
        }
      }
    }
  }
  return set;
}

export function getRepertoireCoverage(songsInput = [], schedule = null) {
  const songs = songsInput.map((s, idx) => normalizeSong(s, idx));
  const activeSongs = songs.filter((s) => !s.excludedFromAuto);
  const scheduledIds = collectScheduledSongIds(schedule);

  const activeLouvores = activeSongs.filter((s) => s.category === 'louvor');
  const activeHinos = activeSongs.filter((s) => s.category === 'hino');

  const scheduledLouvoresCount = activeLouvores.filter((s) => scheduledIds.has(s.id)).length;
  const scheduledHinosCount = activeHinos.filter((s) => scheduledIds.has(s.id)).length;

  const pendingSongs = activeSongs.filter((s) => !scheduledIds.has(s.id));

  return {
    louvores: {
      scheduled: scheduledLouvoresCount,
      total: activeLouvores.length,
      pct: activeLouvores.length ? Math.round((scheduledLouvoresCount / activeLouvores.length) * 100) : 100,
    },
    hinos: {
      scheduled: scheduledHinosCount,
      total: activeHinos.length,
      pct: activeHinos.length ? Math.round((scheduledHinosCount / activeHinos.length) * 100) : 100,
    },
    pendingSongs,
  };
}

export function distributePendingSongsIntoSchedule(songsInput = [], scheduleInput = null) {
  const songs = songsInput.map((s, idx) => normalizeSong(s, idx));
  const schedule = scheduleInput
    ? structuredClone(scheduleInput)
    : generateTwelveWeekSchedule(songs);

  if (!Array.isArray(schedule.weeks) || schedule.weeks.length === 0) {
    return { schedule, placedCount: 0 };
  }

  const scheduledIds = collectScheduledSongIds(schedule);
  const pending = songs.filter((s) => !s.excludedFromAuto && !scheduledIds.has(s.id));

  if (!pending.length) {
    return { schedule, placedCount: 0 };
  }

  // Conta ocorrências atuais por música
  const songCounts = new Map();
  for (const s of songs) songCounts.set(s.id, 0);

  for (const w of schedule.weeks) {
    for (const cKey of Object.keys(w.cultos || {})) {
      for (const slot of w.cultos[cKey] || []) {
        if (slot?.songId) {
          songCounts.set(slot.songId, (songCounts.get(slot.songId) ?? 0) + 1);
        }
      }
    }
  }

  let placedCount = 0;

  for (const song of pending) {
    // Tenta encontrar um slot compatível na semana com menos músicas já alocadas
    let bestTarget = null;
    let bestScore = Infinity;

    for (let wIdx = 0; wIdx < schedule.weeks.length; wIdx++) {
      const weekObj = schedule.weeks[wIdx];
      const cultosKeys = ['1', '2', '3', ...(weekObj.culto4Enabled ? ['4'] : [])];

      let weekSongTotal = 0;
      const weekSongIds = new Set();

      for (const cKey of cultosKeys) {
        for (const slot of weekObj.cultos?.[cKey] || []) {
          if (slot?.songId) {
            weekSongTotal++;
            weekSongIds.add(slot.songId);
          }
        }
      }

      if (weekSongIds.has(song.id)) continue;

      for (const cKey of cultosKeys) {
        const slots = weekObj.cultos?.[cKey] || [];
        for (let sIdx = 0; sIdx < slots.length; sIdx++) {
          const slot = slots[sIdx];
          if (!slot?.songId) continue;

          const compatible =
            slot.requiredCategory === 'any' || slot.requiredCategory === song.category;
          if (!compatible) continue;

          const currentSlotSongCount = songCounts.get(slot.songId) ?? 0;
          // Evita substituir uma música que aparece apenas 1 vez
          if (currentSlotSongCount <= 1) continue;

          const candidateScore = weekSongTotal * 10 + currentSlotSongCount * 3 + (cKey === '1' ? 0 : 1);
          if (candidateScore < bestScore) {
            bestScore = candidateScore;
            bestTarget = { wIdx, cKey, sIdx };
          }
        }
      }
    }

    if (bestTarget) {
      const slot = schedule.weeks[bestTarget.wIdx].cultos[bestTarget.cKey][bestTarget.sIdx];
      const oldId = slot.songId;
      slot.songId = song.id;
      songCounts.set(oldId, Math.max(0, (songCounts.get(oldId) ?? 1) - 1));
      songCounts.set(song.id, (songCounts.get(song.id) ?? 0) + 1);
      scheduledIds.add(song.id);
      placedCount++;
    }
  }

  return { schedule, placedCount };
}

export function getRehearsalSongsForWeek(weekObj, songsById) {
  if (!weekObj?.cultos) return [];

  const orderedSlots = [
    ...(weekObj.cultos[1] || []),
    ...(weekObj.cultos[2] || []),
    ...(weekObj.cultos[3] || []),
    ...(weekObj.culto4Enabled ? (weekObj.cultos[4] || []) : []),
  ];

  const seen = new Set();
  const louvores = [];
  const hinos = [];

  for (const slot of orderedSlots) {
    if (!slot?.songId || seen.has(slot.songId)) continue;
    const song = songsById.get(slot.songId);
    if (!song) continue;
    seen.add(slot.songId);

    if (song.category === 'hino') {
      hinos.push(song);
    } else {
      louvores.push(song);
    }
  }

  // Até 4 louvores + até 1 hino
  return [...louvores.slice(0, 4), ...hinos.slice(0, 1)];
}

export function getCultoDisplayName(weekObj, cultoNum) {
  const custom = weekObj?.cultoNames?.[cultoNum];
  if (typeof custom === 'string' && custom.trim()) {
    return custom.trim();
  }
  return DEFAULT_CULTO_NAMES[cultoNum] || `Culto ${cultoNum}`;
}

export function formatCultoWhatsAppText(weekObj, cultoNum, songsById, membersById) {
  const weekNum = weekObj?.week ?? 1;
  const cultoName = getCultoDisplayName(weekObj, cultoNum);
  const slots = weekObj?.cultos?.[cultoNum] || [];
  const rosterMap = weekObj?.rosters?.[cultoNum] || {};

  const lines = [`♪ *Semana ${weekNum} — ${cultoName}*`, ''];

  // Equipe escalada
  const rosterEntries = Object.entries(rosterMap)
    .map(([memberId, role]) => {
      const member = membersById.get(String(memberId));
      if (!member) return null;
      const roleLabel = String(role || member.role || '').trim();
      return roleLabel ? `• ${member.name} _(${roleLabel})_` : `• ${member.name}`;
    })
    .filter(Boolean);

  if (rosterEntries.length > 0) {
    lines.push('*Equipe:*');
    lines.push(...rosterEntries);
    lines.push('');
  }

  // Músicas
  lines.push('*Repertório:*');
  if (slots.length === 0) {
    lines.push('_Nenhuma música escalada_');
  } else {
    slots.forEach((slot, idx) => {
      const song = slot?.songId ? songsById.get(String(slot.songId)) : null;
      if (!song) {
        lines.push(`${idx + 1}. ${slot?.label || 'Música'} — _A definir_`);
        return;
      }
      const tonePart = song.tone ? ` *(Tom: ${song.tone})*` : '';
      const versionPart = song.version ? ` — ${song.version}` : '';
      lines.push(`${idx + 1}. *${song.title}*${tonePart}${versionPart}`);
    });
  }

  return lines.join('\n');
}

export function formatWeekWhatsAppText(weekObj, songsById, membersById) {
  const weekNum = weekObj?.week ?? 1;
  const monthNum = Math.ceil(weekNum / 4);
  const parts = [`*ESCALA DE LOUVOR — SEMANA ${weekNum} (MÊS ${monthNum})*`, ''];

  const cultoNums = ['1', '2', '3', ...(weekObj?.culto4Enabled ? ['4'] : [])];
  cultoNums.forEach((cNum, index) => {
    if (index > 0) parts.push('------------------------');
    parts.push(formatCultoWhatsAppText(weekObj, Number(cNum), songsById, membersById));
  });

  return parts.join('\n');
}