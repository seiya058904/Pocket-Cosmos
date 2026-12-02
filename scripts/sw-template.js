/* Pocket Cosmos service worker (adapted from Tiny Planet) — generated at build time (see vite.config.ts). */
const VERSION = '__VERSION__';
const SCOPE = new URL(self.registration.scope);
const PREFIX = `pocketcosmos-${encodeURIComponent(SCOPE.pathname)}-`;
const CACHE = `${PREFIX}${VERSION}`;
const PRECACHE = __PRECACHE__;

self.addEventListener('install', (event) => {
  // Bypass the HTTP cache so the precache can't mix files from two deployments.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map((url) => new Request(new URL(url, SCOPE), { cache: 'reload' })))));
  // Wait for all previous-version pages to close before activating and reclaiming their files.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const cacheable = (response) => response && response.ok && response.type === 'basic';

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;

  // Keep the app shell paired with the active worker's pre-cached chunks. Browser update checks
  // still fetch the worker itself, so a waiting build becomes available after the old pages close.
  const appNavigation = request.mode === 'navigate' && (url.pathname === SCOPE.pathname || url.pathname === `${SCOPE.pathname}index.html`);
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      // Static same-origin files are invariant across navigation, preload and module requests.
      // Development preview can still attach Vary: Origin to those responses.
      const cached = await cache.match(appNavigation ? SCOPE : request, { ignoreSearch: true, ignoreVary: true });
      if (cached) return cached;
      const response = await fetch(request);
      if (!appNavigation && cacheable(response)) await cache.put(request, response.clone());
      return response;
    }),
  );
});
