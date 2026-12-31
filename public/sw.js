/* İŞBEY CLOUD — PWA service worker (2026-12-31)
 * Kural: /api istekleri ASLA cache'lenmez (canlı mali veri); yalnız
 * uygulama kabuğu (navigasyon + statik görseller) ağ-öncelikli çalışır.
 * Çevrimdışı gezinmede index.html kabuğu servis edilir.
 */
const CACHE = 'isbey-shell-v2';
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
      .then(keys => Promise.all(keys.filter(key => key === 'isbey-v1' ||
        (key.startsWith('isbey-shell-') && key !== CACHE)).map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // API verisi hiçbir zaman cache'e girmez.
  if (url.origin !== self.location.origin || url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          // Özel sayfalar, yönlendirmeler ve hata yanıtları ortak kabuğun yerine geçmemeli.
          if (response.ok && !response.redirected && !url.search && ['/', '/index.html'].includes(url.pathname)
            && response.headers.get('Content-Type')?.includes('text/html')
            && !/private|no-store/i.test(response.headers.get('Cache-Control') || '')) {
            const copy = response.clone();
            caches.open(CACHE).then(cache => cache.put('/index.html', copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(() => caches.open(CACHE).then(cache => cache.match('/index.html'))),
    );
    return;
  }

  // Yalnız uygulamanın genel varlıklarını sakla.
  if (url.search || !(url.pathname === '/favicon.svg' || /^\/(assets|brand)\//.test(url.pathname))) return;
  if (/\.(?:png|jpe?g|svg|webp|ico|woff2?)$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(CACHE).then(cache => cache.match(request)).then(cached => {
        const network = fetch(request).then(response => {
          if (response.status === 200 && !response.redirected && !/private|no-store/i.test(response.headers.get('Cache-Control') || '')) {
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
