// Filled in by the build: a hash of the built files, and their addresses.
const VERSION = "__VERSION__";
const FILES = __FILES__;
const SHELL = `tiebreaker-shell-${VERSION}`;

const wanted = (path) =>
  new Request(path, { cache: "reload", headers: path === "/" ? { Accept: "text/html" } : {} });

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(FILES.map(wanted))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("tiebreaker-shell-") && name !== SHELL) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "update") self.skipWaiting();
});

async function shell(path, request) {
  const cache = await caches.open(SHELL);
  return (await cache.match(path, { ignoreVary: true })) ?? fetch(request);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (FILES.includes(url.pathname)) event.respondWith(shell(url.pathname, request));
  else if (request.mode === "navigate") event.respondWith(shell("/", request));
});
