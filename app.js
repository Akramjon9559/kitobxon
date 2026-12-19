/* global JSZip */
import * as db from './db.js';
import { parseFile, sentences } from './books.js';
import { settings, translate, listModels, forgetSpent, TrError } from './translate.js';
import { createPlayer } from './player.js';
import { removeAudio, removeOfflineAudio, azure, checkAzure } from './tts.js';
import { offline, check, install, uninstall, SIZE } from './gapiring.js';

const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter(k => k != null));
  return n;
};
const root = document.documentElement;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

let toastTimer;
function toast(msg, ms = 5000) {
  $('#toast').textContent = msg;
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => { $('#toast').textContent = ''; }, ms);
}

/* ---------- Kutubxona ---------- */

// Muqovasi yo'q kitob uchun Rishton lagani naqshi: nomidan hisoblanadi, doim bir xil chiqadi
function plate(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0;
  const pick = (a, s) => a[(h >>> s) % a.length];
  const [bg, a, b] = pick([
    ['#17458f', '#f2f6f9', '#35aeb0'], ['#f2f6f9', '#17458f', '#35aeb0'],
    ['#128089', '#f2f6f9', '#f0c063'], ['#102a56', '#35aeb0', '#f2f6f9'], ['#cfe6ea', '#17458f', '#b4561f'],
  ], 3);
  const n = pick([8, 10, 12, 16], 7);
  const ring = (m, r, shape) => Array.from({ length: m }, (_, i) =>
    `<g transform="rotate(${360 / m * i}) translate(0 ${-r})">${shape}</g>`).join('');
  const petal = (w, l, f) => `<path d="M0 ${l / 2}C${w} ${l / 6} ${w} ${-l / 4} 0 ${-l / 2}C${-w} ${-l / 4} ${-w} ${l / 6} 0 ${l / 2}Z" fill="${f}"/>`;
  return 'data:image/svg+xml,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 200 200" preserveAspectRatio="xMidYMid slice">
<rect x="-200" y="-200" width="400" height="400" fill="${bg}"/>
<circle r="92" fill="none" stroke="${a}" stroke-width="2"/>${ring(n * 2, 82, petal(5, 14, b))}
<circle r="71" fill="none" stroke="${a}" stroke-width="1.5"/>
${ring(n, 48, petal(pick([9, 12], 11), 40, a))}${ring(n, 48, petal(4, 20, bg))}${ring(n, 64, `<circle r="2.5" fill="${b}"/>`)}
<circle r="22" fill="${b}"/>${ring(8, 11, petal(4, 16, bg))}<circle r="4" fill="${a}"/></svg>`);
}

let urls = [];
const blobUrl = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
const freeUrls = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };

function percent(b) {
  const sum = a => a.reduce((s, n) => s + n, 0);
  const done = sum(b.sizes.slice(0, b.pos.ch)) + (b.pos.part || 0) * b.sizes[b.pos.ch];
  return Math.min(100, Math.round(done / (sum(b.sizes) || 1) * 100));
}

async function showHome() {
  await leaveReader();
  document.title = 'Kitobxon';
  $('#reader').hidden = true;
  $('#home').hidden = false;
  const books = (await db.all('books')).sort((a, b) => b.opened - a.opened);
  freeUrls();
  $('#shelf').className = books.length ? 'shelf' : '';
  $('#shelf').replaceChildren(...(books.length ? books.map(card) : [empty()]));
}

function card(b) {
  const p = percent(b);
  const link = el('a', { href: '#/b/' + b.id },
    el('span', { className: 'cover' }, el('img', { src: b.cover ? blobUrl(b.cover) : plate(b.title), alt: '' })),
    el('span', { className: 'title', textContent: b.title }),
    b.author ? el('span', { className: 'author', textContent: b.author }) : null,
    el('span', { className: 'state', textContent: p ? `${p}% o‘qildi` : 'Hali boshlanmagan' }));
  const more = el('button', { className: 'more', textContent: '⋯', onclick: () => bookMenu(b) });
  more.setAttribute('aria-label', `${b.title}: amallar`);
  return el('div', { className: 'book' }, link, more);
}

function empty() {
  return el('div', { className: 'empty' },
    el('img', { src: plate('Kitobxon!'), alt: '' }),
    el('div', {},
      el('h2', { textContent: 'Birinchi kitobingizni qo‘shing' }),
      el('p', { textContent: 'EPUB, PDF yoki TXT faylni tanlang. Inglizcha matn o‘qiganingiz sari o‘zbekchaga o‘giriladi.' }),
      el('button', { className: 'main', textContent: 'Fayl tanlash', onclick: () => $('#file').click() })));
}

async function addFiles(files) {
  let last, added = 0;
  for (const f of files) {
    toast(`“${f.name}” ochilmoqda…`, 0);
    try {
      last = await importBackup(f) || await importBook(f);
      added++;
    } catch (e) {
      console.error(e);
      toast(e.name === 'QuotaExceededError' ? 'Qurilmada joy yetmadi. Keraksiz kitobni o‘chirib, qayta urining.' : e.message || 'Fayl ochilmadi.', 9000);
    }
  }
  if (added) navigator.storage?.persist?.();
  if (added === files.length) toast('');
  if (added === 1 && files.length === 1) location.hash = '#/b/' + last;
  else showHome();
}

async function importBook(file) {
  const b = await parseFile(file);
  const old = b.pages && await findOld(b);
  const id = old ? old.card.id : newId();
  if (old) await removeAudio(id).catch(() => {}); // xatboshilar raqami o'zgaradi
  const card = {
    id, title: b.title, author: b.author, cover: b.cover, opened: Date.now(),
    pos: { ch: 0, i: 0, part: 0 },
    titles: b.chapters.map(c => c.title),
    sizes: b.chapters.map(c => c.blocks.reduce((s, x) => s + (x.t === 'img' ? 0 : x.x.length), 0)),
    pages: b.pages,
  };
  if (old) {
    card.pos = old.pos;
    if (old.card.titles.join('\n') === card.titles.join('\n')) card.titlesUz = old.card.titlesUz;
  }
  await db.saveBook(card, b.chapters, b.images, old ? old.tr : []);
  return id;
}

// Shu PDF avval qo'shilgan bo'lsa, yangi nusxa emas, o'sha kitob yangilanadi: tarjimalar va joy ko'chadi.
// Matn ajratish yaxshilangani uchun eski xatboshi yangisida bir necha parcha bo'lishi yoki aksincha, bir necha eskisi bitta bo'lib qolishi mumkin
async function findOld(b) {
  const flat = s => s.replace(/\s+/g, '');
  for (const card of (await db.all('books')).filter(c => (!c.pages || c.pages === b.pages) && c.title === b.title && c.titles.length === b.chapters.length)) {
    const chs = await db.get('content', card.id), trs = new Map(await db.entries('tr', card.id));
    const pos = { ...card.pos }, out = [];
    let same = 0, all = 0;
    chs.forEach((c, ch) => {
      const olds = c.blocks, fresh = b.chapters[ch].blocks, was = trs.get(String(ch)) || {}, now = {};
      let i = 0, k = 0;
      all += olds.length;
      while (i < olds.length && k < fresh.length) {
        const o = flat(olds[i].x), f = flat(fresh[k].x);
        if (o === f) { // o'zgarmagan
          if (was[i]) now[k] = was[i];
          if (ch === card.pos.ch && i === card.pos.i) pos.i = k;
          same++; i++; k++; continue;
        }
        let n = k, joined = '';
        while (n < fresh.length && joined.length < o.length && o.startsWith(joined + flat(fresh[n].x))) joined += flat(fresh[n++].x);
        if (joined === o) { // eskisi bet chegarasida bo'lindi: gaplar soni teng bo'lsa, tarjima ham shu joyidan bo'linadi
          const uz = sentences((was[i] || '').replace(/\s+/g, ' ').trim()), counts = fresh.slice(k, n).map(x => sentences(x.x).length);
          if (was[i] && uz.length === counts.reduce((a, c) => a + c, 0)) counts.forEach((c, m) => { now[k + m] = uz.splice(0, c).join(' '); });
          if (ch === card.pos.ch && i === card.pos.i) pos.i = k;
          same++; i++; k = n; continue;
        }
        let m = i; joined = '';
        while (m < olds.length && joined.length < f.length && f.startsWith(joined + flat(olds[m].x))) joined += flat(olds[m++].x);
        if (joined === f) { // bo'lak-bo'lak eskilari bitta xatboshi bo'ldi: u butunligicha qayta tarjima qilinadi
          if (ch === card.pos.ch && card.pos.i >= i && card.pos.i < m) pos.i = k;
          same += m - i; i = m; k++; continue;
        }
        // mos kelmadi: keyingi o'xshash joyni qidiramiz
        const next = fresh.findIndex((x, q) => q > k && q < k + 60 && flat(x.x) === o);
        if (next > 0) k = next; else i++;
      }
      if (trs.has(String(ch))) out.push([String(ch), now]);
    });
    if (same > all * .8) return { card, pos, tr: out };
  }
  return null;
}

let menuBook;
function bookMenu(b) {
  menuBook = b;
  $('#bm-title').textContent = b.title;
  $('#bookmenu').showModal();
}

$('#bm-delete').onclick = async () => {
  if (!confirm(`“${menuBook.title}” va uning tarjimalari shu qurilmadan o‘chiriladi. Qaytarib bo‘lmaydi.`)) return;
  await db.removeBook(menuBook.id);
  await removeAudio(menuBook.id).catch(() => {});
  $('#bookmenu').close();
  showHome();
};

async function makeBackup(b) {
  const zip = new JSZip(), images = await db.entries('images', b.id);
  const { cover, ...card } = b;
  zip.file('kitobxon.json', JSON.stringify({
    v: 1, card, chapters: await db.get('content', b.id), tr: await db.entries('tr', b.id),
    cover: cover?.type, images: images.map(([k, v]) => [k, v.type]),
  }));
  if (cover) zip.file('cover', cover);
  images.forEach(([, v], i) => zip.file('img/' + i, v));
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

$('#bm-export').onclick = async () => {
  const b = menuBook;
  toast('Fayl tayyorlanmoqda…', 0);
  try {
    const url = URL.createObjectURL(await makeBackup(b));
    el('a', { href: url, download: b.title.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 80) + '.kitob.zip' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('#bookmenu').close();
    toast('Fayl tayyor. Uni ikkinchi qurilmada “Kitob qo‘shish” orqali oching.', 8000);
  } catch (e) {
    console.error(e);
    toast('Fayl tayyorlanmadi. Qurilmada joy borligini tekshiring.', 8000);
  }
};

async function importBackup(file) {
  if (!/\.(zip|kitob)$/i.test(file.name)) return null;
  const zip = await JSZip.loadAsync(file).catch(() => null);
  const meta = zip?.file('kitobxon.json');
  if (!meta) return null;
  const d = JSON.parse(await meta.async('string'));
  const blob = async (p, type) => new Blob([await zip.file(p).async('arraybuffer')], { type });
  const images = [];
  for (const [i, [k, type]] of d.images.entries()) images.push([k, await blob('img/' + i, type)]);
  // Shu kitob bu yerda ham bo'lsa, ikkala qurilmadagi tarjimalar qo'shiladi
  const mine = new Map(await db.entries('tr', d.card.id));
  const tr = d.tr.map(([k, v]) => [k, { ...mine.get(k), ...v }]);
  await db.saveBook({ ...d.card, cover: d.cover ? await blob('cover', d.cover) : null, opened: Date.now() }, d.chapters, images, tr);
  return d.card.id;
}

/* ---------- O'qish ---------- */

let mode = localStorage.getItem('mode') || 'uz';
let book, chapters, blocks = [], nodes = [], tr = {}, failed = new Set();
// wanted - tarjima kutayotgan xatboshilar; job - ketayotgan so'rov yoki kutish; token - bob almashganda eskiradi
let wanted = new Set(), wholeChapter = false, job = null, token = 0;
let saveTimer, retryTimer;
// need - eshitish uchun kerak xatboshilar (ekranda bo'lmasa ham); trouble - tarjimani to'xtatgan xato
let need = new Set(), waiters = [], trouble = null;

const TOP = 64; // yuqori panel balandligi
const firstVisible = () => {
  const i = nodes.findIndex(n => !n.hidden && n.getBoundingClientRect().bottom > TOP + 8);
  return i < 0 ? Math.max(0, (pages[page]?.to || 1) - 1) : i;
};

/* ---------- Betlar ---------- */

// PDF'da asl betlar. Qolganida bet inglizcha matn uzunligidan hisoblanadi: harf o'lchami yoki tarjima o'zgarsa ham raqami o'zgarmaydi
const PAGE = 1200;
function paginate(list) {
  const out = [];
  let size = 0;
  list.forEach((b, i) => {
    const n = b.t === 'img' ? 500 : b.x.length;
    const full = b.p ? b.p !== list[i - 1]?.p : size >= PAGE || (size > PAGE * .4 && size + n > PAGE * 1.25) || (b.t === 'h' && size > PAGE * .6);
    if (!out.length || full) { out.push({ from: i, to: i }); size = 0; }
    out.at(-1).to = i + 1;
    size += n;
  });
  return out.length ? out : [{ from: 0, to: 0 }];
}
// counts - har bir bobdagi betlar soni; heard - eshitilayotgan xatboshi
let pages = [], page = 0, counts = [], heard = -1;
const before = ch => counts.slice(0, ch).reduce((s, n) => s + n, 0);
const total = () => book.pages || before(counts.length);
// Bobdagi p-betning kitob bo'yicha raqami
const numOf = (ch, p = 0, list = ch === book.pos.ch ? pages : paginate(chapters[ch].blocks)) => chapters[ch].blocks[list[p].from]?.p || before(ch) + p + 1;
const pageOf = i => Math.max(0, pages.findIndex(p => i < p.to));

function showPage(p, at = pages[p].from) {
  page = p;
  const { from, to } = pages[p];
  nodes.forEach((n, i) => { n.hidden = i < from || i >= to; });
  drawPage();
  scrollTo({ top: at > from ? nodes[at].getBoundingClientRect().top + scrollY - TOP - 12 : 0, behavior: 'instant' });
  savePlace();
  // Shu bet va keyingi ikkitasi tarjimaga navbatga qo'yiladi
  const end = pages[Math.min(p + 2, pages.length - 1)].to;
  for (const i of [...wanted]) if (!wholeChapter && !need.has(i) && (i < from || i >= end)) wanted.delete(i);
  for (let i = from; i < end; i++) if (blocks[i].t !== 'img' && !tr[i] && !failed.has(i)) wanted.add(i);
  pump();
}

function drawPage() {
  const ch = book.pos.ch, n = numOf(ch, page), all = total();
  const far = heard >= 0 && pageOf(heard) !== page;
  $('#page').textContent = `${n}-bet, jami ${all}` + (far ? `. Eshitilmoqda: ${numOf(ch, pageOf(heard))}-bet` : '');
  const now = [book.id, n, all, far].join();
  if ($('#turn').dataset.now === now) return; // bosilayotgan tugma almashib ketmasin
  $('#turn').dataset.now = now;
  const go = (step, label, main) => el('button', { className: main ? 'main' : '', textContent: label, onclick: () => turn(step) });
  $('#turn').replaceChildren(...[
    far && el('button', { className: 'back', textContent: 'Eshitilayotgan betga qaytish', onclick: () => showPage(pageOf(heard), heard) }),
    (page > 0 || ch > 0) && go(-1, 'Oldingi bet'),
    page < pages.length - 1 || ch < chapters.length - 1 ? go(1, 'Keyingi bet', true) : el('p', { textContent: 'Kitob tugadi.' }),
  ].filter(Boolean));
}

function turn(step) {
  const p = page + step, ch = book.pos.ch;
  if (pages[p]) showPage(p);
  else if (chapters[ch + step]) openChapter(ch + step, step < 0 ? paginate(chapters[ch - 1].blocks).at(-1).from : 0);
}

function goTo(n) { // kitob bo'yicha bet raqami. PDF'da matnsiz bet so'ralsa, undan keyingisi ochiladi
  let ch = chapters.length - 1;
  while (ch > 0 && numOf(ch) > n) ch--;
  const list = paginate(chapters[ch].blocks);
  let p = list.findIndex((_, i) => numOf(ch, i, list) >= n);
  if (p < 0 && chapters[ch + 1]) { ch++; p = 0; } else if (p < 0) p = list.length - 1;
  if (ch === book.pos.ch) showPage(p);
  else openChapter(ch, p && list[p].from);
}

// O'zgarishdan keyin ham ko'z tikilgan qator joyida qoladi
function keepPlace(change) {
  const n = book && nodes[firstVisible()];
  const before = n?.getBoundingClientRect().top;
  change();
  if (n && scrollY > 0) scrollBy({ top: n.getBoundingClientRect().top - before, behavior: 'instant' });
}

async function leaveReader() {
  if (!book) return;
  player.stop();
  clearTimeout(saveTimer);
  const saved = savePlace();
  stopJob();
  book = null;
  nodes = [];
  await saved;
}

function stopJob() {
  token++;
  job?.abort();
  job = null;
  clearTimeout(retryTimer);
  wanted.clear();
  trouble = null;
}

function settle(error) {
  const list = waiters;
  waiters = [];
  for (const w of list) {
    if (error) w.rej(error);
    else if (w.list.every(i => tr[i] || failed.has(i))) w.res();
    else waiters.push(w);
  }
  if (error) need.clear();
}

// Eshitish uchun: shu xatboshilar tarjima bo'lguncha kutadi
function translated(list) {
  const left = list.filter(i => !tr[i] && !failed.has(i));
  if (!left.length) return Promise.resolve();
  if (!settings.key) return Promise.reject(new TrError('key', 'Avval Sozlamalarda Gemini kalitini kiriting.'));
  if (trouble) return Promise.reject(trouble);
  left.forEach(i => { need.add(i); wanted.add(i); });
  const p = new Promise((res, rej) => waiters.push({ list: left, res, rej }));
  pump();
  return p;
}

async function openBook(id) {
  await leaveReader();
  const b = await db.get('books', id);
  if (!b) { location.hash = '#/'; return; }
  chapters = await db.get('content', id);
  counts = chapters.map(c => paginate(c.blocks).length);
  book = b;
  book.opened = Date.now();
  $('#home').hidden = true;
  $('#reader').hidden = false;
  document.title = b.title;
  await openChapter(b.pos.ch, b.pos.i);
}

const titleOf = i => (mode !== 'en' && book.titlesUz?.[i]) || book.titles[i];

async function openChapter(ch, at = 0, listening = false) {
  if (!listening) player.stop();
  stopJob();
  settle(new DOMException('', 'AbortError'));
  clearTimeout(saveTimer);
  const mine = token, id = book.id, images = new Map();
  const saved = await db.get('tr', `${id}/${ch}`);
  for (const b of chapters[ch].blocks) if (b.t === 'img') images.set(b.x, await db.get('images', `${id}/${b.x}`));
  if (mine !== token) return;

  freeUrls();
  tr = saved || {};
  failed = new Set();
  wholeChapter = false;
  blocks = chapters[ch].blocks;
  pages = paginate(blocks);
  heard = -1;
  at = Math.min(at, Math.max(0, blocks.length - 1));
  book.pos = { ch, i: at, part: 0 };
  nodes = blocks.map((b, i) => {
    const n = el('div', { className: 'b ' + b.t });
    n.dataset.i = i;
    if (b.t === 'img') {
      if (images.get(b.x)) n.append(el('img', { src: blobUrl(images.get(b.x)), alt: '' }));
    } else {
      n.append(el('p', { className: 'uz', lang: 'uz' }), el('p', { className: 'en', lang: 'en', textContent: b.x }));
      paint(n, i);
    }
    return n;
  });
  $('#text').replaceChildren(...nodes);
  drawTitle();
  notice();

  // Rasmlar balandligi ma'lum bo'lgach saqlangan joyga o'tiladi
  const p = pages[pageOf(at)];
  nodes.forEach((n, i) => { n.hidden = i < p.from || i >= p.to; });
  if (at > p.from) await Promise.all([...$$('#text img')].map(m => m.decode().catch(() => {})));
  if (mine !== token) return;
  showPage(pageOf(at), at);
}

function paint(n, i) {
  n.classList.toggle('done', !!tr[i]);
  n.classList.toggle('failed', failed.has(i));
  if (tr[i]) n.firstChild.textContent = tr[i];
}

const drawTitle = () => { $('#where').textContent = titleOf(book.pos.ch); };

function notice(text, label, action) {
  if (!text && !settings.key && mode !== 'en') {
    text = 'Matn hozircha inglizcha. Tarjima uchun Gemini kaliti kerak.';
    label = 'Kalitni kiritish';
    action = openSettings;
  }
  $('#notice').hidden = !text;
  $('#notice').replaceChildren(...(text ? [el('span', { textContent: text })] : []),
    ...(label ? [el('button', { textContent: label, onclick: action })] : []));
}

async function pump() {
  if (job || !book || !settings.key || (mode === 'en' && !need.size)) return;
  const list = [...(need.size ? need : wanted)].filter(i => !tr[i] && !failed.has(i)).sort((a, b) => a - b);
  if (!list.length && book.titlesUz) return;
  const mine = token, b = book, ctl = job = new AbortController();
  try {
    if (list.length) await translateBatch(list, b, ctl.signal, mine);
    else await translateTitles(b, ctl.signal, mine);
    if (mine === token) { job = null; pump(); }
  } catch (e) {
    if (mine !== token) return;
    // job band holda qoladi: kutish yoki tugma bosilguncha yangi so'rov ketmaydi
    nodes.forEach(n => n.classList.remove('busy'));
    console.warn(e);
    const again = () => { job = null; trouble = null; notice(); pump(); };
    if (e.kind !== 'quota') { trouble = e; settle(e); }
    if (e.kind === 'quota') {
      notice(e.message);
      retryTimer = setTimeout(again, e.wait + 500);
    } else if (['key', 'model', 'day'].includes(e.kind)) notice(e.message, 'Sozlamalar', openSettings);
    else notice(e.message || 'Tarjima to‘xtadi.', 'Qayta urinish', again);
  }
}

async function translateBatch(list, b, signal, mine) {
  const ch = b.pos.ch, here = firstVisible();
  const start = Math.max(0, list.findIndex(i => i >= here));
  // Kunlik limit so'rovlar soniga qarab: parcha keyingi xatboshilar bilan to'ldiriladi.
  // Ekranda turgan matn kutilayotgan bo'lsa, tez chiqishi uchun kichikroq olinadi
  const first = list[start], urgent = need.has(first) || (!nodes[first].hidden && nodes[first].getBoundingClientRect().top < innerHeight);
  const limit = urgent ? 3000 : 9000;
  const batch = [];
  let size = 0;
  for (let i = first; i < blocks.length; i++) {
    if (blocks[i].t === 'img' || tr[i] || failed.has(i)) continue;
    if (batch.length && size + blocks[i].x.length > limit) break;
    batch.push(i);
    size += blocks[i].x.length;
  }
  batch.forEach(i => nodes[i].classList.add('busy'));
  let before = '';
  for (let i = batch[0] - 1; i >= 0 && before.length < 500; i--)
    if (blocks[i].t !== 'img') before = `${tr[i] || blocks[i].x}\n${before}`;

  const out = await translate(batch.map(i => blocks[i].x), b, before.slice(-1200), signal);
  if (mine !== token) return;
  keepPlace(() => batch.forEach((i, k) => {
    if (out[k]) tr[i] = out[k]; else failed.add(i);
    wanted.delete(i);
    need.delete(i);
    nodes[i].classList.remove('busy');
    paint(nodes[i], i);
  }));
  settle();
  await db.put('tr', `${b.id}/${ch}`, tr);
  if (mine === token) { notice(); drawAhead(); }
}

// Bo'sh vaqtda mundarija nomlari
async function translateTitles(b, signal, mine) {
  const out = [];
  for (let i = 0; i < b.titles.length; i += 60)
    out.push(...await translate(b.titles.slice(i, i + 60), b, 'These items are chapter titles from the table of contents.', signal));
  if (mine !== token) return;
  b.titlesUz = out.map((t, i) => t || b.titles[i]);
  await db.put('books', b.id, b);
  if (mine === token) drawTitle();
}

function restart() {
  if (!book) return;
  const keep = [...wanted];
  stopJob();
  keep.forEach(i => wanted.add(i));
  need.forEach(i => wanted.add(i));
  notice();
  pump();
}
addEventListener('online', () => { if (!$('#notice').hidden) restart(); });

function savePlace() {
  if (!book || !nodes.length) return;
  const i = firstVisible();
  const end = page === pages.length - 1 && scrollY + innerHeight >= root.scrollHeight - 80;
  book.pos = { ch: book.pos.ch, i, part: end ? 1 : i / nodes.length };
  $('#progress').style.width = percent(book) + '%';
  return db.put('books', book.id, book);
}
addEventListener('scroll', () => {
  if (!book) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(savePlace, 250);
}, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) savePlace(); });

/* ---------- Eshitish ---------- */

const player = createPlayer({
  chapter: () => ({ id: book.id, ch: book.pos.ch, title: titleOf(book.pos.ch), book: book.title, blocks, tr }),
  translated,
  here: firstVisible,
  async next() {
    if (!book || book.pos.ch >= chapters.length - 1) return false;
    await openChapter(book.pos.ch + 1, 0, true);
    return !!book;
  },
  // O'qilayotgan xatboshi belgilanadi; foydalanuvchi boshqa joyga surgan bo'lsa, sahifa qaytarilmaydi
  mark(i) {
    const old = $('.b.now');
    const seenNow = n => { if (n.hidden) return false; const r = n.getBoundingClientRect(); return r.bottom > TOP && r.top < innerHeight; };
    const follow = document.hidden || !old || seenNow(old);
    old?.classList.remove('now');
    heard = nodes[i] ? i : -1;
    if (!book) return;
    if (heard < 0) { drawPage(); return; }
    nodes[i].classList.add('now');
    if (nodes[i].hidden && follow) showPage(pageOf(i)); else drawPage();
    const r = nodes[i].getBoundingClientRect();
    if (follow && (r.top < TOP || r.bottom > innerHeight - (root.classList.contains('styled') ? 225 : 170))) nodes[i].scrollIntoView({ block: 'start', behavior: 'instant' });
    if (document.hidden) savePlace(); // ekran o'chiq bo'lsa scroll hodisasi kelmaydi
  },
});
$('#listen').onclick = () => (player.open ? player.stop() : player.start());

// Xatboshiga bosilsa inglizchasi ochiladi, eshitish paytida esa o'sha joydan o'qiladi
$('#text').onclick = e => {
  const n = e.target.closest('.b');
  if (!n || mode === 'en' || String(getSelection())) return;
  const i = +n.dataset.i;
  if (player.open && blocks[i].t !== 'img') return player.start(i);
  if (failed.delete(i)) { paint(n, i); wanted.add(i); pump(); } else if (tr[i]) n.classList.toggle('peek');
};

// Chapga surish - keyingi bet, o'ngga - oldingi. Chetdan boshlangani Safari'ning "orqaga"siga qoladi
let swipe = null;
$('#reader').addEventListener('touchstart', e => {
  const t = e.touches[0];
  swipe = e.touches.length === 1 && t.clientX > 30 && t.clientX < innerWidth - 30 && !e.target.closest('#player, .modes, .bar') ? t : null;
}, { passive: true });
$('#reader').addEventListener('touchend', e => {
  if (!swipe || e.touches.length || String(getSelection())) return;
  const x = e.changedTouches[0].clientX - swipe.clientX, y = e.changedTouches[0].clientY - swipe.clientY;
  swipe = null;
  if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y)) {
    const step = x < 0 ? 1 : -1;
    if (pages[page + step] || !player.open) turn(step); // bob almashsa eshitish to'xtaydi: bexosdan surilganda almashmasin
  }
}, { passive: true });
addEventListener('keydown', e => {
  if (!book || e.ctrlKey || e.altKey || e.metaKey || e.target.closest?.('input, select, textarea, dialog')) return;
  if (e.key === 'ArrowRight') turn(1);
  if (e.key === 'ArrowLeft') turn(-1);
});

/* ---------- Til, ko'rinish, mundarija ---------- */

function setMode(m) {
  keepPlace(() => {
    mode = root.dataset.mode = m;
    localStorage.setItem('mode', m);
    $$('button[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m));
  });
  if (book) { drawTitle(); if (!job) notice(); pump(); }
}
$$('button[data-mode]').forEach(b => { b.onclick = () => setMode(b.dataset.mode); });

let size = 19;
function setSize(n) {
  size = Math.min(30, Math.max(14, n));
  keepPlace(() => root.style.setProperty('--size', size + 'px'));
  localStorage.setItem('size', size);
  $('#size').textContent = size;
}
$$('[data-size]').forEach(b => { b.onclick = () => setSize(size + +b.dataset.size); });

function setTheme(t, save = true) {
  root.dataset.theme = t;
  if (save) localStorage.setItem('theme', t);
  $$('[data-theme-set]').forEach(b => b.setAttribute('aria-pressed', b.dataset.themeSet === t));
  $('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--bg').trim();
}
$$('[data-theme-set]').forEach(b => { b.onclick = () => setTheme(b.dataset.themeSet); });

$('#open-look').onclick = () => $('#look').showModal();
$('#open-toc').onclick = () => {
  $('#toc-list').replaceChildren(...book.titles.map((_, i) => {
    const b = el('button', { onclick: () => { $('#toc').close(); openChapter(i); } },
      el('span', { textContent: titleOf(i) }), el('span', { className: 'num', textContent: numOf(i) }));
    if (i === book.pos.ch) b.setAttribute('aria-current', 'true');
    return el('li', {}, b);
  }));
  drawAhead();
  $('#goto-n').max = total();
  $('#goto-n').value = numOf(book.pos.ch, page);
  $('#toc').showModal();
  $('#toc-list [aria-current]')?.scrollIntoView({ block: 'center' });
};

$('#goto').onsubmit = e => {
  e.preventDefault();
  const n = +$('#goto-n').value;
  $('#toc').close();
  if (n) goTo(n);
};

function drawAhead() {
  const text = blocks.map((_, i) => i).filter(i => blocks[i].t !== 'img');
  const done = text.filter(i => tr[i]).length, all = done === text.length;
  if (all || !text.some(i => wanted.has(i))) wholeChapter = false;
  $('#ahead-info').textContent = all ? 'Bu bob to‘liq tarjima qilingan, internetsiz ham o‘qiladi.' : `Bu bobning ${Math.floor(done / text.length * 100)}% tarjima qilingan.`;
  $('#ahead').hidden = all || !settings.key;
  $('#ahead').disabled = wholeChapter;
  $('#ahead').textContent = wholeChapter ? 'Tarjima qilinmoqda…' : 'Bobni to‘liq tarjima qilish';
}
$('#ahead').onclick = () => {
  if (mode === 'en') setMode('uz');
  wholeChapter = true;
  blocks.forEach((b, i) => { if (b.t !== 'img' && !tr[i]) { failed.delete(i); wanted.add(i); } });
  drawAhead();
  pump();
};

/* ---------- Sozlamalar ---------- */

function fillModels(list) {
  $('#model').replaceChildren(...[...new Set([settings.model, ...list])].map(m => el('option', { value: m, textContent: m })));
  $('#model').value = settings.model;
}

function openSettings() {
  $('#key').value = settings.key;
  $('#key-result').textContent = '';
  $('#azure-key').value = azure.key;
  $('#azure-region').value = azure.region;
  $('#azure-result').textContent = '';
  fillModels(JSON.parse(localStorage.getItem('gemini-models') || '[]'));
  $('#settings').showModal();
  check().then(() => drawOffline());
}
$('#open-settings').onclick = openSettings;

$('#settings-form').onsubmit = async e => {
  e.preventDefault();
  const key = $('#key').value.trim(), out = $('#key-result');
  if (!key) { settings.key = ''; out.textContent = 'Kalit bu qurilmadan o‘chirildi.'; restart(); return; }
  out.textContent = 'Tekshirilmoqda…';
  try {
    const list = await listModels(key);
    let model = $('#model').value;
    if (list.length && !list.includes(model)) model = list.find(m => m === 'gemini-flash-latest') || list.find(m => /flash/.test(m)) || list[0];
    settings.key = key;
    forgetSpent();
    settings.model = model;
    localStorage.setItem('gemini-models', JSON.stringify(list));
    $('#settings').close();
    toast('Kalit saqlandi.');
    restart();
  } catch (err) {
    out.textContent = err.kind === 'key' ? 'Google bu kalitni qabul qilmadi. To‘liq nusxalanganini tekshiring.' : err.message;
  }
};

$('#azure-form').onsubmit = async e => {
  e.preventDefault();
  const key = $('#azure-key').value.trim(), out = $('#azure-result');
  const region = $('#azure-region').value.toLowerCase().replace(/[\s()]/g, '');
  if (!key) { azure.clear(); player.refresh(); out.textContent = 'Azure kaliti bu qurilmadan o‘chirildi.'; return; }
  out.textContent = 'Tekshirilmoqda…';
  try {
    await checkAzure(key, region);
    azure.save(key, region);
    player.refresh();
    $('#settings').close();
    toast('Madina va Sardor ovozlari ulandi.');
  } catch (err) {
    out.textContent = err.kind === 'key' ? 'Microsoft bu kalitni qabul qilmadi. Kalit va hududni tekshiring.' : err.message;
  }
};

/* ---------- Offline AI modeli ---------- */

let fetching = false;
function drawOffline(text) {
  const has = offline.installed, pace = offline.pace;
  $('#off-get').textContent = has ? 'Modelni qayta yuklash' : `Modelni yuklash (${SIZE})`;
  $('#off-get').disabled = $('#off-clear').disabled = fetching;
  $('#off-clear').hidden = !has;
  $('#off-bar').hidden = !fetching;
  if (fetching && !text) return;
  $('#off-result').textContent = text || (has
    ? `Model tayyor, internetsiz ishlaydi.${pace ? ` Bu qurilmada ovoz eshitishdan ${pace.toLocaleString('uz', { maximumFractionDigits: 1 })} baravar ${pace < 1 ? 'sekinroq yasaladi (1 dan kichik), uzilishlar bo‘lishi mumkin' : 'tez yasaladi'}.` : ''}`
    : 'Model hali yuklanmagan.');
}
$('#off-get').onclick = async () => {
  if (offline.installed && !confirm(`Model o‘chirilib, internetdan qayta yuklanadi (${SIZE}).`)) return;
  fetching = true;
  $('#off-bar').value = 0;
  drawOffline('Model yuklanmoqda…');
  let text;
  try {
    if (offline.installed) await uninstall();
    await install(p => { $('#off-bar').value = p; $('#off-result').textContent = `Model yuklanmoqda… ${Math.floor(p * 100)}%`; });
    text = offline.note;
  } catch (e) { console.warn(e); text = e.message; }
  fetching = false;
  drawOffline(text);
};
$('#off-clear').onclick = async () => {
  if (!confirm('Offline AI modeli va u yasagan ovozlar shu qurilmadan o‘chiriladi. Kitoblar va tarjimalar qoladi.')) return;
  try {
    player.stop();
    await uninstall();
    await removeOfflineAudio();
    drawOffline('Xotira tozalandi.');
  } catch (e) { console.warn(e); drawOffline('Xotira tozalanmadi. Qayta urinib ko‘ring.'); }
};

/* ---------- Umumiy ---------- */

$$('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
$$('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d) d.close(); }));
$('#add').onclick = () => $('#file').click();
$('#file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) addFiles(f); };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (!book && e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });

function route() {
  $$('dialog[open]').forEach(d => d.close());
  const id = location.hash.match(/^#\/b\/(\w+)/)?.[1];
  return id ? openBook(id) : showHome();
}
addEventListener('hashchange', route);
history.scrollRestoration = 'manual';
setSize(+localStorage.getItem('size') || 19);
setTheme(root.dataset.theme, false);
setMode(mode);
route();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
