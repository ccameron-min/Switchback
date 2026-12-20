// Map data lives in IndexedDB; this only keeps the app itself available offline.
// FILES maps each built file to a hash of its contents, so an update only downloads what changed and a broken download carries on where it stopped.
const CACHE = 'app-__VERSION__', FILES = __FILES__, BASE = new URL('./', location.href).href;
const keyOf = (path) => BASE + path + '?v=' + FILES[path];
async function fetchFile(path, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(BASE + path, { cache: 'reload' }); if (!r.ok) throw new Error(`${path}: ${r.status}`);
      // hosts may redirect index.html to /, and browsers refuse a redirected response for a page load
      return r.redirected ? new Response(await r.blob(), { headers: { 'Content-Type': r.headers.get('Content-Type') ?? '' } }) : r;
    } catch (e) { if (i >= tries) throw e; }
  }
}
self.addEventListener('install', (e) => e.waitUntil((async () => {
  const c = await caches.open(CACHE), queue = Object.keys(FILES);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let path; (path = queue.shift()) !== undefined;) { const k = keyOf(path); if (!(await c.match(k, { ignoreVary: true }))) await c.put(k, (await caches.match(k, { ignoreVary: true })) ?? (await fetchFile(path))); }
  }));
})()));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('app-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', (e) => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !u.href.startsWith(BASE)) return;
  const path = e.request.mode === 'navigate' ? 'index.html' : (u.origin + u.pathname).slice(BASE.length);
  if (!Object.hasOwn(FILES, path)) return;
  // servers often send Vary: Origin, and module scripts carry an Origin header the saved requests didn't
  e.respondWith((async () => (await (await caches.open(CACHE)).match(keyOf(path), { ignoreVary: true })) ?? fetch(e.request))());
});
