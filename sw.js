/* Guled Credit Management service worker — network-first with offline fallback. */
const CACHE = 'guled-shell-v1';
const SHELL = [
  '/', '/index.html', '/manifest.json',
  '/src/css/style.css',
  '/src/js/config.js', '/src/js/i18n.js', '/src/js/auth.js', '/src/js/data.js',
  '/src/js/ui.js', '/src/js/ux.js', '/src/js/app.js',
  '/assets/icons/icon-192.png', '/assets/icons/icon-512.png'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, copy)).catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(event.request).then(hit => hit || (event.request.mode === 'navigate' ? caches.match('/index.html') : undefined)))
  );
});
