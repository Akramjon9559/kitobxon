// Ilova internetsiz ham ochiladi: avval tarmoq, bo'lmasa keshdagi nusxa
const CACHE = 'kitobxon-1';
const FILES = ['./', 'style.css', 'app.js', 'db.js', 'books.js', 'translate.js', 'tts.js', 'player.js', 'matn.js', 'gapiring.js', 'vendor/gapiring/text.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png',
  'vendor/jszip.min.js', 'vendor/lame.js', 'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'fonts/literata-latin-wght-normal.woff2', 'fonts/literata-latin-ext-wght-normal.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
// Offline AI ikki oqimda tezroq ishlaydi, buning uchun shu sarlavhalar kerak. GitHub Pages ularni o'zi bermaydi
function isolated(r) {
  if (!r?.status || r.type === 'opaqueredirect') return r;
  const h = new Headers(r.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return isolated(r);
  }).catch(async () => isolated(await caches.match(e.request, { ignoreSearch: true })) || Response.error()));
});
