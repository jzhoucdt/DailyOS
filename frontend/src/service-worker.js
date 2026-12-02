// The Vite build supplies revision and buildFiles from its emitted assets.
const scope = self.registration.scope;
const cachePrefix = `dailyos-shell:${scope}:`;
const cacheName = `${cachePrefix}${revision}`;
const shellUrl = new URL('index.html', scope).href;
const assets = new Set(buildFiles.map((file) => new URL(file, scope).href));

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) => cache.addAll([...assets].map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(cachePrefix) && key !== cacheName)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('notificationclick', (event) => {
  if (!event.notification.tag.startsWith('dailyos-task-')) return;
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find((client) => client.url.startsWith(scope));
    if (existing) await existing.focus();
    else await self.clients.openWindow(scope);
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const root = new URL(scope);
  const route = url.pathname.slice(root.pathname.length);
  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname) ||
      /^(?:api|files|ws)(?:\/|$)/.test(route) ||
      /^\/(?:api|files|ws)(?:\/|$)/.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' }))
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(cacheName).then((cache) => cache.put(shellUrl, copy));
          }
          return response;
        })
        .catch(() => caches.open(cacheName).then((cache) => cache.match(shellUrl))),
    );
  } else if (assets.has(url.href)) {
    event.respondWith(caches.open(cacheName).then(async (cache) =>
      (await cache.match(request)) ?? fetch(request)));
  }
});
