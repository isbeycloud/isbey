/* İŞBEY CLOUD — PWA service worker (2026-12-31)
 * Kural: /api istekleri ASLA cache'lenmez (canlı mali veri); yalnız
 * uygulama kabuğu (navigasyon + statik görseller) ağ-öncelikli çalışır.
 * Çevrimdışı gezinmede index.html kabuğu servis edilir.
 */
const CACHE = 'isbey-v1';
const SHELL = ['/', '/index.html', '/favicon.svg', '/brand/pwa-180.png'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => undefined),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // API verisi hiçbir zaman cache'e girmez.
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put('/index.html', copy)).catch(() => undefined);
          return response;
        })
        .catch(() => caches.match('/index.html')),
    );
    return;
  }

  // Statik görseller/fonts: cache-öncelikli, arka planda tazele
  if (/\.(?:png|jpe?g|svg|webp|ico|woff2?)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then(cached => {
        const network = fetch(request).then(response => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        }).catch(() => cached);
        return cached || network;
      }),
    );
  }
});
