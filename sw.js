// 오프라인용 캐시. 앱 파일을 고치면 VERSION을 올린다 → 다음 실행 때 새 파일로 교체
const VERSION = 'v31';
const FONTS = 'fonts'; // 테마 글꼴(구글) — 앱을 업데이트해도 지우지 않는다
const SHELL = [
  './', 'index.html', 'style.css', 'themes.css', 'app.js', 'manifest.webmanifest',
  'lib/plan.js', 'lib/progress.js', 'lib/store.js', 'lib/move.js',
  'data/books.json', 'data/church.json', 'data/sermons.json', 'data/qt.json', 'data/reading.json', 'data/updates.json', 'plans/goodway-2026h2.json',
  'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' = 브라우저 HTTP 캐시를 건너뛰고 새 파일로 채운다
  const fresh = SHELL.map((u) => new Request(u, { cache: 'reload' }));
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(fresh)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== FONTS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// 캐시 먼저 → 없으면 네트워크 (기록은 IndexedDB에 있으므로 여기서 다루지 않는다)
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // 테마 글꼴: 한 번 받으면 저장해 두고 인터넷 없이도 쓴다
  if (/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(e.request.url)) {
    e.respondWith(caches.open(FONTS).then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok) c.put(e.request, res.clone()); // 내용을 못 보는(불투명) 응답은 저장하지 않는다 (폰 저장 공간을 크게 잡아먹음)
      return res;
    }))));
    return;
  }
  // 설교 목록·QT 본문은 GitHub이 자주 바꾼다 → 네트워크 먼저, 안 되면 마지막으로 받은 것
  if (/\/data\/(sermons|qt|reading|updates)\.json$/.test(new URL(e.request.url).pathname)) {
    // 신호가 약하면 2.5초만 기다리고 마지막으로 받은 목록을 쓴다 (받던 건 계속 받아서 다음번에 반영)
    const net = fetch(e.request, { cache: 'no-cache' })
      .then((res) => { if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(VERSION).then((c) => c.put(e.request, copy))); } return res; });
    const cached = (ms) => new Promise((ok) => setTimeout(ok, ms))
      .then(() => caches.match(e.request, { ignoreSearch: true }))
      .then((hit) => hit || Promise.reject(new Error('no cache')));
    // 빠른 쪽: 새 목록 / (2.5초 넘게 느리면) 저장해 둔 목록 / (인터넷 없으면) 저장해 둔 목록 바로
    e.respondWith(Promise.any([net, cached(2500), net.catch(() => cached(0))]).catch(() => net));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
