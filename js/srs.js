// 間隔複習排程與每日課程。這個檔案只有純函式，不碰畫面與儲存，方便測試。
import { CARDS, BY_ID, CONFUSABLE } from './kana.js';

export const MAX_INTERVAL = 180;
export const QUIZ_MIN = 8;
export const QUIZ_MAX = 12;

/* ---------- 日期（一律用本地日期字串 YYYY-MM-DD） ---------- */

export function dateKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const toUTC = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

export const addDays = (key, n) => new Date(toUTC(key) + n * 86400000).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000);

/* ---------- 單張卡片的排程 ---------- */

export function newCard(today) {
  return { interval: 1, ease: 2.3, due: addDays(today, 1), reps: 0, lapses: 0, added: today };
}

// result: 'again'（忘了）| 'good'（記得）| 'easy'（很簡單）
export function grade(card, result, today) {
  const c = { ...card, reps: card.reps + 1 };
  if (result === 'again') {
    c.ease = Math.max(1.3, +(card.ease - 0.2).toFixed(2));
    c.interval = 1;
    c.lapses += 1;
  } else {
    let next = card.interval <= 1 ? 3 : card.interval <= 3 ? 7 : Math.round(card.interval * card.ease);
    if (result === 'easy') {
      c.ease = Math.min(3, +(card.ease + 0.1).toFixed(2));
      next = Math.max(next + 1, Math.round(next * 1.3));
    }
    c.interval = Math.min(MAX_INTERVAL, next);
  }
  c.due = addDays(today, c.interval);
  return c;
}

// 測驗答錯：明天就再複習一次
export function quizMiss(card, today) {
  return { ...card, interval: 1, lapses: card.lapses + 1, due: addDays(today, 1) };
}

export function level(card) {
  if (!card) return 0; // 未學
  if (card.interval < 7) return 1; // 學習中
  if (card.interval < 21) return 2; // 記住了
  return 3; // 熟練
}

/* ---------- 每日課程 ---------- */

export const emptyDay = () => ({ reviews: 0, again: 0, news: 0, extra: 0, quiz: 0, right: 0, quizDone: false });
export const dayLog = (state, today) => state.log[today] || emptyDay();

export function dueCards(state, today) {
  return Object.keys(state.cards)
    .filter((id) => state.cards[id].due <= today)
    .sort((a, b) => {
      const x = state.cards[a], y = state.cards[b];
      // 間隔越短的卡片越容易忘，先複習
      return x.interval - y.interval || (x.due < y.due ? -1 : x.due > y.due ? 1 : 0);
    });
}

export function planToday(state, today) {
  const log = dayLog(state, today);
  const due = dueCards(state, today);
  const room = Math.max(0, state.settings.reviewLimit - log.reviews);
  const reviews = due.slice(0, room);
  const backlog = due.length - reviews.length;
  const quota = Math.max(0, state.settings.newPerDay + log.extra - log.news);
  const unseen = CARDS.filter((c) => !state.cards[c.id]).map((c) => c.id);
  // 複習量超過每日上限時先不加新內容，避免越積越多
  const news = backlog > 0 ? [] : unseen.slice(0, quota);
  const learned = Object.keys(state.cards).length + news.length;
  const quiz = !log.quizDone && learned > 0 && (reviews.length > 0 || news.length > 0 || log.reviews > 0 || log.news > 0);
  return { reviews, news, quiz, backlog, unseen: unseen.length, nextNew: unseen[0] || '' };
}

export function streak(state, today) {
  const active = (k) => {
    const d = state.log[k];
    return !!d && d.reviews + d.news + d.quiz > 0;
  };
  let k = active(today) ? today : addDays(today, -1);
  let n = 0;
  while (active(k)) {
    n += 1;
    k = addDays(k, -1);
  }
  return n;
}

/* ---------- 測驗 ---------- */

export function shuffle(list, rng = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 選三個干擾選項：先挑外形相近的，再挑同一行，最後補同類型。讀音相同的不能同時出現。
export function distractors(id, rng = Math.random) {
  const t = BY_ID.get(id);
  const same = CARDS.filter((c) => c.script === t.script && c.type === t.type && c.id !== id);
  const alike = CONFUSABLE.filter((g) => g.includes(id)).join('');
  const rank = (c) => (alike.includes(c.id) ? 0 : c.row === t.row ? 1 : 2);
  const pool = shuffle(same, rng).sort((a, b) => rank(a) - rank(b));
  const used = new Set([t.romaji]);
  const out = [];
  for (const c of pool) {
    if (used.has(c.romaji)) continue;
    used.add(c.romaji);
    out.push(c.id);
    if (out.length === 3) break;
  }
  return out;
}

// type: 'listen' 聽音選字 | 'read' 看字選音 | 'find' 看音選字
export function question(id, type, rng = Math.random) {
  return { id, type, options: shuffle([id, ...distractors(id, rng)], rng) };
}

export function buildQuiz(state, today, { audio = true, rng = Math.random, free = false } = {}) {
  const ids = Object.keys(state.cards);
  if (!ids.length) return [];
  const fresh = free ? [] : ids.filter((id) => state.cards[id].added === today);
  const weak = shuffle(ids.filter((id) => !fresh.includes(id)), rng)
    .sort((a, b) => state.cards[a].interval - state.cards[b].interval);
  const size = Math.min(QUIZ_MAX, Math.max(QUIZ_MIN, fresh.length * 2));
  const picks = shuffle(fresh, rng).slice(0, QUIZ_MAX);
  // 新學的每個至少一題，再加入較不熟的舊卡，仍不足就重複出題（題型不同）
  picks.push(...weak.slice(0, Math.max(0, size - picks.length)));
  const pool = [...picks];
  for (let i = 0; picks.length < size; i += 1) picks.push(pool[i % pool.length]);
  const types = audio ? ['listen', 'read', 'find'] : ['read', 'find'];
  const seen = {};
  const qs = picks.map((id, i) => {
    if (seen[id] === undefined) seen[id] = i % types.length;
    else seen[id] = (seen[id] + 1) % types.length;
    return question(id, types[seen[id]], rng);
  });
  // 避免同一個假名連續出現
  const out = shuffle(qs, rng);
  for (let i = 1; i < out.length; i += 1) {
    if (out[i].id !== out[i - 1].id) continue;
    const j = out.findIndex((q, k) => k > i && q.id !== out[i].id);
    if (j > 0) [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
