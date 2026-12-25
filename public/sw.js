const CACHE_NAME = 'sylph-pwa-v2';
const APP_SHELL = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('push', (event) => {
  const { title, body, tag, sessionId } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, {
    body, tag, icon: '/favicon.svg', data: { sessionId },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const sessionId = event.notification.data?.sessionId;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      const client = clients[0];
      if (client) {
        await client.focus();
        client.postMessage({ type: 'open_session', sessionId });
        return;
      }
      const target = sessionId ? `/?session=${encodeURIComponent(sessionId)}` : '/';
      await self.clients.openWindow(target);
    })
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET') return;

  // API and embedded dashboard calls should stay network-first and should not
  // be cached by the PWA. In particular, a /browser/ navigation must never
  // replace the cached Sylph app shell at '/'.
  if (
    url.origin === self.location.origin
    && (url.pathname.startsWith('/api') || url.pathname.startsWith('/browser'))
  ) {
    event.respondWith(fetch(request));
    return;
  }

  // Navigation fallback keeps the SPA loadable offline after first install.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('/', copy));
          return response;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  // Static assets: cache-first, then populate cache from network.
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;

      return fetch(request).then((response) => {
        if (response && response.ok && url.origin === self.location.origin) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
