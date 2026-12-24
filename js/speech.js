// 日文發音。單音用內建音檔（音量一致），例字用系統內建語音。都不需要網路服務。
import { CLIPS, CLIPS_URL, CLIPS_RATE } from './clips.js';
import { toKatakana } from './kana.js';

const synth = window.speechSynthesis;
const Ctx = window.AudioContext || window.webkitAudioContext;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
let voice = null;
let ctx = null;
let source = null;
let buffer = null;
let loading = null;
let turn = 0; // 每次播放加一，晚到的舊播放就不會再出聲

/* ---------- 內建音檔 ---------- */

function load() {
  if (!loading) {
    loading = fetch(CLIPS_URL)
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then((data) => new OfflineAudioContext(1, 1, CLIPS_RATE).decodeAudioData(data))
      .then((b) => { buffer = b; })
      .catch(() => { loading = null; }); // 下次播放再試
  }
  return loading;
}

const clipOf = (text) => {
  const k = toKatakana(text);
  return Object.hasOwn(CLIPS, k) ? CLIPS[k] : null;
};

async function playClip(clip, mine, onend) {
  // iPhone 只允許在點擊當下啟用聲音，所以要在任何等待之前呼叫 resume
  if (!ctx) ctx = new Ctx();
  const c = ctx;
  const awake = c.state === 'running' || Promise.race([c.resume().then(() => true, () => false), wait(800).then(() => false)]);
  if (!buffer) await load();
  const ok = await awake;
  if (mine !== turn) return true;
  if (!ok) { release(); return false; }
  if (!buffer) return false;
  source = c.createBufferSource();
  source.buffer = buffer;
  source.connect(c.destination);
  source.onended = () => { if (mine === turn) onend(); };
  source.start(0, clip[0], clip[1]);
  return true;
}

function release() {
  if (ctx) ctx.close().catch(() => {});
  ctx = null;
}

if (Ctx) load();
// 回到 APP 時重新建立，避免 iPhone 從背景回來後沒有聲音
document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });

/* ---------- 系統語音 ---------- */

function pick() {
  if (!synth) return;
  const ja = synth.getVoices().filter((v) => /^ja([-_]|$)/i.test(v.lang));
  voice = ja.find((v) => v.localService) || ja[0] || null;
}

pick();
if (synth && synth.addEventListener) synth.addEventListener('voiceschanged', pick);

// 有些瀏覽器要等一下才列得出語音，所以每次詢問時都重新確認
export function hasVoice() {
  if (!voice) pick();
  return !!voice;
}

function playVoice(text, rate, mine, onend) {
  if (!hasVoice()) return false;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ja-JP';
  u.voice = voice;
  u.rate = rate;
  u.onend = () => { if (mine === turn) onend(); };
  u.onerror = u.onend;
  synth.speak(u);
  return true;
}

/* ---------- 對外 ---------- */

export const hasKana = () => !!Ctx || hasVoice();

// onend：播完；onfail：沒有任何方式可以播放。被下一次播放或 stop 取代時都不會呼叫。
export function speak(text, { rate = 0.8, onend = () => {}, onfail = () => {} } = {}) {
  stop();
  const mine = turn;
  const viaVoice = () => { if (mine === turn && !playVoice(text, rate, mine, onend)) onfail(); };
  const clip = Ctx && clipOf(text);
  if (clip) playClip(clip, mine, onend).catch(() => false).then((ok) => { if (!ok) viaVoice(); });
  else viaVoice();
}

export function stop() {
  turn += 1;
  if (source) {
    try { source.stop(); } catch { /* 已經停了 */ }
    source = null;
  }
  // 沒有在播時不要 cancel，否則下一句的開頭可能被切掉
  if (synth && (synth.speaking || synth.pending)) synth.cancel();
}
