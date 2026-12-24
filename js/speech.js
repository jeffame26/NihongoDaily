// 日文朗讀：使用系統內建語音，不需要網路服務。
const synth = window.speechSynthesis;
let voice = null;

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

export function speak(text, rate = 0.8) {
  if (!hasVoice()) return false;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ja-JP';
  u.voice = voice;
  u.rate = rate;
  synth.speak(u);
  return true;
}

export function stop() {
  if (synth) synth.cancel();
}
