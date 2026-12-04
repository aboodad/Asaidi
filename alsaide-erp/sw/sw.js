/* Service worker: keeps the app shell (HTML, JS, CSS, fonts) on the device so the system opens offline.
   Data never goes through here: reads are cached by the app in IndexedDB, writes wait in the outbox. */
const BUILD = '__BUILD_ID__';
const SHELL = `alsaide-shell-${BUILD}`;
const CORE = ['/', '/index.html', '/logo.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    let assets = [];
    try {
      const res = await fetch('/asset-manifest.json', { cache: 'no-store' });
      if (res.ok) assets = await res.json();
    } catch { /* offline install: runtime caching fills in */ }
    for (const url of [...CORE, ...assets]) {
      try { await cache.add(new Request(url, { cache: 'reload' })); } catch { /* skip one bad asset */ }
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('alsaide-shell-') && key !== SHELL) await caches.delete(key);
    await self.clients.claim();
  })());
});

const withTimeout = (promise, ms) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Supabase and other APIs are never cached here

  if (req.mode === 'navigate') {
    // Network first (fresh deploys), cached shell when offline or slow.
    event.respondWith((async () => {
      try {
        const res = await withTimeout(fetch(req), 4000);
        if (res.ok) { const cache = await caches.open(SHELL); await cache.put('/index.html', res.clone()); }
        return res;
      } catch {
        return (await caches.match('/index.html')) || (await caches.match('/')) || Response.error();
      }
    })());
    return;
  }

  // Hashed build assets never change: cache first.
  event.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && (url.pathname.startsWith('/assets/') || CORE.includes(url.pathname))) {
      const cache = await caches.open(SHELL);
      await cache.put(req, res.clone());
    }
    return res;
  })());
});
