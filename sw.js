/* أوتاكو — service worker */
const VERSION = 'otaku-v11';
const SHELL = ['./', './index.html', './style.css', './app.js', './manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => caches.open(VERSION))
      .then((c) => c.keys().then((reqs) => Promise.all(
        reqs.filter((r) => r.url.indexOf('?') !== -1).map((r) => c.delete(r))
      )))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isShell = req.mode === 'navigate' || /\.(html|js|css|webmanifest)$/.test(url.pathname) || url.pathname.endsWith('/');
  const cacheable = !url.search; // الروابط اللي فيها ?v= أو ?t= بتعمل نسخ مكررة في الكاش

  if (isShell) {
    // network-first: الكود الجديد بيوصل على طول، والكاش بديل لما النت يقطع
    e.respondWith(
      fetch(req).then((res) => {
        if (cacheable) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {}); }
        return res;
      }).catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  // باقي الملفات: من الكاش الأول وبعدين الشبكة
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (cacheable) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {}); }
      return res;
    }).catch(() => hit))
  );
});
