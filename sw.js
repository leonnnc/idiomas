/* Service worker: permite abrir la app sin conexión.
   Los modelos de traducción los cachea Transformers.js aparte ("transformers-cache"). */

const SHELL_CACHE = 'idiomas-shell-v2';
const CDN_CACHE = 'idiomas-cdn-v1';
const KEEP = [SHELL_CACHE, CDN_CACHE, 'transformers-cache'];

const SHELL = [
  './',
  './index.html',
  './styles.css?v=4',
  './app.js?v=4',
  './icon.svg',
  './manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => Promise.allSettled(SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => KEEP.indexOf(key) === -1).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  /* Navegación: red primero, copia local como respaldo. */
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          return response;
        })
        .catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./')))
    );
    return;
  }

  /* Archivos propios: caché primero. */
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((response) => {
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return response;
      }))
    );
    return;
  }

  /* Librería de Transformers.js: se guarda para el modo sin conexión. */
  if (url.hostname === 'cdn.jsdelivr.net') {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((response) => {
        const copy = response.clone();
        caches.open(CDN_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
        return response;
      }))
    );
  }
});
