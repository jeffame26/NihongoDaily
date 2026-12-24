// 離線快取。每次釋出新內容都要改 VERSION，手機才會收到更新。
const VERSION = '2026-12-24.3';
const CACHE = `nihongodaily-${VERSION}`;
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'js/app.js',
  'js/kana.js',
  'js/srs.js',
  'js/store.js',
  'js/speech.js',
  'js/clips.js',
  'js/trace.js',
  'audio/kana.wav',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith('nihongodaily-') && k !== CACHE).map((k) => caches.delete(k)),
  )));
});

// 使用者按「更新」後才換新版，避免練習到一半被重新整理
self.addEventListener('message', (e) => {
  if (e.data === 'activate') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
