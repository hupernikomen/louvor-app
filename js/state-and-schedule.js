import { getDocs, setDoc, collection } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { db } from '../firebase-config.js';
import {
  DEFAULT_CULTO_NAMES,
  escalaDocRef,
  isExcludedFromAuto,
  mapFirestoreMember,
  mapFirestoreSong,
  membrosRef,
  musicasRef,
  pickSongForSlot,
  showToast,
} from './config.js';

export const state = {
  songs: [],
  weeks: [],
  team: [],
  cultoNames: { ...DEFAULT_CULTO_NAMES },
  selectedWeek: 1,
  rehearsalChecked: {},
};

export function getCultoName(cultoNum) {
  const custom = String(state.cultoNames?.[cultoNum] || '').trim();
  return custom || DEFAULT_CULTO_NAMES[cultoNum] || `Culto ${cultoNum}`;
}

export function normalizeCultoNames(raw) {
  const next = { ...DEFAULT_CULTO_NAMES };
  if (raw && typeof raw === 'object') {
    [1, 2, 3, 4].forEach((num) => {
      const val = String(raw[num] ?? raw[`culto${num}`] ?? '').trim();
      if (val) next[num] = val;
    });
  }
  return next;
}

export function generateDefaultSchedule(songs) {
  const eligible = songs.filter((s) => !isExcludedFromAuto(s));
  const louvores = eligible.filter((s) => s.category === 'louvor');
  const hinos = eligible.filter((s) => s.category === 'hino');

  const louvorUsage = new Map();
  const hinoUsage = new Map();

  const weeks = [];
  for (let w = 0; w < 12; w++) {
    const weekLouvorIds = new Set();
    const weekHinoIds = new Set();

    const s1 = pickSongForSlot({
      candidates: louvores,
      usedIds: weekLouvorIds,
      usageCount: louvorUsage,
      positionIndex: 0,
      anchorTone: null,
    });
    const s2 = pickSongForSlot({
      candidates: louvores,
      usedIds: weekLouvorIds,
      usageCount: louvorUsage,
      positionIndex: 1,
      anchorTone: s1?.tone || null,
    });
    const s3 = pickSongForSlot({
      candidates: louvores,
      usedIds: weekLouvorIds,
      usageCount: louvorUsage,
      positionIndex: 2,
      anchorTone: s2?.tone || s1?.tone || null,
    });

    const c1LouvorIds = [s1?.id, s2?.id, s3?.id].filter(Boolean);

    const c1HinoSong = pickSongForSlot({
      candidates: hinos,
      usedIds: weekHinoIds,
      usageCount: hinoUsage,
      positionIndex: 3,
      anchorTone: s3?.tone || s2?.tone || s1?.tone || null,
    });
    const c1HinoId = c1HinoSong?.id || null;

    const c2LouvorSong = pickSongForSlot({
      candidates: louvores,
      usedIds: new Set(c1LouvorIds),
      usageCount: louvorUsage,
      positionIndex: 0,
      anchorTone: s1?.tone || null,
      allowDuplicateInWeek: true,
    }) || s1;

    const extraHino = pickSongForSlot({
      candidates: hinos,
      usedIds: new Set(c1HinoId ? [c1HinoId] : []),
      usageCount: hinoUsage,
      positionIndex: 1,
      anchorTone: c2LouvorSong?.tone || null,
      allowDuplicateInWeek: true,
    });
    const c2HinoId = extraHino?.id || c1HinoId;

    const c3LouvorSong = pickSongForSlot({
      candidates: louvores,
      usedIds: new Set([...c1LouvorIds, c2LouvorSong?.id].filter(Boolean)),
      usageCount: louvorUsage,
      positionIndex: 0,
      anchorTone: s1?.tone || null,
      allowDuplicateInWeek: true,
    }) || s1;
    const c3LouvorId = c3LouvorSong?.id || s1?.id || null;

    weeks.push({
      weekNumber: w + 1,
      culto1: {
        louvores: c1LouvorIds,
        hino: c1HinoId,
        equipe: [],
      },
      culto2: {
        louvor: c2LouvorSong?.id || null,
        hino: c2HinoId,
        equipe: [],
      },
      culto3: {
        louvor: c3LouvorId,
        equipe: [],
      },
      culto4: {
        enabled: false,
        musicas: [],
        equipe: [],
      },
    });
  }

  return weeks;
}

export function normalizeWeeksRoster(weeks) {
  return (weeks || []).map((w, idx) => ({
    weekNumber: w.weekNumber || idx + 1,
    culto1: {
      louvores: Array.isArray(w.culto1?.louvores) ? w.culto1.louvores : [],
      hino: w.culto1?.hino || null,
      equipe: Array.isArray(w.culto1?.equipe) ? w.culto1.equipe : [],
    },
    culto2: {
      louvor: w.culto2?.louvor || null,
      hino: w.culto2?.hino || null,
      equipe: Array.isArray(w.culto2?.equipe) ? w.culto2.equipe : [],
    },
    culto3: {
      louvor: w.culto3?.louvor || null,
      equipe: Array.isArray(w.culto3?.equipe) ? w.culto3.equipe : [],
    },
    culto4: {
      enabled: Boolean(w.culto4?.enabled),
      musicas: Array.isArray(w.culto4?.musicas) ? w.culto4.musicas : [],
      equipe: Array.isArray(w.culto4?.equipe) ? w.culto4.equipe : [],
    },
  }));
}

export function sanitizeWeeksAgainstSongs(weeks, songs) {
  const validIds = new Set(songs.map((s) => s.id));
  const eligible = songs.filter((s) => !isExcludedFromAuto(s));
  const fallbackLouvor =
    eligible.find((s) => s.category === 'louvor')?.id ||
    eligible[0]?.id ||
    null;
  const fallbackHino =
    eligible.find((s) => s.category === 'hino')?.id ||
    fallbackLouvor;

  return normalizeWeeksRoster(weeks).map((w) => {
    const l1 = (w.culto1.louvores || []).map((id) => (validIds.has(id) ? id : fallbackLouvor)).filter(Boolean);
    while (l1.length < 3 && fallbackLouvor) l1.push(fallbackLouvor);

    return {
      ...w,
      culto1: {
        louvores: l1.slice(0, 3),
        hino: validIds.has(w.culto1.hino) ? w.culto1.hino : fallbackHino,
        equipe: w.culto1.equipe,
      },
      culto2: {
        louvor: validIds.has(w.culto2.louvor) ? w.culto2.louvor : (l1[0] || fallbackLouvor),
        hino: validIds.has(w.culto2.hino) ? w.culto2.hino : fallbackHino,
        equipe: w.culto2.equipe,
      },
      culto3: {
        louvor: validIds.has(w.culto3.louvor) ? w.culto3.louvor : fallbackLouvor,
        equipe: w.culto3.equipe,
      },
      culto4: {
        enabled: w.culto4.enabled,
        musicas: (w.culto4.musicas || []).filter((id) => validIds.has(id)),
        equipe: w.culto4.equipe,
      },
    };
  });
}

export async function saveScheduleToFirestore(notifyError = true) {
  try {
    await setDoc(escalaDocRef, {
      weeks: state.weeks,
      nomesCultos: state.cultoNames,
      rehearsalChecked: state.rehearsalChecked,
      atualizadoEm: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Erro ao salvar escala no Firestore:', err);
    if (notifyError) showToast(`Erro ao salvar escala no banco: ${err.message}`, 'warning');
  }
}

export async function loadFromFirestore() {
  try {
    const [musicasSnap, membrosSnap, escalaSnap] = await Promise.all([
      getDocs(musicasRef),
      getDocs(membrosRef),
      getDocs(collection(db, 'escalas12Semanas')),
    ]);

    state.songs = musicasSnap.docs
      .map(mapFirestoreSong)
      .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));

    state.team = membrosSnap.docs
      .map(mapFirestoreMember)
      .filter((m) => m.ativo)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    const padraoDoc = escalaSnap.docs.find((d) => d.id === 'padrao');
    const escalaData = padraoDoc ? padraoDoc.data() : null;

    state.cultoNames = normalizeCultoNames(escalaData?.nomesCultos);

    if (escalaData && Array.isArray(escalaData.weeks) && escalaData.weeks.length === 12) {
      state.weeks = sanitizeWeeksAgainstSongs(escalaData.weeks, state.songs);
      state.rehearsalChecked = escalaData.rehearsalChecked || {};
    } else {
      state.weeks = generateDefaultSchedule(state.songs);
      state.rehearsalChecked = {};
      if (state.songs.length > 0) {
        await saveScheduleToFirestore(false);
      }
    }
  } catch (err) {
    console.error('Erro ao carregar dados do Firestore:', err);
    showToast(`Erro ao conectar no Firestore: ${err.message}`, 'warning');
  }
}

export function getScheduledSongIds() {
  const ids = new Set();
  state.weeks.forEach((w) => {
    (w.culto1.louvores || []).forEach((id) => id && ids.add(id));
    if (w.culto1.hino) ids.add(w.culto1.hino);
    if (w.culto2.louvor) ids.add(w.culto2.louvor);
    if (w.culto2.hino) ids.add(w.culto2.hino);
    if (w.culto3.louvor) ids.add(w.culto3.louvor);
    if (w.culto4?.enabled) {
      (w.culto4.musicas || []).forEach((id) => id && ids.add(id));
    }
  });
  return ids;
}

export function getPendingSongs() {
  const scheduled = getScheduledSongIds();
  return state.songs.filter((s) => !isExcludedFromAuto(s) && !scheduled.has(s.id));
}

export function getSongWeeks(songId) {
  const list = [];
  state.weeks.forEach((w) => {
    const hit =
      (w.culto1.louvores || []).includes(songId) ||
      w.culto1.hino === songId ||
      w.culto2.louvor === songId ||
      w.culto2.hino === songId ||
      w.culto3.louvor === songId ||
      (w.culto4?.enabled && (w.culto4.musicas || []).includes(songId));
    if (hit) list.push(w.weekNumber);
  });
  return list;
}

export function getSongById(id) {
  return state.songs.find((s) => s.id === id) || null;
}

export function getMemberById(id) {
  return state.team.find((m) => m.id === id) || null;
}

export function getCultoRoster(week, cultoNum) {
  const key = `culto${cultoNum}`;
  const rawList = Array.isArray(week?.[key]?.equipe) ? week[key].equipe : [];
  return rawList
    .map((item) => {
      const member = getMemberById(item.memberId);
      if (!member) return null;
      return {
        memberId: member.id,
        name: member.name,
        role: (item.role || member.role || '').trim() || 'vocal',
      };
    })
    .filter(Boolean);
}

export function getWeeklyRehearsalItems(week) {
  const louvorIds = [];
  const addL = (id) => {
    if (id && !louvorIds.includes(id) && louvorIds.length < 4) louvorIds.push(id);
  };

  (week.culto1.louvores || []).forEach(addL);
  addL(week.culto3?.louvor);
  addL(week.culto2?.louvor);

  for (const s of state.songs) {
    if (louvorIds.length >= 4) break;
    if (s.category === 'louvor' && !isExcludedFromAuto(s)) addL(s.id);
  }

  const hinoId =
    week.culto1?.hino ||
    week.culto2?.hino ||
    state.songs.find((s) => s.category === 'hino' && !isExcludedFromAuto(s))?.id;

  const items = [];
  louvorIds.slice(0, 4).forEach((id, idx) => {
    const song = getSongById(id);
    if (song) items.push({ song, label: `Louvor ${idx + 1}` });
  });
  if (hinoId) {
    const hinoSong = getSongById(hinoId);
    if (hinoSong) items.push({ song: hinoSong, label: 'Hino CC' });
  }
  return items;
}