// Offline AI: Gapiring Edge v2 ovozi. Model bir marta yuklanadi, matn va ovoz qurilmadan chiqmaydi.
// Gapiring by Gapi, an adaptation of Kyutai Pocket TTS (CC BY 4.0).
import { splitText } from './vendor/gapiring/text.js';
import { spoken } from './matn.js';

// Aniq versiya: saqlangan fayllar boshqa versiya bilan aralashmaydi
const REV = '71708521a1abf11c7c7f207c38b91a5235c0e35f';
const BASE = `https://huggingface.co/islomov/gapi-uz-gapiring-v2/resolve/${REV}/edge/`;
const FILES = { 'flow_lm_main_int8.onnx': 76290641, 'mimi_decoder_int8.onnx': 22599552, 'flow_lm_flow_int8.onnx': 10048804, 'text_conditioner_int8.onnx': 8274203,
  'voices/f1.bin': 266240, 'voices/m1.bin': 266240, 'tokenizer.json': 130097, 'bundle.json': 10703 };
const TOTAL = Object.values(FILES).reduce((a, b) => a + b);
export const SIZE = `${Math.round(TOTAL / 1e6)} MB`;
const IDLE = 5 * 60000; // shuncha vaqt ishlatilmasa, operativ xotira bo'shatiladi

let opening;
function store(mode, fn) {
  opening ||= new Promise((res, rej) => {
    const r = indexedDB.open('kitobxon-gapiring', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result);
    r.onerror = () => { opening = null; rej(r.error); };
  });
  return opening.then(db => new Promise((res, rej) => {
    const tx = db.transaction('files', mode), q = fn(tx.objectStore('files'));
    tx.oncomplete = () => res(q.result);
    tx.onerror = tx.onabort = () => rej(tx.error || new Error('IndexedDB'));
  }));
}

export const offline = { installed: false, note: '', get pace() { return +localStorage.getItem('gap-pace') || 0; } };
// Safari uzoq ochilmagan sayt xotirasini o'chirishi mumkin, shuning uchun har ochilishda tekshiriladi
export const check = () => store('readonly', s => s.getAllKeys())
  .then(keys => { offline.installed = Object.keys(FILES).every(f => keys.includes(`${REV}/${f}`)); }, () => {})
  .then(() => offline.installed);

/* ---------- Modelni yuklash ---------- */

const watchers = new Set();
let getting;
async function getFiles() {
  const out = new Map(), missing = [];
  for (const [name, size] of Object.entries(FILES)) {
    const b = await store('readonly', s => s.get(`${REV}/${name}`)).catch(() => null);
    if (b?.size === size) out.set(name, b); else missing.push(name);
  }
  if (!missing.length) { offline.installed = true; return out; }
  offline.installed = false;
  const need = missing.reduce((s, n) => s + FILES[n], 0);
  const e = await navigator.storage?.estimate?.().catch(() => null);
  if (e?.quota && e.quota - e.usage < need * 1.1) throw new Error(`Qurilmada joy yetmaydi: model uchun ${SIZE} kerak.`);
  navigator.storage?.persist?.().catch(() => {});
  let done = TOTAL - need, kept = true;
  for (const name of missing) {
    const b = await download(name, got => watchers.forEach(f => f((done + got) / TOTAL)));
    done += FILES[name];
    out.set(name, b);
    await store('readwrite', s => s.put(b, `${REV}/${name}`)).catch(err => { console.warn(err); kept = false; });
  }
  offline.installed = kept;
  offline.note = kept ? '' : 'Model qurilmaga saqlanmadi, joy yetmagan bo‘lishi mumkin. Keyingi safar qayta yuklanadi.';
  return out;
}

async function download(name, step) {
  const net = () => new Error('Model yuklanmadi: internet uzildi. Qayta urinib ko‘ring.');
  const r = await fetch(BASE + name, { cache: 'no-store' }).catch(() => { throw net(); });
  if (!r.ok) throw new Error(`Model serveri javob bermadi (${r.status}). Birozdan keyin urinib ko‘ring.`);
  const parts = [], reader = r.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw net(); });
    if (done) break;
    parts.push(value);
    got += value.length;
    step(got);
  }
  if (got !== FILES[name]) throw net();
  return new Blob(parts);
}

// onStep: 0..1 ulush
export async function install(onStep) {
  if (onStep) watchers.add(onStep);
  try { return await (getting ||= getFiles().finally(() => { getting = null; })); } finally { watchers.delete(onStep); }
}

export async function uninstall() {
  shut();
  await store('readwrite', s => s.clear());
  offline.installed = false;
  localStorage.removeItem('gap-pace');
}

/* ---------- Ovoz ---------- */

let worker, starting, idle, ids = 0;
const jobs = new Map();

function shut(error = new DOMException('', 'AbortError')) {
  clearTimeout(idle);
  worker?.terminate();
  worker = starting = null;
  for (const j of jobs.values()) j.rej(error);
  jobs.clear();
}

function ask(msg, signal) {
  signal?.throwIfAborted();
  clearTimeout(idle);
  return new Promise((res, rej) => {
    const id = ++ids, w = worker;
    const stop = () => { jobs.delete(id); w.postMessage({ t: 'stop', id }); rej(signal.reason); rest(); };
    const off = f => v => { signal?.removeEventListener('abort', stop); f(v); };
    jobs.set(id, { res: off(res), rej: off(rej) });
    signal?.addEventListener('abort', stop, { once: true });
    w.postMessage({ ...msg, id });
  });
}
const rest = () => { clearTimeout(idle); if (!jobs.size) idle = setTimeout(shut, IDLE); };

// onStage: 'Model yuklanmoqda… 40%' kabi yozuvlar
function start(onStage) {
  return starting ||= (async () => {
    const files = await install(p => onStage(`Model yuklanmoqda… ${Math.floor(p * 100)}%`));
    onStage('Model ishga tushmoqda…');
    const w = worker = new Worker('gapiring-worker.js', { type: 'module' });
    w.onmessage = ({ data: m }) => {
      const j = jobs.get(m.id);
      jobs.delete(m.id);
      if (m.error) j?.rej(new Error(`Offline AI: ${m.error}`)); else j?.res(m);
      rest();
    };
    w.onerror = e => { console.warn(e); if (worker === w) shut(new Error('Offline AI ishga tushmadi. Sahifani yangilab, qayta urinib ko‘ring.')); };
    await ask({ t: 'load', files, threads: self.crossOriginIsolated ? 2 : 1 });
  })().catch(e => { shut(e); throw e; });
}

// Xatboshi parchalari. Birinchisi qisqa: ovoz tezroq boshlanadi
export function pieces(text) {
  const t = spoken(text), all = splitText(t, 120, 340), first = t.length > 200 && all.length > 1 ? all[0] : '';
  return [...(first ? [first] : []), ...splitText(first ? all.slice(1).join(' ') : t, 280, 340)].filter(p => /[\p{L}]/u.test(p));
}

// voice: gap-m1 | gap-f1, style: "narrator/book" kabi, rest: oxiridagi jimlik (s)
export async function speakOffline(text, voice, style, rest, signal, onStage) {
  await start(onStage);
  signal.throwIfAborted();
  const [role, manner] = style.split('/');
  const r = await ask({ t: 'say', text, voice: voice.slice(4), role, manner, rest }, signal);
  if (text.length > 60) localStorage.setItem('gap-pace', r.pace.toFixed(2));
  return { blob: r.blob, sec: r.sec };
}
