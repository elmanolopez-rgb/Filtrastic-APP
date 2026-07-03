// Service worker — cachea el "app shell" para que la app abra sin Internet.
// Los datos (órdenes, checklist, fotos, etc.) los maneja IndexedDB desde app.js;
// este service worker solo garantiza que la interfaz misma cargue offline.

const CACHE_NAME = 'filtrastic-shell-v1';
const APP_SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/sync-engine.js',
  '/manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((claves) =>
      Promise.all(claves.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Las llamadas a /api/ nunca se sirven desde caché: deben ir a la red o
  // fallar explícitamente para que app.js decida encolar en IndexedDB.
  if (request.url.includes('/api/')) return;

  event.respondWith(
    caches.match(request).then((cacheada) => {
      if (cacheada) return cacheada;
      return fetch(request)
        .then((respuesta) => {
          const clon = respuesta.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clon));
          return respuesta;
        })
        .catch(() => caches.match('/index.html'));
    })
  );
});
