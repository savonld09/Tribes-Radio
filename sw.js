// Service worker: makes the app installable and open instantly.
// It only caches the app's own files. Streams, now-playing and
// sign-in always go to the network.
// Bump CACHE and the ?v= on app.css / config.js / app.js in index.html together.
const CACHE = 'tribes-radio-v11';
const V = '?v=11';
const SHELL = ['./', 'index.html', 'app.css' + V, 'app.js' + V, 'config.js' + V, 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // network only
  // Network first so updates show up right away; fall back to cache when offline.
  // Page loads also re-check with the server ("no-cache"): Cloudflare tells browsers to keep index.html for
  // 4 hours, which left people on the old version after an update. The ?v= files are safe to reuse.
  const fresh = e.request.mode === 'navigate' ? { cache: 'no-cache' } : undefined;
  e.respondWith(
    fetch(e.request, fresh)
      .then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return res; })
      .catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
