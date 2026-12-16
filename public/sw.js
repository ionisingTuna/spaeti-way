/* global self, caches, revision, files */
/* Offline shell for Vite's static output. The build prepends the asset list and revision. */
const scope = new URL(self.registration.scope);
const shell = new URL("index.html", scope).href;
const prefix = `spaeti-way-shell:${scope.pathname}:`;
const cacheName = prefix + revision;
const assets = new Set(files.map((file) => new URL(file, scope).href));

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(cacheName).then((cache) => cache.addAll(
      [...assets].map((url) => new Request(url, { cache: "reload" })),
    )),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(prefix) && name !== cacheName)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") void self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin) return;
  const isShell = request.mode === "navigate" &&
    (url.pathname === scope.pathname || url.pathname === new URL(shell).pathname);
  if (!isShell && !assets.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(isShell ? shell : request)) || fetch(request);
  })());
});

