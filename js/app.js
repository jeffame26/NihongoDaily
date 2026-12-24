import { CARDS, BY_ID, chartRows, spokenText } from './kana.js';
import * as srs from './srs.js';
import * as store from './store.js';
import { speak, stop as stopSound, hasVoice, hasKana } from './speech.js';
import { mountPad } from './trace.js';
import { VOICE_CREDIT } from './clips.js';

const $ = (s, root = document) => root.querySelector(s);
const view = $('#view');
const tabs = $('#tabs');
const sheet = $('#sheet');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const loaded = store.load();
let state = loaded.state;
let tab = 'today';
let shownDay = srs.dateKey();
let chart = { script: 'h', type: 'seion' };
let ses = null; // 進行中的課程
let pad = null;
let undoReset = null;

const today = () => srs.dateKey();
const LEVELS = ['未學', '學習中', '記住了', '熟練'];
const TYPES = { seion: '清音', daku: '濁音', yoon: '拗音' };

function persist() {
  if (!store.save(state)) toast('進度沒有存成功，可能是儲存空間不足。請先到「設定」匯出備份。');
}

function logDay(changes) {
  const day = today();
  const cur = srs.dayLog(state, day);
  const next = { ...cur };
  for (const [k, v] of Object.entries(changes)) next[k] = typeof v === 'boolean' ? v : cur[k] + v;
  state.log[day] = next;
}

/* ---------- 共用小元件 ---------- */

let toastTimer = 0;
function toast(text, action) {
  const box = document.createElement('div');
  box.append(text);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = action.label;
    b.onclick = () => { $('#toast').replaceChildren(); action.run(); };
    box.append(b);
  }
  $('#toast').replaceChildren(box);
  clearTimeout(toastTimer);
  if (!action || !action.stay) toastTimer = setTimeout(() => $('#toast').replaceChildren(), action ? 9000 : 4500);
}

// 播放中的發音按鈕會變色，播完恢復
let playTimer = 0;
function unmark() {
  clearTimeout(playTimer);
  document.querySelectorAll('.playing').forEach((b) => b.classList.remove('playing'));
}
function stop() { stopSound(); unmark(); }

function play(text, act, value, failed) {
  unmark();
  document.querySelectorAll(`[data-act="${act}"]`).forEach((b) => { if (b.dataset.v === value) b.classList.add('playing'); });
  playTimer = setTimeout(unmark, 8000); // 有些手機不會通知播放結束
  speak(text, { rate: state.settings.rate, onend: unmark, onfail() { unmark(); toast(failed); } });
}
const say = (text) => play(text, 'say', text, '這個裝置沒有日文語音。iPhone 可到「設定 → 輔助使用」的語音選項下載日文。');
const sayCard = (id) => play(spokenText(BY_ID.get(id)), 'say-card', id, '聲音沒有播放成功，請再按一次。');
const autoSay = (id) => { if (state.settings.autoplay && hasKana()) sayCard(id); };

const padHtml = (id) =>
  `<div class="pad"><span lang="ja" class="${id.length > 1 ? 'two' : ''}">${esc(id)}</span><canvas aria-hidden="true"></canvas></div>`;

const traceTools = `<div class="row" id="tools">
  <button type="button" class="btn" data-act="trace" aria-pressed="false">描寫</button>
  <button type="button" class="btn" data-act="trace-undo" hidden>退一筆</button>
  <button type="button" class="btn" data-act="trace-clear" hidden>清除</button>
</div>`;

function facts(card) {
  const rows = [];
  if (card.origin) rows.push(['字源', `<span lang="ja">${esc(card.origin)}</span>`]);
  if (card.base) rows.push(['組成', esc(card.base)]);
  if (card.word) {
    const w = card.word;
    const kanji = w.kanji && w.kanji !== w.kana ? `（<span lang="ja">${esc(w.kanji)}</span>）` : '';
    rows.push(['例字', `<button type="button" class="say" lang="ja" data-act="say" data-v="${esc(w.kana)}" aria-label="播放 ${esc(w.kana)}">${esc(w.kana)}</button>${kanji}${kanji && w.kanji === w.mean ? '' : ` ${esc(w.mean)}`}`]);
  }
  if (card.tip) rows.push(['提示', esc(card.tip)]);
  return `<dl class="facts">${rows.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>`;
}

/* ---------- 換頁平移 ---------- */

const EASE = 'cubic-bezier(.32,.72,0,1)';
const calm = matchMedia('(prefers-reduced-motion: reduce)'); // 手機開了「減少動態效果」就不平移
let endSlide = null;

// 留一份舊畫面往一邊移出，draw() 畫好的新畫面從另一邊移入。dir：1 往後，-1 往前。
// draw() 必須同步執行，自動播放的聲音才算在這次點擊裡。
function slide(dir, draw, part = '#view') {
  if (endSlide) endSlide();
  const old = $(part);
  if (!dir || calm.matches || !old) { draw(); return; }
  const box = old.getBoundingClientRect();
  const ghost = document.createElement('div');
  const copy = old.cloneNode(true);
  ghost.className = 'ghost';
  ghost.inert = true;
  [copy, ...copy.querySelectorAll('[id], [data-act]')].forEach((el) => { el.removeAttribute('id'); el.removeAttribute('data-act'); });
  const drawn = old.querySelectorAll('canvas');
  copy.querySelectorAll('canvas').forEach((c, i) => { if (c.width && c.height) c.getContext('2d').drawImage(drawn[i], 0, 0); });
  Object.assign(copy.style, { position: 'absolute', left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px` });
  ghost.append(copy);

  draw();
  document.body.append(ghost);
  view.classList.add('moving');
  const w = innerWidth;
  const timing = { duration: 340, easing: EASE, fill: 'both' };
  const out = copy.animate({ transform: ['translateX(0)', `translateX(${-dir * w}px)`] }, timing);
  const into = ($(part) || view).animate({ transform: [`translateX(${dir * w}px)`, 'translateX(0)'] }, timing);
  const end = () => {
    endSlide = null;
    out.cancel();
    into.cancel();
    ghost.remove();
    view.classList.remove('moving');
  };
  endSlide = end;
  const finish = () => { if (endSlide === end) end(); };
  into.onfinish = finish;
  setTimeout(finish, 700); // 保險：動畫被系統暫停時也要恢復可以點擊
}
const nextCard = (draw) => slide(1, draw, '#view .card'); // 課程中只移動卡片，上方進度條不動

function show(html, { lesson = false, end = false } = {}) {
  view.innerHTML = html;
  view.classList.toggle('lesson', lesson);
  view.classList.toggle('end', end);
  tabs.hidden = lesson;
  const p = $('.pad', view);
  pad = p ? mountPad(p) : null;
  for (const b of tabs.children) {
    if (b.dataset.v === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
}

function go(name) {
  const order = [...tabs.children].map((b) => b.dataset.v);
  // 離開課程或完成畫面算是往前退；其他依底部選單的左右順序
  const dir = ses || view.classList.contains('end') ? -1 : Math.sign(order.indexOf(name) - order.indexOf(tab));
  slide(dir, () => {
    tab = name;
    ses = null;
    stop();
    render();
    scrollTo(0, 0);
    view.focus({ preventScroll: true });
  });
}

function render() {
  shownDay = today();
  ({ today: renderToday, chart: renderChart, progress: renderProgress, settings: renderSettings })[tab]();
}

/* ---------- 今日 ---------- */

function renderToday() {
  const day = today();
  const p = srs.planToday(state, day);
  const log = srs.dayLog(state, day);
  const learned = Object.keys(state.cards).length;
  const studied = log.reviews + log.news > 0;
  const todo = p.reviews.length > 0 || p.news.length > 0 || p.quiz;
  const minutes = Math.max(1, Math.round((p.reviews.length * 7 + p.news.length * 40 + (p.quiz ? 80 : 0)) / 60));
  const lastNew = Object.keys(state.cards).filter((id) => state.cards[id].added === day).pop();
  const face = p.news[0] || p.reviews[0] || lastNew || p.nextNew || 'あ';

  let title = '今天的練習';
  let sub = `大約 ${minutes} 分鐘`;
  if (!learned) { title = '從「あ」<wbr>開始'; sub = `先學 ${p.news.length} 個平假名，大約 ${minutes} 分鐘`; }
  else if (!todo) { title = '今天完成了'; sub = p.nextNew ? '明天會安排該複習的假名' : '五十音都學過了，之後持續複習就好'; }
  else if (studied) { title = '繼續練習'; sub = `還剩大約 ${minutes} 分鐘`; }

  const step = (name, desc, left, done) => `<li class="${done ? 'done' : ''}"><b>${name}</b><span class="n">${done ? '完成' : left}</span><span class="soft">${desc}</span></li>`;
  const list = [];
  if (p.reviews.length || log.reviews) list.push(step('複習', '看假名，想讀音，再自己評分', p.reviews.length, !p.reviews.length));
  if (p.news.length || log.news) list.push(step('新的假名', p.news.length ? `<span lang="ja">${p.news.map(esc).join('　')}</span>` : `今天學了 ${log.news} 個`, p.news.length, !p.news.length));
  if (p.quiz || log.quizDone) list.push(step('小測驗', hasKana() ? '聽音選字、看字選音' : '看字選音、看音選字', '1 回', log.quizDone));

  const notes = [];
  if (loaded.problem) notes.push(`<p>${esc(loaded.problem)}</p>`);
  if (p.backlog) notes.push(`<p>還有 ${p.backlog} 張到期卡片超過今天的上限，會排到之後，這段期間先不加新的假名。</p>`);
  const since = state.lastBackup ? srs.diffDays(state.lastBackup, day) : Infinity;
  if (learned >= 20 && since >= 14) notes.push('<p>超過兩週沒有備份了。進度只存在這支手機裡。</p><button type="button" class="btn" data-act="export">匯出備份</button>');

  show(`
  <header class="band"><div class="wrap hero">
    <div class="txt"><h1>${title}</h1><p class="soft">${sub}</p></div>
    ${padHtml(face)}
  </div></header>
  <div class="wrap page">
    ${todo ? `<button type="button" class="btn main wide" data-act="start">${studied ? '繼續' : '開始'}</button>` : ''}
    ${list.length ? `<ol class="steps">${list.join('')}</ol>` : ''}
    ${!todo ? `<div class="row">
      ${learned ? '<button type="button" class="btn" data-act="free">自由練習</button>' : ''}
      ${p.nextNew && !p.backlog ? `<button type="button" class="btn" data-act="extra">再學 ${Math.min(5, p.unseen)} 個</button>` : ''}</div>` : ''}
    ${notes.map((n) => `<div class="note">${n}</div>`).join('')}
  </div>`);
}

/* ---------- 課程流程：複習 → 新內容 → 測驗 ---------- */

function startLesson() {
  const p = srs.planToday(state, today());
  ses = { reviews: p.reviews, news: p.news, quiz: p.quiz, phase: '', queue: [], i: 0, done: 0, total: 0, graded: new Set(), right: 0, asked: 0, missed: new Set(), free: false };
  nextPhase();
}

function startFree() {
  ses = { free: true, phase: '', graded: new Set(), right: 0, asked: 0, missed: new Set() };
  beginQuiz();
}

function setPhase(phase, queue) {
  Object.assign(ses, { phase, queue, i: 0, done: 0, total: queue.length, open: false, answer: '' });
  drawLesson();
}

function beginQuiz() {
  setPhase('quiz', srs.buildQuiz(state, today(), { audio: hasKana(), free: ses.free }));
}

function nextPhase() {
  if (ses.reviews.length) { const q = ses.reviews; ses.reviews = []; setPhase('review', q); return; }
  if (ses.news.length) { const q = ses.news; ses.news = []; setPhase('learn', q); return; }
  if (ses.quiz) { ses.quiz = false; beginQuiz(); return; }
  finish();
}

function advance() {
  ses.i += 1;
  ses.open = false;
  ses.answer = '';
  if (ses.i < ses.queue.length) { drawLesson(); return; }
  if (ses.phase === 'quiz') {
    if (!ses.free) { logDay({ quizDone: true }); persist(); }
    finish();
  } else nextPhase();
}

function top(label) {
  const pct = ses.total ? Math.round((ses.done / ses.total) * 100) : 0;
  return `<div class="lesson-top"><button type="button" class="x" data-act="quit">離開</button>
    <div class="bar" role="progressbar" aria-label="${label}進度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
    <span class="soft">${label} ${Math.min(ses.done + 1, ses.total)}/${ses.total}</span></div>`;
}

function drawLesson({ keep = false } = {}) {
  ({ review: drawReview, learn: drawLearn, quiz: drawQuiz })[ses.phase]();
  if (!keep) scrollTo(0, 0);
  view.focus({ preventScroll: true });
}

function drawReview() {
  const id = ses.queue[ses.i];
  const c = BY_ID.get(id);
  const card = state.cards[id];
  const when = (r) => `${srs.diffDays(today(), srs.grade(card, r, today()).due)} 天後`;
  const again = ses.graded.has(id);
  show(`<div class="wrap">${top('複習')}<div class="card">
    ${padHtml(id)}
    <p class="sound ${ses.open ? '' : 'hide'}">${ses.open ? c.romaji : '?'}</p>
    ${ses.open ? `
      <div class="grades">
        <button type="button" class="btn" data-act="grade" data-v="again">忘了<small>${again ? '再看一次' : '明天'}</small></button>
        <button type="button" class="btn good" data-act="grade" data-v="good">記得<small>${again ? '繼續' : when('good')}</small></button>
        <button type="button" class="btn" data-act="grade" data-v="easy" ${again ? 'disabled' : ''}>很簡單<small>${again ? '—' : when('easy')}</small></button>
      </div>
      <button type="button" class="btn" data-act="say-card" data-v="${id}">再聽一次</button>
      ${facts(c)}` : `
      <p class="soft">先在心裡唸出來，再看答案</p>
      <button type="button" class="btn main wide" data-act="reveal">看答案</button>`}
  </div></div>`, { lesson: true });
}

function gradeCard(result) {
  const id = ses.queue[ses.i];
  if (!ses.graded.has(id)) {
    // 同一張卡片在同一輪只有第一次作答會影響排程
    ses.graded.add(id);
    state.cards[id] = srs.grade(state.cards[id], result, today());
    logDay({ reviews: 1, again: result === 'again' ? 1 : 0 });
    persist();
  }
  if (result === 'again') ses.queue.splice(Math.min(ses.i + 4, ses.queue.length), 0, id);
  else ses.done += 1;
  advance();
}

function drawLearn() {
  const id = ses.queue[ses.i];
  const c = BY_ID.get(id);
  show(`<div class="wrap">${top('新的假名')}<div class="card">
    ${padHtml(id)}
    <p class="sound">${c.romaji}</p>
    <div class="row"><button type="button" class="btn" data-act="say-card" data-v="${id}">聽發音</button></div>
    ${traceTools}
    ${facts(c)}
    <button type="button" class="btn main wide" data-act="learned">記住了，下一個</button>
  </div></div>`, { lesson: true });
  autoSay(id);
}

function learned() {
  const id = ses.queue[ses.i];
  if (!state.cards[id]) {
    state.cards[id] = srs.newCard(today());
    logDay({ news: 1 });
    persist();
  }
  ses.done += 1;
  advance();
}

const ASK = { listen: '聽到的是哪一個？', read: '這個怎麼唸？', find: '哪一個是這個音？' };

function drawQuiz() {
  const q = ses.queue[ses.i];
  const c = BY_ID.get(q.id);
  const face = q.type === 'listen'
    ? '<button type="button" class="btn" data-act="say-card" data-v="' + q.id + '">再聽一次</button>'
    : q.type === 'read' ? `<span lang="ja" class="big ${q.id.length > 1 ? 'two' : ''}">${q.id}</span>`
      : `<span class="roma">${c.romaji}</span>`;
  const opt = (id) => {
    const o = BY_ID.get(id);
    const mark = !ses.answer ? '' : id === q.id ? 'right' : id === ses.answer ? 'wrong' : '';
    const text = q.type === 'read' ? o.romaji : id;
    const other = q.type === 'read' ? `<span lang="ja">${id}</span>` : o.romaji;
    const hint = ses.answer ? `<small>${mark === 'right' ? '正確　' : mark === 'wrong' ? '你選的　' : ''}${other}</small>` : '';
    return `<button type="button" ${q.type === 'read' ? '' : 'lang="ja"'} class="${mark}" data-act="answer" data-v="${id}" ${ses.answer ? 'disabled' : ''}><span>${text}${hint}</span></button>`;
  };
  const ok = ses.answer === q.id;
  show(`<div class="wrap">${top(ses.free ? '自由練習' : '小測驗')}<div class="card">
    <h2>${ASK[q.type]}</h2>
    <div class="ask">${face}</div>
    <div class="opts">${q.options.map(opt).join('')}</div>
    ${ses.answer ? `<p role="status">${ok ? '答對了' : `答案是 <span lang="ja">${q.id}</span>（${c.romaji}），等一下會再問一次`}</p>
      <button type="button" class="btn main wide" data-act="next">下一題</button>
      ${ok || !c.tip ? '' : `<p class="soft">${esc(c.tip)}</p>`}` : ''}
  </div></div>`, { lesson: true });
  if (q.type === 'listen' && !ses.answer && hasKana()) sayCard(q.id);
}

function answer(id) {
  const q = ses.queue[ses.i];
  if (ses.answer) return;
  ses.answer = id;
  const ok = id === q.id;
  if (!q.retry) {
    ses.asked += 1;
    if (ok) ses.right += 1;
    logDay({ quiz: 1, right: ok ? 1 : 0 });
  }
  if (ok) ses.done += 1;
  else {
    if (!ses.missed.has(q.id)) {
      ses.missed.add(q.id);
      state.cards[q.id] = srs.quizMiss(state.cards[q.id], today());
    }
    ses.queue.push({ ...srs.question(q.id, q.type), retry: true });
  }
  persist();
  drawLesson({ keep: true });
  if (q.type !== 'listen' || !ok) autoSay(q.id);
}

function finish() {
  const s = ses;
  ses = null;
  stop();
  const log = srs.dayLog(state, today());
  const n = srs.streak(state, today());
  tab = 'today';
  show(`<header class="band"><div class="wrap"><h1>${s.free ? '練習完成' : '今天完成了'}</h1>
    <p class="soft">${s.asked ? `測驗答對 ${s.right}／${s.asked} 題` : '做得很好'}</p></div></header>
  <div class="wrap page">
    <div class="big3">
      <div><b>${n}</b><span class="soft">連續天數</span></div>
      <div><b>${log.news}</b><span class="soft">今天新學</span></div>
      <div><b>${log.reviews}</b><span class="soft">今天複習</span></div>
    </div>
    ${s.missed.size ? `<section class="sec"><h2>明天會再複習</h2><div class="chips">${[...s.missed].map(chip).join('')}</div></section>` : ''}
    <button type="button" class="btn main wide" data-act="tab" data-v="today">回到今日</button>
  </div>`, { end: true });
  scrollTo(0, 0);
  view.focus({ preventScroll: true });
}

const chip = (id) => `<button type="button" lang="ja" data-act="detail" data-v="${id}" aria-label="${id}，${BY_ID.get(id).romaji}">${id}</button>`;

/* ---------- 五十音表 ---------- */

function renderChart() {
  const { script, type } = chart;
  const cell = (id) => {
    if (!id) return '<span></span>';
    const lv = srs.level(state.cards[id]);
    const r = BY_ID.get(id).romaji;
    return `<button type="button" class="l${lv}" data-act="detail" data-v="${id}" aria-label="${id}，${r}，${LEVELS[lv]}"><b lang="ja">${id}</b><small>${r}</small></button>`;
  };
  const seg = (act, cur, items) => `<div class="seg">${items.map(([v, t]) => `<button type="button" data-act="${act}" data-v="${v}" aria-pressed="${v === cur}">${t}</button>`).join('')}</div>`;
  show(`<div class="wrap page">
    <h1>五十音表</h1>
    <div class="sec">
      ${seg('script', script, [['h', '平假名'], ['k', '片假名']])}
      ${seg('type', type, Object.entries(TYPES))}
    </div>
    <div class="chart ${type === 'yoon' ? 'c3' : 'c5'}">${chartRows(script, type).flat().map(cell).join('')}</div>
    <div class="key">${LEVELS.map((t, i) => `<span class="l${i}">${t}</span>`).join('')}</div>
    <div class="sec">
      <h2>表裡沒有的兩個符號</h2>
      <p><b lang="ja">っ／ッ</b>：小寫的「つ」代表停一拍再發下一個音，例如 <button type="button" class="say" lang="ja" data-act="say" data-v="きっぷ">きっぷ</button>（票）。</p>
      <p><b lang="ja">ー</b>：片假名的長音，把前一個音拉長一拍，例如 <button type="button" class="say" lang="ja" data-act="say" data-v="コーヒー">コーヒー</button>（咖啡）。</p>
    </div>
  </div>`);
}

function openDetail(id) {
  const c = BY_ID.get(id);
  const card = state.cards[id];
  const flagged = state.flags[id] !== undefined;
  sheet.innerHTML = `<div class="grip" aria-hidden="true"></div><div class="card">
    ${padHtml(id)}
    <p class="sound">${c.romaji}</p>
    <div class="row"><button type="button" class="btn" data-act="say-card" data-v="${id}">聽發音</button></div>
    ${traceTools}
    ${facts(c)}
    <p class="soft">${card ? `${LEVELS[srs.level(card)]}・下次複習 ${esc(card.due)}・忘記過 ${card.lapses} 次` : '還沒學到'}</p>
    <details ${flagged ? 'open' : ''}><summary>內容有錯？</summary>
      <div class="sec" style="padding-top:12px">
        <input type="text" id="flag-note" maxlength="200" aria-label="哪裡有錯" placeholder="哪裡有錯（可留空）" value="${esc(state.flags[id] || '')}">
        <div class="row"><button type="button" class="btn" data-act="flag" data-v="${id}">${flagged ? '更新標記' : '標記有誤'}</button>
        ${flagged ? `<button type="button" class="btn" data-act="unflag" data-v="${id}">取消標記</button>` : ''}</div>
      </div></details>
    <button type="button" class="btn wide" data-act="close">關閉</button>
  </div>`;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  pad = mountPad($('.pad', sheet));
  autoSay(id);
}

let closing = null;
function closeSheet() {
  if (!sheet.open || closing) return;
  if (calm.matches) { sheet.close(); return; }
  sheet.style.setProperty('--dim', 0);
  closing = sheet.animate({ transform: [sheet.style.transform || 'translateY(0)', 'translateY(100%)'] }, { duration: 240, easing: 'ease-out', fill: 'forwards' });
  closing.onfinish = () => sheet.close();
}

// 往下滑關閉：內容已經在最上面，或手指按在上緣的橫條時，視窗跟著手指移動
let drag = null;
sheet.addEventListener('touchstart', (e) => {
  if (drag && drag.on) settle(false);
  drag = null;
  const t = e.touches[0];
  if (e.touches.length > 1 || closing || e.target.closest('.tracing canvas, input')) return;
  drag = { x: t.clientX, y: t.clientY, grip: !!e.target.closest('.grip'), on: false, by: 0, trail: [] };
}, { passive: true });

sheet.addEventListener('touchmove', (e) => {
  if (!drag) return;
  const dx = e.touches[0].clientX - drag.x;
  const dy = e.touches[0].clientY - drag.y;
  if (!drag.on) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 4) return; // 手指輕微晃動仍算點擊
    if (dy <= Math.abs(dx) || (!drag.grip && sheet.scrollTop > 0)) { drag = null; return; } // 一般捲動
    drag.on = true;
    release(false);
    sheet.getAnimations().forEach((a) => a.finish());
    sheet.style.transition = 'none';
  }
  if (e.cancelable) e.preventDefault();
  const by = Math.max(0, dy);
  drag.by = by;
  drag.trail.push([e.timeStamp, by]);
  sheet.style.transform = `translateY(${by}px)`;
  sheet.style.setProperty('--dim', Math.max(0.2, 1 - by / sheet.offsetHeight));
}, { passive: false });

function settle(done, at = 0) {
  const { by, trail } = drag;
  const last = trail.filter(([t]) => at - t < 100); // 只看放開前 0.1 秒的速度，停住後才放開不算甩
  const flick = last.length > 1 && (by - last[0][1]) / (at - last[0][0]) > 0.3;
  drag = null;
  sheet.style.transition = '';
  if (done && (by > 110 || (flick && by > 20))) { closeSheet(); return; }
  sheet.style.transform = '';
  sheet.style.removeProperty('--dim');
}
sheet.addEventListener('touchend', (e) => { if (drag && drag.on) settle(true, e.timeStamp); drag = null; });
sheet.addEventListener('touchcancel', () => { if (drag && drag.on) settle(false); drag = null; });

/* ---------- 進度 ---------- */

function renderProgress() {
  const day = today();
  const ids = Object.keys(state.cards);
  const total = Object.values(state.log).reduce((a, d) => ({ q: a.q + d.quiz, r: a.r + d.right }), { q: 0, r: 0 });
  const bar = (script, type) => {
    const list = CARDS.filter((c) => c.script === script && c.type === type);
    const n = [0, 0, 0, 0];
    list.forEach((c) => { n[srs.level(state.cards[c.id])] += 1; });
    const got = list.length - n[0];
    return `<div><p>${script === 'h' ? '平假名' : '片假名'}${TYPES[type]}　<span class="soft">${got}／${list.length}</span></p>
      <div class="stack">${[3, 2, 1].map((k) => `<i class="l${k}" style="width:${(n[k] / list.length) * 100}%"></i>`).join('')}</div></div>`;
  };
  const days = Array.from({ length: 7 }, (_, i) => srs.addDays(day, i - 6));
  const count = (k) => { const d = srs.dayLog(state, k); return d.reviews + d.news + d.quiz; };
  const max = Math.max(1, ...days.map(count));
  const week = days.map((k) => `<div class="${k === day ? 'now' : ''}"><span class="col">${count(k) || ''}<i style="height:${(count(k) / max) * 78}%"></i></span>${k === day ? '今天' : `${+k.slice(5, 7)}/${+k.slice(8)}`}</div>`).join('');
  const weak = ids.filter((id) => state.cards[id].lapses > 0 && state.cards[id].interval < 7)
    .sort((a, b) => state.cards[b].lapses - state.cards[a].lapses).slice(0, 12);
  show(`<div class="wrap page">
    <h1>進度</h1>
    <div class="big3">
      <div><b>${srs.streak(state, day)}</b><span class="soft">連續天數</span></div>
      <div><b>${ids.length}</b><span class="soft">學過的假名</span></div>
      <div><b>${total.q ? `${Math.round((total.r / total.q) * 100)}%` : '—'}</b><span class="soft">測驗答對率</span></div>
    </div>
    ${ids.length ? `<section class="sec"><h2>最近七天的練習量</h2><div class="days">${week}</div></section>` : '<p class="note">完成第一次練習後，這裡會顯示練習量和容易忘記的假名。</p>'}
    ${weak.length ? `<section class="sec"><h2>容易忘記的假名</h2><div class="chips">${weak.map(chip).join('')}</div></section>` : ''}
    <section class="sec"><h2>學習狀況</h2>
      ${['h', 'k'].flatMap((s) => Object.keys(TYPES).map((t) => bar(s, t))).join('')}
      <div class="key">${LEVELS.map((t, i) => `<span class="l${i}">${t}</span>`).join('')}</div>
    </section>
  </div>`);
}

/* ---------- 設定 ---------- */

function renderSettings() {
  const s = state.settings;
  const sel = (key, items) => {
    const list = items.some(([v]) => v === s[key]) ? items : [[s[key], String(s[key])], ...items];
    return `<select id="set-${key}" data-set="${key}">${list.map(([v, t]) => `<option value="${v}" ${v === s[key] ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  };
  const flags = Object.keys(state.flags);
  show(`<div class="wrap page">
    <h1>設定</h1>
    <section class="set">
      <label for="set-newPerDay"><span>每天新的假名</span>${sel('newPerDay', [[3, '3 個'], [5, '5 個'], [8, '8 個'], [10, '10 個']])}</label>
      <label for="set-reviewLimit"><span>每天複習上限<small>漏掉幾天時，不會一次全部堆上來</small></span>${sel('reviewLimit', [[30, '30 張'], [60, '60 張'], [100, '100 張']])}</label>
      <label for="set-rate"><span>例字朗讀速度<small>單音的速度是固定的</small></span>${sel('rate', [[0.6, '慢'], [0.8, '稍慢'], [1, '正常']])}</label>
      <label for="set-autoplay"><span>自動播放發音</span><input type="checkbox" id="set-autoplay" data-set="autoplay" ${s.autoplay ? 'checked' : ''}></label>
      <div><span>單音發音<small>聽不到時，檢查靜音開關和音量</small></span><button type="button" class="btn" data-act="say-card" data-v="あ">試聽</button></div>
      <div><span>例字語音<small>${hasVoice() ? '使用這支手機的日文語音' : '找不到日文語音，例字無法播放'}</small></span><button type="button" class="btn" data-act="say" data-v="こんにちは">試聽</button></div>
    </section>
    <section class="sec"><h2>備份</h2>
      <p class="soft">進度只存在這支手機裡。刪除 APP 或清除網站資料時會一起消失，建議定期匯出。${state.lastBackup ? `上次匯出：${esc(state.lastBackup)}` : '還沒有匯出過。'}</p>
      <div class="row"><button type="button" class="btn" data-act="export">匯出備份</button><button type="button" class="btn" data-act="import">匯入備份</button></div>
      ${store.hasBeforeImport() ? '<button type="button" class="btn" data-act="restore-import">換回匯入前的進度</button>' : ''}
      <input type="file" id="import-file" accept=".json,application/json" hidden>
    </section>
    ${flags.length ? `<section class="sec"><h2>標記有誤的內容</h2><ul>${flags.map((id) => `<li><span lang="ja">${id}</span>　${esc(state.flags[id] || '（沒有說明）')}</li>`).join('')}</ul>
      <button type="button" class="btn" data-act="copy-flags">複製清單</button></section>` : ''}
    <section class="sec"><h2>重新開始</h2>
      <button type="button" class="btn danger" data-act="reset">清除所有進度</button></section>
    <p class="soft">單音發音：<span lang="ja">${VOICE_CREDIT}</span></p>
  </div>`);
}

async function doExport() {
  try {
    if (!await store.exportFile(state, today())) return;
    state.lastBackup = today();
    persist();
    toast('備份已匯出');
    if (!ses) render();
  } catch {
    toast('匯出失敗，請再試一次。');
  }
}

async function doImport(file) {
  let next;
  try {
    next = store.sanitize(JSON.parse(await file.text()));
  } catch (e) {
    toast(e instanceof SyntaxError ? '這個檔案不是備份檔，進度沒有變動。' : `${e.message}，進度沒有變動。`);
    return;
  }
  const n = Object.keys(next.cards).length;
  if (!confirm(`備份裡有 ${n} 個學過的假名，目前有 ${Object.keys(state.cards).length} 個。\n要用備份取代目前的進度嗎？`)) return;
  try {
    store.keepBeforeImport(state);
  } catch {
    toast('空間不足，無法保留目前的進度，所以沒有匯入。');
    return;
  }
  state = next;
  persist();
  render();
  toast(`已匯入 ${n} 個假名的進度`);
}

function reset() {
  if (!confirm('要清除所有學習進度嗎？設定會保留。')) return;
  undoReset = state;
  state = { ...store.emptyState(), settings: state.settings, flags: state.flags };
  persist();
  render();
  toast('進度已清除', { label: '復原', run() { state = undoReset; persist(); render(); } });
}

/* ---------- 事件 ---------- */

// 按下回饋：iPhone 上 :active 不可靠，而且輕點太短看不到，所以自己加上並至少保留一小段時間
let pressed = null;
function release(delay) {
  if (!pressed) return;
  const { el, at } = pressed;
  pressed = null;
  setTimeout(() => el.classList.remove('press'), delay ? Math.max(0, 140 - (performance.now() - at)) : 0);
}
document.addEventListener('pointerdown', (e) => {
  release(false);
  const el = e.isPrimary && e.button === 0 && e.target.closest('button, summary');
  if (!el || el.disabled) return;
  el.classList.add('press');
  pressed = { el, at: performance.now() };
});
document.addEventListener('pointerup', () => release(true));
document.addEventListener('pointercancel', () => release(false)); // 變成捲動畫面，不算按下

function setTracing(btn) {
  const on = pad.toggle();
  btn.textContent = on ? '結束描寫' : '描寫';
  btn.setAttribute('aria-pressed', on);
  btn.parentElement.querySelectorAll('[data-act^="trace-"]').forEach((b) => { b.hidden = !on; });
}

const ACTIONS = {
  tab: (v) => go(v),
  start: () => slide(1, startLesson),
  free: () => slide(1, startFree),
  extra() { logDay({ extra: Math.max(0, srs.dayLog(state, today()).news - state.settings.newPerDay - srs.dayLog(state, today()).extra) + 5, quizDone: false }); persist(); slide(1, startLesson); },
  quit: () => go('today'),
  reveal() { ses.open = true; drawLesson({ keep: true }); autoSay(ses.queue[ses.i]); },
  grade: (v) => nextCard(() => gradeCard(v)),
  learned: () => nextCard(learned),
  answer,
  next: () => nextCard(advance),
  say: (v) => say(v),
  'say-card': (v) => sayCard(v),
  trace: (_, b) => setTracing(b),
  'trace-undo': () => pad.undo(),
  'trace-clear': () => pad.clear(),
  script(v) { chart.script = v; renderChart(); },
  type(v) { chart.type = v; renderChart(); },
  detail: openDetail,
  close: closeSheet,
  flag(id) { state.flags[id] = $('#flag-note').value.trim().slice(0, 200); persist(); closeSheet(); toast('已標記，可以在「設定」看到清單'); },
  unflag(id) { delete state.flags[id]; persist(); closeSheet(); toast('已取消標記'); },
  export: doExport,
  import: () => $('#import-file').click(),
  'restore-import'() {
    try {
      const old = store.takeBeforeImport();
      if (old) { state = old; persist(); toast('已換回匯入前的進度'); }
    } catch { toast('匯入前的進度讀取失敗。'); }
    render();
  },
  async 'copy-flags'() {
    const text = Object.entries(state.flags).map(([id, n]) => `${id}（${BY_ID.get(id).romaji}）：${n || '沒有說明'}`).join('\n');
    try { await navigator.clipboard.writeText(text); toast('清單已複製'); } catch { toast('無法複製，請手動選取文字。'); }
  },
  reset,
};

document.addEventListener('click', (e) => {
  if (e.target === sheet) { closeSheet(); return; } // 點背景關閉
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled && ACTIONS[b.dataset.act]) ACTIONS[b.dataset.act](b.dataset.v, b);
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'import-file') {
    if (el.files[0]) doImport(el.files[0]);
    el.value = '';
  } else if (el.dataset.set) {
    state.settings[el.dataset.set] = el.type === 'checkbox' ? el.checked : Number(el.value);
    persist();
  }
});

sheet.addEventListener('close', () => {
  if (closing) closing.cancel();
  closing = null;
  sheet.removeAttribute('style');
  stop();
  sheet.replaceChildren();
  if (!ses && (tab === 'chart' || tab === 'settings')) render();
});

// 放到隔天再打開時，更新今日內容
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop();
  else if (!ses && !sheet.open && shownDay !== today()) render();
});

/* ---------- 啟動 ---------- */

render();
tabs.hidden = false;
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  let accepted = false;
  const offer = (worker) => toast('有新版本', { label: '更新', stay: true, run() { accepted = true; worker.postMessage('activate'); } });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (accepted) location.reload(); });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
      });
    });
  }).catch(() => { /* 不能離線使用，但其他功能正常 */ });
}
