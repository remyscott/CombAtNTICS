// Service worker. One job: while a deploy restarts the server, the host answers page loads with its own bare
// "502 Bad Gateway". For anyone who has been here before, show our own "update is deploying" page instead.
// Only page navigations are touched and nothing else is cached, so it can never serve stale game files.
const CACHE = 'combantics-updating-1', PAGE = '/updating.html';
const DOWN = new Set([502, 503, 504]);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.add(new Request(PAGE, { cache: 'reload' }))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  // A network failure (offline) is left to the browser: that is not an update.
  e.respondWith(fetch(e.request).then(async (res) => (DOWN.has(res.status) && await caches.match(PAGE)) || res));
});
