// Ilovani shu kompyuterda ochish uchun kichik server. Faqat shu kompyuterdan ko'rinadi.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
createServer(async (q, r) => {
  try {
    const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
    const f = normalize(join(root, p.endsWith('/') ? p + 'index.html' : p));
    if (!f.startsWith(root)) throw 0;
    const body = await readFile(f);
    r.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
  } catch { r.writeHead(404).end('404'); }
}).listen(4173, '127.0.0.1', () => console.log('Kitobxon: http://localhost:4173'));
