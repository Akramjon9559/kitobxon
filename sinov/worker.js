// Gapiring Edge v2 alohida oqimda ishlaydi: sahifa qotmaydi. Matn va ovoz qurilmadan chiqmaydi.
import { Gapiring, wav, SAMPLE_RATE } from './vendor/gapiring/index.js';

// Aniq versiya: keshdagi fayllar hech qachon boshqa versiya bilan aralashmaydi
const REV = '71708521a1abf11c7c7f207c38b91a5235c0e35f';
const BASE = `https://huggingface.co/islomov/gapi-uz-gapiring-v2/resolve/${REV}/edge/`;
const FILES = { 'flow_lm_main_int8.onnx': 76290641, 'mimi_decoder_int8.onnx': 22599552, 'flow_lm_flow_int8.onnx': 10048804, 'text_conditioner_int8.onnx': 8274203,
  'voices/f1.bin': 266240, 'voices/m1.bin': 266240, 'tokenizer.json': 130097, 'bundle.json': 10703 };
const TOTAL = Object.values(FILES).reduce((a, b) => a + b);

/* ---------- Model fayllari: IndexedDB ---------- */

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

async function download(name, before) {
  const r = await realFetch(BASE + name, { cache: 'no-store' });
  if (!r.ok) throw new Error(`Model fayli olinmadi: ${name} (HTTP ${r.status})`);
  const parts = [], reader = r.body.getReader();
  let got = 0, said = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (performance.now() - said > 150) { said = performance.now(); postMessage({ t: 'progress', got: before + got, total: TOTAL }); }
  }
  if (got !== FILES[name]) throw new Error(`Model fayli to‘liq kelmadi: ${name}`);
  return new Blob(parts);
}

// Kutubxona fayllarni fetch bilan so'raydi: u avval keshga qaraydi
const realFetch = self.fetch.bind(self);
const ready = new Map();
self.fetch = (url, init) => {
  const name = String(url).startsWith(BASE) ? String(url).slice(BASE.length) : '';
  if (!ready.has(name)) return realFetch(url, init);
  const b = ready.get(name);
  ready.delete(name);
  return Promise.resolve(new Response(b));
};

async function getFiles() {
  let done = 0, net = 0, note = '';
  for (const name of Object.keys(FILES)) {
    const key = `${REV}/${name}`;
    let b = await store('readonly', s => s.get(key)).catch(() => null);
    if (b?.size !== FILES[name]) {
      b = await download(name, done);
      net += b.size;
      await store('readwrite', s => s.put(b, key)).catch(e => { note = `Keshga yozilmadi (${e.name}): keyingi safar model qayta yuklanadi.`; });
    }
    ready.set(name, b);
    done += FILES[name];
    postMessage({ t: 'progress', got: done, total: TOTAL });
  }
  return { net, note };
}

/* ---------- WebAssembly xotirasi ---------- */

// Umumiy xotira 4 GB chegara bilan so'raladi, ba'zi iPhone'lar buni rad etadi: kichikroq chegara sinaladi
const Memory = WebAssembly.Memory;
let memory, limitGB = 0;
WebAssembly.Memory = function (d) {
  let last;
  for (const max of [d.maximum, 32768, 16384]) {
    if (max > d.maximum) continue;
    try { memory = new Memory({ ...d, maximum: max }); limitGB = max / 16384; return memory; } catch (e) { last = e; }
  }
  throw last;
};
WebAssembly.Memory.prototype = Memory.prototype;
const heapMB = () => memory ? Math.round(memory.buffer.byteLength / 1048576) : 0;

/* ---------- Buyruqlar ---------- */

let tts, loading, ctl = new AbortController(), queue = Promise.resolve();
const breathe = () => new Promise(r => setTimeout(r)); // busiz "to'xtat" xabari navbat kutib qoladi

async function load(threads) {
  if (tts) return;
  const t0 = performance.now();
  const info = await getFiles();
  const t1 = performance.now();
  postMessage({ t: 'stage', text: 'Model ishga tushmoqda…' });
  tts = await Gapiring.load({ model: 'edge', base: BASE, threads });
  postMessage({ t: 'loaded', threads, ...info, total: TOTAL, filesMs: Math.round(t1 - t0), initMs: Math.round(performance.now() - t1), heapMB: heapMB(), limitGB });
}

async function say({ id, text, voice, manner, file }, signal) {
  if (signal.aborted) return;
  const t0 = performance.now(), parts = [];
  let first = 0, n = 0, sum = 0, peak = 0;
  for await (const c of tts.stream(text, { voice, role: 'narrator', manner, signal, chunkFrames: file ? 12 : 3 })) {
    first ||= performance.now() - t0;
    n += c.length;
    for (const x of c) { sum += x * x; if (Math.abs(x) > peak) peak = Math.abs(x); }
    if (file) parts.push(c);
    await breathe();
    if (signal.aborted) return;
    if (!file) postMessage({ t: 'chunk', id, pcm: c }, [c.buffer]);
  }
  const stat = { chars: text.length, firstMs: Math.round(first), genMs: Math.round(performance.now() - t0), sec: n / SAMPLE_RATE, rms: Math.sqrt(sum / n), peak, heapMB: heapMB() };
  let bytes;
  if (file) {
    const all = new Float32Array(n + SAMPLE_RATE / 4); // oxirida chorak soniya jimlik
    let o = 0;
    for (const p of parts) { all.set(p, o); o += p.length; }
    bytes = wav(all);
  }
  postMessage({ t: 'done', id, stat, bytes }, bytes ? [bytes.buffer] : []);
}

onmessage = ({ data: m }) => {
  if (m.t === 'stop') { ctl.abort(); ctl = new AbortController(); return; }
  const fail = e => postMessage({ t: 'error', id: m.id, text: e.name === 'TypeError' && /fetch|load failed/i.test(e.message) ? 'Internet uzildi. Qayta urinib ko‘ring.' : String(e.message || e) });
  if (m.t === 'load') {
    loading ||= load(m.threads).catch(e => { loading = null; ready.clear(); fail(e); });
  } else if (m.t === 'clear') {
    store('readwrite', s => s.clear()).then(() => postMessage({ t: 'cleared' }), fail);
  } else if (m.t === 'say') {
    const { signal } = ctl;
    queue = queue.then(() => say(m, signal)).catch(fail);
  }
};
postMessage({ t: 'hello' });
