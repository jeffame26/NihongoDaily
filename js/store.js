// 進度儲存、匯出與匯入。資料只放在這支手機的 localStorage，不會上傳。
import { BY_ID } from './kana.js';
import { MAX_INTERVAL, emptyDay } from './srs.js';

const KEY = 'nihongodaily.v1';
const KEY_PREV = 'nihongodaily.v1.beforeImport';

export const DEFAULTS = { newPerDay: 5, reviewLimit: 60, rate: 0.8, autoplay: true };

export const emptyState = () => ({
  app: 'NihongoDaily', version: 1, settings: { ...DEFAULTS }, cards: {}, log: {}, flags: {}, lastBackup: '',
});

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const isDate = (v) => typeof v === 'string' && DATE.test(v);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v, min, max, def) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
const int = (v, min, max, def) => Math.round(num(v, min, max, def));

// 讀進來的資料一律重新整理成已知欄位，不認得的內容直接丟掉
export function sanitize(raw) {
  if (!isObj(raw) || raw.app !== 'NihongoDaily' || raw.version !== 1 || !isObj(raw.cards)) {
    throw new Error('這不是 NihongoDaily 的備份檔');
  }
  const s = emptyState();
  const set = isObj(raw.settings) ? raw.settings : {};
  s.settings = {
    newPerDay: int(set.newPerDay, 1, 20, DEFAULTS.newPerDay),
    reviewLimit: int(set.reviewLimit, 10, 200, DEFAULTS.reviewLimit),
    rate: num(set.rate, 0.4, 1.2, DEFAULTS.rate),
    autoplay: typeof set.autoplay === 'boolean' ? set.autoplay : DEFAULTS.autoplay,
  };
  for (const [id, c] of Object.entries(raw.cards)) {
    if (!BY_ID.has(id) || !isObj(c) || !isDate(c.due) || !isDate(c.added)) continue;
    s.cards[id] = {
      interval: int(c.interval, 1, MAX_INTERVAL, 1),
      ease: num(c.ease, 1.3, 3, 2.3),
      due: c.due,
      reps: int(c.reps, 0, 1e6, 0),
      lapses: int(c.lapses, 0, 1e6, 0),
      added: c.added,
    };
  }
  for (const [day, d] of Object.entries(isObj(raw.log) ? raw.log : {})) {
    if (!isDate(day) || !isObj(d)) continue;
    const e = emptyDay();
    for (const k of Object.keys(e)) {
      e[k] = k === 'quizDone' ? d[k] === true : int(d[k], 0, 1e5, 0);
    }
    s.log[day] = e;
  }
  for (const [id, note] of Object.entries(isObj(raw.flags) ? raw.flags : {})) {
    if (BY_ID.has(id) && typeof note === 'string') s.flags[id] = note.slice(0, 200);
  }
  s.lastBackup = isDate(raw.lastBackup) ? raw.lastBackup : '';
  return s;
}

export function load() {
  let text = null;
  try {
    text = localStorage.getItem(KEY);
  } catch {
    return { state: emptyState(), problem: '這個瀏覽模式不能儲存資料，關閉後進度會消失。' };
  }
  if (!text) return { state: emptyState(), problem: '' };
  try {
    return { state: sanitize(JSON.parse(text)), problem: '' };
  } catch {
    // 不覆蓋壞掉的內容，另存一份再重新開始
    try {
      localStorage.setItem(`${KEY}.broken`, text);
    } catch { /* 空間不足時略過 */ }
    return { state: emptyState(), problem: '先前的進度讀取失敗，已另外保留一份。可以從「設定」匯入備份。' };
  }
}

export function save(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function keepBeforeImport(state) {
  localStorage.setItem(KEY_PREV, JSON.stringify(state));
}

export function takeBeforeImport() {
  const text = localStorage.getItem(KEY_PREV);
  if (!text) return null;
  const s = sanitize(JSON.parse(text));
  localStorage.removeItem(KEY_PREV);
  return s;
}

export const hasBeforeImport = () => {
  try {
    return !!localStorage.getItem(KEY_PREV);
  } catch {
    return false;
  }
};

// iPhone 用分享選單存到「檔案」；其他瀏覽器直接下載。回傳 false 代表使用者取消
export async function exportFile(state, today) {
  const name = `nihongodaily-backup-${today}.json`;
  const blob = new Blob([JSON.stringify({ ...state, lastBackup: today }, null, 1)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return true;
}
