// Service worker — cachea el "app shell" para que la app abra sin Internet.
// Los datos (órdenes, checklist, fotos, etc.) los maneja IndexedDB desde app.js;
// este service worker solo garantiza que la interfaz misma cargue offline.

const CACHE_NAME = 'app-shell-v2';
const APP_SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/sync-engine.js',
  '/branding.js',
  '/push-client.js',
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

// ---------------------------------------------------------------------
// Notificaciones push: llegan aquí aunque la app esté cerrada (mientras
// el navegador siga con la sesión/permiso concedidos). Esto es lo que
// permite avisar de una orden nueva, o de un cierre/pendiente, en el
// momento, sin que el técnico o el supervisor tengan la app abierta.
// ---------------------------------------------------------------------
self.addEventListener('push', (event) => {
  let datos = {};
  try { datos = event.data ? event.data.json() : {}; } catch { datos = {}; }
  const titulo = datos.titulo || 'Nueva notificación';
  const opciones = {
    body: datos.cuerpo || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { url: datos.url || '/' }
  };
  event.waitUntil(self.registration.showNotification(titulo, opciones));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((lista) => {
      const abierta = lista.find((c) => c.url.includes(url));
      if (abierta) return abierta.focus();
      return self.clients.openWindow(url);
    })
  );
});
