// Bridge Spotter offline helper.
// Keeps a full copy of the game on the device, plays from it, and quietly looks for a newer version.
// You never need to edit this file when the game changes: it compares the files on the site itself.
const LIVE = 'bridge-live', NEXT = 'bridge-next', FONTS = 'bridge-fonts', DONE = './__complete';
const FILES = ['./', 'cab3d.js', 'world3d.js', 'cars3d.js', 'manifest.json', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Overpass:wght@500;700;900&display=swap';

async function get(file) {
  const r = await fetch(file, { cache: 'no-cache' }); // asks the site whether its copy is newer
  if (!r.ok) throw new Error(file + ' ' + r.status);
  return r;
}

async function saveFonts() {
  const c = await caches.open(FONTS), css = await fetch(FONT_CSS);
  if (!css.ok) return;
  await c.put(FONT_CSS, css.clone());
  const urls = [...(await css.text()).matchAll(/url\((https:[^)]+)\)/g)].map(m => m[1]);
  await Promise.all(urls.map(async u => { const r = await fetch(u); if (r.ok) await c.put(u, r); }));
}

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const c = await caches.open(LIVE);
    await Promise.all(FILES.map(async f => { if (!await c.match(f)) await c.put(f, await get(f)); }));
    await saveFonts().catch(() => {}); // the game still works in a plain font without these
  })());
});

self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

async function same(a, b) {
  if (!a) return false;
  const x = a.headers.get('etag'), y = b.headers.get('etag');
  if (x && x === y) return true;
  const [p, q] = await Promise.all([a.clone().arrayBuffer(), b.clone().arrayBuffer()]);
  if (p.byteLength !== q.byteLength) return false;
  const m = new Uint8Array(p), n = new Uint8Array(q);
  for (let i = 0; i < m.length; i++) if (m[i] !== n[i]) return false;
  return true;
}

// Download a complete new set beside the one being played, so a dropped signal never leaves half an update
let checking = null;
const check = () => checking ??= (async () => {
  const live = await caches.open(LIVE);
  const fresh = await Promise.all(FILES.map(async f => [f, await get(f)]));
  let changed = false;
  for (const [f, r] of fresh) if (!await same(await live.match(f), r)) changed = true;
  await caches.delete(NEXT);
  if (!changed) return false;
  const next = await caches.open(NEXT);
  await Promise.all(fresh.map(([f, r]) => next.put(f, r)));
  await next.put(DONE, new Response('ok'));
  return true;
})().finally(() => { checking = null; });

async function swap() {
  if (!await caches.has(NEXT)) return;
  const next = await caches.open(NEXT);
  if (!await next.match(DONE)) return;
  const live = await caches.open(LIVE);
  for (const f of FILES) { const r = await next.match(f); if (r) await live.put(f, r); }
  await caches.delete(NEXT);
}

self.addEventListener('message', e => {
  const reply = m => e.source && e.source.postMessage(m);
  if (e.data === 'check') e.waitUntil(check().then(n => { if (n) reply('update'); }).catch(() => {}));
  if (e.data === 'swap') e.waitUntil(swap().then(() => reply('swapped')));
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(FONTS).then(c => c.match(r.url)).then(m => m || fetch(r)));
    return;
  }
  const base = new URL('./', self.location.href);
  if (u.origin !== base.origin || !u.pathname.startsWith(base.pathname)) return;
  let f = u.pathname.slice(base.pathname.length) || './';
  if (f === 'index.html') f = './';
  if (!FILES.includes(f)) return;
  e.respondWith((async () => {
    if (f === './') await swap().catch(() => {}); // a finished update goes in the next time the game opens
    const c = await caches.open(LIVE);
    return await c.match(f) || fetch(r);
  })());
});
