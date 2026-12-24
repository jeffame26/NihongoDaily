// 用瀏覽器開 tests/index.html 執行。只測純函式，不會動到學習進度。
import { CARDS, BY_ID, CONFUSABLE, chartRows, toKatakana, spokenText } from '../js/kana.js';
import { CLIPS, CLIPS_URL, CLIPS_RATE } from '../js/clips.js';
import * as srs from '../js/srs.js';
import { sanitize, emptyState } from '../js/store.js';

const results = [];
const test = (name, fn) => {
  try { fn(); results.push([true, name]); } catch (e) { results.push([false, `${name}：${e.message}`]); }
};
const eq = (a, b, m = '') => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} 得到 ${JSON.stringify(a)}，應為 ${JSON.stringify(b)}`);
};
const ok = (v, m) => { if (!v) throw new Error(m); };
const D = '2026-12-24';
const withCards = (ids, patch = {}) => {
  const s = emptyState();
  ids.forEach((id) => { s.cards[id] = { ...srs.newCard(srs.addDays(D, -1)), ...patch }; });
  return s;
};

test('假名數量：每種 46＋25＋33，合計 208，沒有重複', () => {
  for (const s of ['h', 'k']) {
    eq(['seion', 'daku', 'yoon'].map((t) => CARDS.filter((c) => c.script === s && c.type === t).length), [46, 25, 33]);
  }
  eq(BY_ID.size, 208);
});
test('平假名與 Unicode 的五十音順序一致', () => {
  const seion = CARDS.filter((c) => c.script === 'h' && c.type === 'seion').map((c) => c.id).join('');
  eq(seion, 'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん');
  const daku = CARDS.filter((c) => c.script === 'h' && c.type === 'daku').map((c) => c.id).join('');
  eq(daku, 'がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ');
});
test('每個假名都有內建發音，片段不重疊', () => {
  CARDS.forEach((c) => ok(Object.hasOwn(CLIPS, spokenText(c)), `${c.id} 沒有音檔`));
  eq(Object.keys(CLIPS).length, 101);
  let end = 0;
  for (const [k, [start, len]] of Object.entries(CLIPS)) {
    ok(start >= end && len > 0.25 && len < 0.9, `${k} 的位置 ${start}＋${len}`);
    end = start + len;
  }
});
test('羅馬拼音符合子音＋母音規則', () => {
  const special = { し: 'shi', ち: 'chi', つ: 'tsu', ふ: 'fu', を: 'o', ん: 'n', じ: 'ji', ぢ: 'ji', づ: 'zu' };
  const V = 'aiueo';
  const seion = ['', 'k', 's', 't', 'n', 'h', 'm'];
  const h = (t) => CARDS.filter((c) => c.script === 'h' && c.type === t);
  h('seion').slice(0, 35).forEach((c, i) => eq(c.romaji, special[c.id] || seion[Math.floor(i / 5)] + V[i % 5], c.id));
  h('daku').forEach((c, i) => eq(c.romaji, special[c.id] || ['g', 'z', 'd', 'b', 'p'][Math.floor(i / 5)] + V[i % 5], c.id));
  const y = ['ky', 'sh', 'ch', 'ny', 'hy', 'my', 'ry', 'gy', 'j', 'by', 'py'];
  h('yoon').forEach((c, i) => eq(c.romaji, y[Math.floor(i / 3)] + 'auo'[i % 3], c.id));
});
test('片假名與平假名逐一對應且讀音相同', () => {
  CARDS.filter((c) => c.script === 'h').forEach((c) => eq(BY_ID.get(toKatakana(c.id)).romaji, c.romaji, c.id));
});
test('例字含有該假名、書寫系統正確、都有中文', () => {
  for (const c of CARDS) {
    if (!c.word) continue;
    ok(c.word.kana.includes(c.id), `${c.id} 不在 ${c.word.kana}`);
    ok((c.script === 'h' ? /^[\u3041-\u3096]+$/ : /^[\u30a1-\u30faー]+$/).test(c.word.kana), `${c.word.kana} 混用假名`);
    ok(c.word.mean, `${c.id} 沒有中文`);
  }
  const none = CARDS.filter((c) => !c.word && c.type === 'seion').map((c) => c.id);
  eq(none, ['ヲ']);
});
test('清音都有字源，濁音都有組成說明', () => {
  CARDS.forEach((c) => {
    if (c.type === 'seion') ok(c.origin.length === 1, `${c.id} 字源`);
    if (c.type === 'daku') ok(c.base, `${c.id} 組成`);
  });
  eq(BY_ID.get('が').base, 'か 加上濁點「゛」');
  eq(BY_ID.get('ぱ').base, 'は 加上半濁點「゜」');
});
test('五十音表涵蓋所有假名', () => {
  for (const s of ['h', 'k']) for (const t of ['seion', 'daku', 'yoon']) {
    const rows = chartRows(s, t);
    ok(rows.every((r) => r.length === (t === 'yoon' ? 3 : 5)), '欄數');
    eq(rows.flat().filter(Boolean).length, CARDS.filter((c) => c.script === s && c.type === t).length);
  }
  eq(chartRows('h', 'seion')[7], ['や', '', 'ゆ', '', 'よ']);
});
test('易混淆清單的字都存在', () => CONFUSABLE.join('').split('').forEach((c) => ok(BY_ID.has(c), c)));
test('單獨朗讀避開助詞讀音', () => {
  eq([spokenText(BY_ID.get('は')), spokenText(BY_ID.get('を')), spokenText(BY_ID.get('づ'))], ['ハ', 'オ', 'ズ']);
});
test('日期：跨月、跨年、閏年、本地日期', () => {
  eq(srs.addDays('2026-12-31', 1), '2027-01-01');
  eq(srs.addDays('2028-02-28', 1), '2028-02-29');
  eq(srs.diffDays('2026-12-24', '2027-01-03'), 10);
  eq(srs.dateKey(new Date(2026, 11, 24, 0, 5)), '2026-12-24');
  eq(srs.dateKey(new Date(2026, 11, 24, 23, 55)), '2026-12-24');
});
test('間隔：一直記得為 1→3→7→16→37，並有上限', () => {
  let c = srs.newCard(D);
  const seen = [c.interval];
  for (let i = 0; i < 4; i += 1) { c = srs.grade(c, 'good', D); seen.push(c.interval); }
  eq(seen, [1, 3, 7, 16, 37]);
  for (let i = 0; i < 20; i += 1) c = srs.grade(c, 'easy', D);
  eq(c.interval, srs.MAX_INTERVAL);
  ok(c.ease <= 3, 'ease 上限');
});
test('忘了會回到隔天，難度有下限，且不改原物件', () => {
  const c = { ...srs.newCard(D), interval: 37 };
  let g = srs.grade(c, 'again', D);
  eq([g.interval, g.due, g.lapses, c.interval], [1, '2026-12-25', 1, 37]);
  for (let i = 0; i < 20; i += 1) g = srs.grade(g, 'again', D);
  eq(g.ease, 1.3);
});
test('「很簡單」一定比「記得」久', () => {
  for (const interval of [1, 3, 7, 16, 60]) {
    const c = { ...srs.newCard(D), interval };
    ok(srs.grade(c, 'easy', D).interval > srs.grade(c, 'good', D).interval, `間隔 ${interval}`);
  }
});
test('第一天：5 個新假名、沒有複習、有測驗', () => {
  const p = srs.planToday(emptyState(), D);
  eq([p.news, p.reviews, p.quiz], [['あ', 'い', 'う', 'え', 'お'], [], true]);
});
test('今天的配額用完後不再出新內容', () => {
  const s = withCards(['あ', 'い', 'う', 'え', 'お'], { due: srs.addDays(D, 1), added: D });
  s.log[D] = { ...srs.emptyDay(), news: 5, quizDone: true };
  const p = srs.planToday(s, D);
  eq([p.news.length, p.reviews.length, p.quiz, p.nextNew], [0, 0, false, 'か']);
});
test('漏掉多天：複習有上限，超過時不加新內容', () => {
  const s = withCards(CARDS.slice(0, 100).map((c) => c.id), { due: '2026-12-01' });
  const p = srs.planToday(s, D);
  eq([p.reviews.length, p.backlog, p.news.length], [60, 40, 0]);
  s.log[D] = { ...srs.emptyDay(), reviews: 60 };
  eq(srs.planToday(s, D).reviews.length, 0);
});
test('連續天數：今天還沒練不會中斷，漏一天會重算', () => {
  const s = emptyState();
  const day = { ...srs.emptyDay(), reviews: 1 };
  s.log['2026-12-23'] = day; s.log['2026-12-22'] = day; s.log['2026-12-20'] = day;
  eq(srs.streak(s, D), 2);
  s.log[D] = day;
  eq(srs.streak(s, D), 3);
  eq(srs.streak(s, '2026-12-26'), 0);
});
test('干擾選項：每個假名都有 3 個，讀音不重複，同類型', () => {
  for (const c of CARDS) {
    const d = srs.distractors(c.id);
    eq(d.length, 3, c.id);
    eq(new Set([c.romaji, ...d.map((x) => BY_ID.get(x).romaji)]).size, 4, c.id);
    ok(d.every((x) => BY_ID.get(x).script === c.script && BY_ID.get(x).type === c.type), c.id);
  }
});
test('測驗：新學的每個至少一題，不連續重複，沒有語音時不出聽力', () => {
  for (let n = 0; n < 300; n += 1) {
    const s = withCards(['か', 'き', 'く', 'け', 'こ', 'さ']);
    ['あ', 'い', 'う', 'え', 'お'].forEach((id) => { s.cards[id] = srs.newCard(D); });
    const q = srs.buildQuiz(s, D, { audio: n % 2 === 0 });
    eq(q.length, 10);
    ['あ', 'い', 'う', 'え', 'お'].forEach((id) => ok(q.some((x) => x.id === id), `缺 ${id}`));
    q.forEach((x, i) => {
      ok(x.options.length === 4 && x.options.includes(x.id), '選項');
      if (i) ok(x.id !== q[i - 1].id, `連續 ${x.id}`);
      if (n % 2) ok(x.type !== 'listen', '不該有聽力題');
    });
  }
  eq(srs.buildQuiz(emptyState(), D), []);
  ok(srs.buildQuiz(withCards(['あ']), D).length === srs.QUIZ_MIN, '只有一張卡也要能出題');
});
test('備份：匯出再匯入完全相同', () => {
  const s = withCards(['あ', 'キャ']);
  s.log[D] = { ...srs.emptyDay(), reviews: 3, quizDone: true };
  s.flags['あ'] = '測試';
  eq(sanitize(JSON.parse(JSON.stringify(s))), s);
});
test('備份：拒絕不相關的檔案，丟掉不正確的欄位', () => {
  for (const bad of [null, [], {}, { app: 'x', version: 1, cards: {} }, { app: 'NihongoDaily', version: 2, cards: {} }]) {
    let threw = false;
    try { sanitize(bad); } catch { threw = true; }
    ok(threw, JSON.stringify(bad));
  }
  const s = sanitize({
    app: 'NihongoDaily', version: 1, settings: { newPerDay: 9999, rate: 'x' },
    cards: { '<img>': srs.newCard(D), あ: { ...srs.newCard(D), interval: -5, ease: 99 }, い: { due: '<b>', added: D } },
    log: { x: {}, [D]: { reviews: '5' } }, flags: { あ: 5 },
  });
  eq(Object.keys(s.cards), ['あ']);
  eq([s.cards['あ'].interval, s.cards['あ'].ease, s.settings.newPerDay, s.settings.rate, s.log[D].reviews, s.flags], [1, 3, 20, 0.8, 0, {}]);
});

const res = await fetch('../sw.js').then((r) => r.text());
const files = [...res.match(/const FILES = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const missing = [];
for (const f of files) if (!(await fetch(`../${f}`, { cache: 'no-store' })).ok) missing.push(f);
test('離線清單的檔案都存在', () => eq(missing, []));

const failed = results.filter(([k]) => !k).length;
document.getElementById('sum').textContent = failed ? `${failed} 項失敗，共 ${results.length} 項` : `全部通過，共 ${results.length} 項`;
document.getElementById('out').append(...results.map(([k, t]) => {
  const li = document.createElement('li');
  li.textContent = `${k ? '通過' : '失敗'}　${t}`;
  if (!k) li.style.color = 'red';
  return li;
}));
