// Har xil fayllarni bitta ko'rinishga keltiradi:
// { title, author, cover, chapters: [{ title, blocks: [{ t:'p'|'h'|'li'|'img', x, p }] }], images: Map, pages }
// p va pages faqat PDF'da: xatboshi turgan bet va betlar soni
/* global JSZip */

const clean = s => s.replace(/­/g, '').replace(/\s+/g, ' ').trim();

export async function parseFile(file) {
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const sig = String.fromCharCode(...head);
  if (sig.startsWith('%PDF')) return parsePdf(file);
  if (sig.startsWith('PK')) return parseEpub(file);
  if (/\.(txt|md)$/i.test(file.name)) return parseTxt(file);
  throw new Error('Bu turdagi fayl ochilmaydi. EPUB, PDF yoki TXT tanlang.');
}

const nameOf = file => file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');

/* ---------- EPUB ---------- */

const BLOCK = new Set('address article aside blockquote body center dd details div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table tbody td tfoot th thead tr ul'.split(' '));
const SKIP = new Set('script style head noscript template math audio video'.split(' '));

function resolvePath(base, href) {
  const out = base.split('/').slice(0, -1);
  let path = href.split('#')[0];
  try { path = decodeURIComponent(path); } catch { /* fayl nomida % belgisi bor */ }
  for (const p of path.split('/')) {
    if (p === '..') out.pop();
    else if (p && p !== '.') out.push(p);
  }
  return out.join('/');
}

const tags = (root, name) => [...root.getElementsByTagNameNS('*', name)];

function xml(text) {
  return new DOMParser().parseFromString(text, 'application/xml');
}

function page(text) {
  const d = new DOMParser().parseFromString(text, 'application/xhtml+xml');
  return d.querySelector('parsererror') ? new DOMParser().parseFromString(text, 'text/html') : d;
}

function htmlBlocks(body, path) {
  const blocks = [];
  let buf = '', kind = 'p';
  const flush = () => {
    const x = clean(buf);
    if (x) blocks.push({ t: kind, x });
    buf = '';
  };
  const walk = node => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3 || n.nodeType === 4) { buf += n.nodeValue; continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName.toLowerCase();
      if (SKIP.has(tag)) continue;
      if (tag === 'br') { buf += ' '; continue; }
      if (tag === 'img' || tag === 'image') {
        const src = n.getAttribute('src') || n.getAttribute('href') || n.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
        if (src && !/^(data|https?):/.test(src)) { flush(); blocks.push({ t: 'img', x: resolvePath(path, src) }); }
        continue;
      }
      if (BLOCK.has(tag)) {
        flush();
        const old = kind;
        if (/^h[1-6]$/.test(tag)) kind = 'h';
        else if (tag === 'li') kind = 'li';
        walk(n);
        flush();
        kind = old;
      } else walk(n);
    }
  };
  if (body) walk(body);
  flush();
  return blocks;
}

async function parseEpub(file) {
  const zip = await JSZip.loadAsync(file);
  const read = async p => {
    const f = zip.file(p);
    return f ? f.async('string') : null;
  };
  const container = await read('META-INF/container.xml');
  if (!container) throw new Error('Bu EPUB fayl emas. EPUB, PDF yoki TXT tanlang.');
  if (zip.file('META-INF/encryption.xml') && /content(\.opf|key)|adept|fairplay/i.test(await read('META-INF/encryption.xml')))
    throw new Error('Bu kitob DRM bilan himoyalangan, uni ochib bo‘lmaydi.');

  const opfPath = tags(xml(container), 'rootfile')[0]?.getAttribute('full-path');
  const opfText = opfPath && await read(opfPath);
  if (!opfText) throw new Error('EPUB buzilgan: ichida kitob tavsifi topilmadi.');
  const opf = xml(opfText);

  const items = new Map();
  for (const i of tags(opf, 'item')) items.set(i.getAttribute('id'), {
    path: resolvePath(opfPath, i.getAttribute('href') || ''),
    type: i.getAttribute('media-type') || '',
    props: i.getAttribute('properties') || '',
  });
  const list = [...items.values()];

  // Mundarija nomlari
  const names = new Map();
  const nav = list.find(i => i.props.split(' ').includes('nav'));
  const ncx = list.find(i => i.type === 'application/x-dtbncx+xml');
  const addName = (base, href, label) => {
    if (!href || !clean(label)) return;
    const p = resolvePath(base, href);
    if (!names.has(p)) names.set(p, clean(label));
  };
  if (nav) {
    const d = page(await read(nav.path) || '');
    const toc = tags(d, 'nav').find(n => /toc/.test(n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '')) || d;
    for (const a of tags(toc, 'a')) addName(nav.path, a.getAttribute('href'), a.textContent);
  }
  if (!names.size && ncx) {
    for (const p of tags(xml(await read(ncx.path) || ''), 'navPoint'))
      addName(ncx.path, tags(p, 'content')[0]?.getAttribute('src'), tags(p, 'text')[0]?.textContent || '');
  }

  const chapters = [], wanted = new Set();
  for (const ref of tags(opf, 'itemref')) {
    const it = items.get(ref.getAttribute('idref'));
    if (!it || it === nav || !/html/.test(it.type)) continue;
    const text = await read(it.path);
    if (!text) continue;
    const doc = page(text);
    const blocks = htmlBlocks(tags(doc, 'body')[0], it.path).filter(b => b.t !== 'img' || zip.file(b.x));
    if (!blocks.length) continue;
    blocks.forEach(b => b.t === 'img' && wanted.add(b.x));
    const title = names.get(it.path);
    // Mundarijada yo'q fayl oldingi bobning davomi hisoblanadi
    if (!title && names.size && chapters.length) chapters.at(-1).blocks.push(...blocks);
    else chapters.push({ title: title || blocks.find(b => b.t === 'h')?.x.slice(0, 90) || '', blocks });
  }
  if (!chapters.some(c => c.blocks.some(b => b.t !== 'img'))) throw new Error('Bu kitobda matn topilmadi.');
  chapters.forEach((c, i) => { c.title ||= i ? `${i + 1}-bo‘lim` : 'Boshlanishi'; });

  const typeOf = p => list.find(i => i.path === p)?.type || (/\.svg$/i.test(p) ? 'image/svg+xml' : /\.png$/i.test(p) ? 'image/png' : 'image/jpeg');
  const blob = async p => new Blob([await zip.file(p).async('arraybuffer')], { type: typeOf(p) });
  const images = new Map();
  for (const p of wanted) images.set(p, await blob(p));

  const coverId = tags(opf, 'meta').find(m => m.getAttribute('name') === 'cover')?.getAttribute('content');
  const coverItem = list.find(i => i.props.split(' ').includes('cover-image')) || items.get(coverId);
  const cover = coverItem && /^image/.test(coverItem.type) && zip.file(coverItem.path) ? await blob(coverItem.path) : null;

  return {
    title: clean(tags(opf, 'title')[0]?.textContent || '') || nameOf(file),
    author: tags(opf, 'creator').map(c => clean(c.textContent)).filter(Boolean).slice(0, 2).join(', '),
    cover, chapters, images,
  };
}

/* ---------- PDF ---------- */

async function parsePdf(file) {
  const pdfjs = await import('./vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
  let pdf;
  try {
    pdf = await pdfjs.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false }).promise;
  } catch (e) {
    throw new Error(e?.name === 'PasswordException' ? 'Bu PDF parol bilan yopilgan. Parolsiz nusxasini tanlang.' : 'PDF ochilmadi, fayl buzilgan bo‘lishi mumkin.');
  }

  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const p = await pdf.getPage(n);
    pages.push(toLines((await p.getTextContent()).items));
    p.cleanup();
  }
  stripRunning(pages);
  if (pages.reduce((s, p) => s + p.reduce((a, l) => a + l.x.length, 0), 0) < 40 * Math.min(pages.length, 10))
    throw new Error('Bu PDF skaner qilingan rasmlardan iborat, ichida matn yo‘q. EPUB yoki matnli PDF tanlang.');

  // Boblar: PDF mundarijasi bo'lsa shundan, bo'lmasa har 10 sahifa
  let marks = [];
  for (const o of await pdf.getOutline() || []) {
    try {
      const dest = typeof o.dest === 'string' ? await pdf.getDestination(o.dest) : o.dest;
      if (!dest) continue;
      const at = typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]);
      if (!marks.some(m => m.at === at)) marks.push({ at, title: clean(o.title) });
    } catch { /* mundarijadagi buzuq havola */ }
  }
  marks.sort((a, b) => a.at - b.at);
  if (marks.length < 2) {
    marks = [];
    for (let i = 0; i < pages.length; i += 10) marks.push({ at: i, title: `${i + 1}–${Math.min(i + 10, pages.length)}-sahifalar` });
  } else if (marks[0].at > 0) marks.unshift({ at: 0, title: 'Boshlanishi' });

  const chapters = marks
    .map((m, i) => ({ title: m.title, blocks: toParagraphs(pages.slice(m.at, marks[i + 1]?.at ?? pages.length), m.at + 1) }))
    .filter(c => c.blocks.length);

  const info = (await pdf.getMetadata().catch(() => null))?.info || {};
  const cover = await pdfCover(pdf).catch(() => null);
  pdf.destroy();
  const title = clean(info.Title || '');
  return {
    title: title && !/^(untitled|microsoft word|about:blank)|\.(docx?|indd|html?)$/i.test(title) ? title : nameOf(file),
    author: clean(info.Author || ''), cover, chapters, images: new Map(), pages: pages.length,
  };
}

async function pdfCover(pdf) {
  const p = await pdf.getPage(1);
  const v = p.getViewport({ scale: 360 / p.getViewport({ scale: 1 }).width });
  const c = document.createElement('canvas');
  c.width = v.width; c.height = v.height;
  await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
}

function toLines(items) {
  const lines = [];
  let cur = null;
  for (const it of items) {
    if (!it.str) continue;
    const x = it.transform[4], y = it.transform[5], h = Math.hypot(it.transform[2], it.transform[3]) || it.height || 10;
    const same = cur && Math.abs(y - cur.y) < Math.max(h, cur.h) * 0.5;
    // Bo'sh joyning kengligiga ishonilmaydi: ayrim PDF'larda u bir necha harfcha keng yozilgan, keyingi so'z esa yangi qatorga o'xshab qolardi
    if (!it.str.trim()) { if (same && !/\s$/.test(cur.x)) cur.x += ' '; continue; }
    if (same && x >= cur.right - h) {
      if (x - cur.right > h * 0.18 && !/\s$/.test(cur.x) && !/^\s/.test(it.str)) cur.x += ' ';
      cur.x += it.str;
      cur.right = x + it.width;
      cur.h = Math.max(cur.h, h);
    } else {
      cur = { x: it.str, left: x, right: x + it.width, y, h };
      lines.push(cur);
    }
  }
  return lines.map(l => ({ ...l, x: l.x.replace(/\s+/g, ' ').trim() }));
}

// Har sahifada takrorlanadigan sarlavha va sahifa raqamlarini olib tashlaydi
function stripRunning(pages) {
  // Yirik harfli qator takrorlansa ham bob sarlavhasi ("Chapter 1"), unga tegilmaydi
  const size = median(pages.flat().map(l => l.h));
  const norm = s => s.toLowerCase().replace(/\d+/g, '#').trim();
  const count = new Map();
  const edges = p => [...new Set([p[0], p[1], p.at(-2), p.at(-1)])].filter(Boolean);
  for (const p of pages) for (const k of new Set(edges(p).map(l => norm(l.x)))) count.set(k, (count.get(k) || 0) + 1);
  pages.forEach((p, i) => {
    const drop = new Set(edges(p).filter(l => l.h <= size * 1.18 && (/^[\divxlc]{1,5}$/i.test(l.x) || (l.x.length < 90 && count.get(norm(l.x)) >= Math.max(3, pages.length * 0.15)))));
    pages[i] = p.filter(l => !drop.has(l));
  });
}

const median = a => a.sort((x, y) => x - y)[a.length >> 1] || 0;

// Gaplarga ajratadi; "Mr. Smith" va "J. Smith" o'rtasidan bo'linmaydi. Bo'sh joy bilan qo'shilsa, asl matn chiqadi
export function sentences(text) {
  const out = [];
  for (const s of text.split(/(?<=[.!?…]["”’'»)\]]*) (?=["“‘'«(\[—–-]*\s?[\p{Lu}\d])/u)) {
    if (out.length && /(?:^|[\s("“])(?:\p{Lu}|Mr|Mrs|Ms|Dr|St|Prof|Sr|Jr|vs|No|Vol)\.$/u.test(out.at(-1))) out[out.length - 1] += ' ' + s;
    else out.push(s);
  }
  return out;
}

// Bir necha betga cho'zilgan xatboshi bet chegarasida bo'linadi. Chegaradagi gap o'zi boshlangan betda to'liq qoladi
function splitByPage({ t, x, p, starts }) {
  if (t === 'h' || !starts.length) return [{ t, x, p }];
  const out = [];
  let at = 0;
  for (const s of sentences(x)) {
    const page = starts.findLast(b => b.at <= at)?.p || p;
    if (out.at(-1)?.p === page) out.at(-1).x += ' ' + s; else out.push({ t, x: s, p: page });
    at += s.length + 1;
  }
  return out;
}

function toParagraphs(pages, first) {
  const all = pages.flat();
  const size = median(all.map(l => l.h));
  const gaps = [];
  for (const p of pages) for (let i = 1; i < p.length; i++) { const g = p[i - 1].y - p[i].y; if (g > 0) gaps.push(g); }
  const gap = median(gaps) || size * 1.3;

  const out = [];
  let cur = null, prev = null;
  for (const [n, p] of pages.entries()) {
    const left = median(p.map(l => l.left)), right = median(p.map(l => l.right));
    p.forEach((l, i) => {
      const heading = l.h > size * 1.18 && l.x.length < 140;
      const ended = prev && /[.!?:;”"’')\]]$/.test(prev.x);
      let fresh = !cur || heading !== (cur.t === 'h');
      if (!fresh && i > 0) {
        const g = prev.y - l.y;
        fresh = g > gap * 1.45 && !(heading && g < l.h * 1.9);
        if (!heading) fresh ||= (l.left - left > size * 0.8 && l.left - prev.left > size * 0.8) || (ended && prev.right < right - size * 4);
      } else if (!fresh) fresh = ended && (l.left - left > size * 0.8 || prev.short);
      if (fresh) out.push(cur = { t: heading ? 'h' : 'p', x: l.x, p: first + n, starts: [] });
      else {
        cur.x = /[a-z]-$/.test(cur.x) && /^[a-z]/.test(l.x) ? cur.x.slice(0, -1) : cur.x + ' ';
        if (i === 0) cur.starts.push({ at: cur.x.length, p: first + n });
        cur.x += l.x;
      }
      prev = { ...l, short: l.right < right - size * 4 };
    });
  }
  return out.filter(b => clean(b.x)).flatMap(splitByPage);
}

/* ---------- TXT ---------- */

async function parseTxt(file) {
  const buf = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('windows-1252').decode(buf); }
  text = text.replace(/\r\n?/g, '\n');
  const parts = (/\n\s*\n/.test(text) ? text.split(/\n\s*\n/) : text.split('\n')).map(clean).filter(Boolean);
  if (!parts.length) throw new Error('Fayl bo‘sh.');
  const chapters = [];
  let size = 0;
  for (const x of parts) {
    const h = x.length < 80 && /^(chapter|part|prologue|epilogue|introduction|preface|#+)(\s|$)/i.test(x);
    if (!chapters.length || h || size > 30000) {
      chapters.push({ title: h ? x.replace(/^#+\s*/, '') : `${chapters.length + 1}-bo‘lim`, blocks: [] });
      size = 0;
    }
    chapters.at(-1).blocks.push({ t: h ? 'h' : 'p', x: h ? x.replace(/^#+\s*/, '') : x });
    size += x.length;
  }
  return { title: nameOf(file), author: '', cover: null, chapters, images: new Map() };
}
