import { db } from '../firebase-config.js';
import { collection, doc } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

export const THEME_KEY = 'controle_escala_louvor_theme_v1';
export const AVAILABLE_TAGS = ['primeira', 'segunda', 'terceira', 'quarta', 'quinta', 'hino', 'ceia'];
export const DEFAULT_ROLES = ['vocal', 'violao', 'teclado', 'baixo', 'bateria', 'guitarra', 'backing'];
export const DEFAULT_CULTO_NAMES = {
  1: 'Culto 1',
  2: 'Culto 2',
  3: 'Culto 3',
  4: 'Culto 4',
};

export const SLOT_TAG_SEQUENCE = ['primeira', 'segunda', 'terceira', 'quarta', 'quinta', 'hino', 'ceia'];

export const musicasRef = collection(db, 'musicas');
export const membrosRef = collection(db, 'membrosEquipe');
export const escalaDocRef = doc(db, 'escalas12Semanas', 'padrao');

export const TONE_SEMITONES = {
  'C': 0,
  'C#': 1, 'DB': 1,
  'DB, CAPO 1 CASA C': 2,
  'D': 2, 'D MAIOR': 2,
  'D#': 3, 'EB': 3,
  'E': 4,
  'F': 5,
  'F#': 6, 'GB': 6,
  'G': 7,
  'G#': 8, 'AB': 8,
  'A': 9,
  'A#': 10, 'BB': 10,
  'B': 11, 'BM': 2,
};

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isExcludedFromAuto(song) {
  return Boolean(song?.foraDasEscalas);
}

export function normalizeTags(rawTags) {
  if (Array.isArray(rawTags)) {
    return rawTags.map((t) => String(t).trim().toLowerCase()).filter((t) => AVAILABLE_TAGS.includes(t));
  }
  if (typeof rawTags === 'string') {
    return rawTags
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter((t) => AVAILABLE_TAGS.includes(t));
  }
  return [];
}

export function mapFirestoreSong(docSnap) {
  const d = docSnap.data() || {};
  const tags = normalizeTags(d.tags);
  const isHino =
    d.category === 'hino' ||
    d.categoria === 'hino' ||
    tags.includes('hino') ||
    /^cc\s*\d+/i.test(String(d.titulo || d.title || '').trim());

  return {
    id: docSnap.id,
    title: (d.titulo || d.title || '').trim() || 'Sem título',
    category: isHino ? 'hino' : 'louvor',
    tags,
    tone: (d.tom || d.tone || '').trim(),
    version: (d.versao || d.version || '').trim(),
    observacoes: (d.observacoes || '').trim(),
    fase: d.fase || 'pronta',
    foraDasEscalas: Boolean(d.foraDasEscalas),
  };
}

export function mapFirestoreMember(docSnap) {
  const d = docSnap.data() || {};
  return {
    id: docSnap.id,
    name: (d.nome || d.name || '').trim() || 'Sem nome',
    role: (d.funcao || d.role || 'vocal').trim() || 'vocal',
    ativo: d.ativo !== false,
  };
}

export function getToneSemitone(toneStr) {
  if (!toneStr) return null;
  const up = toneStr.trim().toUpperCase();
  if (TONE_SEMITONES[up] !== undefined) return TONE_SEMITONES[up];
  const token = up.split(/[\s,/-]+/)[0];
  return TONE_SEMITONES[token] !== undefined ? TONE_SEMITONES[token] : null;
}

export function toneDistance(toneA, toneB) {
  const sA = getToneSemitone(toneA);
  const sB = getToneSemitone(toneB);
  if (sA === null || sB === null) return 6;
  const diff = Math.abs(sA - sB) % 12;
  return diff > 6 ? 12 - diff : diff;
}

export function getExpectedTagForPosition(positionIndex) {
  const idx = Math.max(0, Number(positionIndex) || 0);
  return SLOT_TAG_SEQUENCE[Math.min(idx, SLOT_TAG_SEQUENCE.length - 1)];
}

export function tagRankForPosition(song, positionIndex) {
  const tags = song?.tags || [];
  const expectedTag = getExpectedTagForPosition(positionIndex);
  if (tags.includes(expectedTag)) return 0;

  const seqIdx = SLOT_TAG_SEQUENCE.findIndex((t) => tags.includes(t));
  if (seqIdx === -1) return 4;

  const expectedIdx = SLOT_TAG_SEQUENCE.indexOf(expectedTag);
  return 1 + Math.abs(seqIdx - expectedIdx);
}

export function pickSongForSlot({
  candidates,
  usedIds,
  usageCount = null,
  positionIndex = 0,
  anchorTone = null,
  allowDuplicateInWeek = false,
}) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const getCount = (song) => (usageCount ? (usageCount.get(song.id) || 0) : 0);

  const scoreCandidate = (song, ignoreUsed) => {
    const count = getCount(song);
    const usagePenalty = count * 100;
    const weekDupPenalty = !allowDuplicateInWeek && !ignoreUsed && usedIds?.has(song.id) ? 500 : 0;
    const tagScore = tagRankForPosition(song, positionIndex) * 15;
    const toneScore = anchorTone && song.tone ? toneDistance(anchorTone, song.tone) * 2 : 6;
    return usagePenalty + weekDupPenalty + tagScore + toneScore;
  };

  const unusedPool = candidates.filter((s) => !usedIds?.has(s.id));
  const pool = !allowDuplicateInWeek && unusedPool.length > 0 ? unusedPool : candidates;
  const ignoreUsed = allowDuplicateInWeek || unusedPool.length === 0;

  const sorted = [...pool].sort((a, b) => {
    const scA = scoreCandidate(a, ignoreUsed);
    const scB = scoreCandidate(b, ignoreUsed);
    if (scA !== scB) return scA - scB;
    return (a.title || '').localeCompare(b.title || '', 'pt-BR');
  });

  const chosen = sorted[0] || null;
  if (chosen) {
    if (usedIds) usedIds.add(chosen.id);
    if (usageCount) usageCount.set(chosen.id, getCount(chosen) + 1);
  }
  return chosen;
}

export function liturgicalOrderScore(song) {
  const tags = song.tags || [];
  if (tags.includes('primeira')) return 1;
  if (tags.includes('segunda')) return 2;
  if (tags.includes('terceira')) return 3;
  if (tags.includes('quarta')) return 4;
  if (tags.includes('quinta')) return 5;
  if (tags.includes('hino')) return 6;
  if (tags.includes('ceia')) return 7;
  return 8;
}

export function sortSongsLiturgicalAndTonal(songs) {
  if (songs.length <= 1) return [...songs];
  return [...songs].sort((a, b, index) => {
    const scoreA = tagRankForPosition(a, index);
    const scoreB = tagRankForPosition(b, index);
    if (scoreA !== scoreB) return scoreA - scoreB;
    return a.title.localeCompare(b.title, 'pt-BR');
  });
}

export function showToast(msg, type = 'success') {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  const palette =
    type === 'success'
      ? 'bg-emerald-600 text-white'
      : type === 'warning'
      ? 'bg-amber-600 text-white'
      : 'bg-slate-800 text-white dark:bg-slate-700';

  el.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-lg text-xs sm:text-sm font-medium ${palette} transition-all duration-200`;
  el.textContent = msg;
  container.appendChild(el);

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    setTimeout(() => el.remove(), 220);
  }, 2800);
}