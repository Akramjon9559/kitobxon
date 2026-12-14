// GitHub Pages COOP/COEP sarlavhalarini bermaydi, ko'p oqimli WebAssembly esa ularni talab qiladi.
// Faqat /sinov/ papkasiga ta'sir qiladi va faqat "2 oqim" tanlanganda o'rnatiladi. Hech narsa keshlanmaydi.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (!r.status) return r;
    const h = new Headers(r.headers);
    h.set('Cross-Origin-Opener-Policy', 'same-origin');
    h.set('Cross-Origin-Embedder-Policy', 'require-corp');
    h.set('Cross-Origin-Resource-Policy', 'same-origin');
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
  }));
});
