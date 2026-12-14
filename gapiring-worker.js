// Gapiring Edge v2 alohida oqimda ishlaydi: sahifa qotmaydi. Bu yerdan tarmoqqa hech narsa ketmaydi.
import { Gapiring, SAMPLE_RATE } from './vendor/gapiring/index.js';
import { Mp3Encoder } from './vendor/lame.js';

// Umumiy xotira 4 GB chegara bilan so'raladi, ba'zi telefonlar buni rad etadi: kichikroq chegara sinaladi
const Memory = WebAssembly.Memory;
WebAssembly.Memory = function (d) {
  let last;
  for (const maximum of [d.maximum, 32768, 16384]) {
    if (maximum > d.maximum) continue;
    try { return new Memory({ ...d, maximum }); } catch (e) { last = e; }
  }
  throw last;
};
WebAssembly.Memory.prototype = Memory.prototype;

// Kutubxona model fayllarini shu manzildan so'raydi, ular esa sahifadan tayyor holda keladi
const BASE = 'https://model.invalid/';
const realFetch = self.fetch.bind(self);
let files = new Map();
self.fetch = (url, init) => {
  const f = String(url).startsWith(BASE) && files.get(String(url).slice(BASE.length));
  return f ? Promise.resolve(new Response(f)) : realFetch(url, init);
};

let tts, queue = Promise.resolve();
const running = new Map(); // id -> AbortController
const breathe = () => new Promise(r => setTimeout(r)); // busiz "to'xtat" xabari navbat kutib qoladi

async function load(m) {
  files = m.files;
  const open = threads => Gapiring.load({ model: 'edge', base: BASE, threads });
  try { tts = await open(m.threads); } catch (e) {
    if (m.threads < 2) throw e;
    tts = await open(1);
  }
  files = new Map();
}

async function say({ id, text, voice, role, manner, rest }) {
  const { signal } = running.get(id);
  if (signal.aborted) return;
  const t0 = performance.now(), enc = new Mp3Encoder(1, SAMPLE_RATE, 48), out = [];
  const push = b => { if (b.length) out.push(new Uint8Array(b)); };
  let n = 0;
  const write = pcm => {
    n += pcm.length;
    const s = Int16Array.from(pcm, x => Math.max(-1, Math.min(1, x)) * 32767);
    for (let i = 0; i < s.length; i += 1152) push(enc.encodeBuffer(s.subarray(i, i + 1152)));
  };
  for await (const c of tts.stream(text, { voice, role, manner, signal, chunkFrames: 12 })) {
    write(c);
    await breathe();
    if (signal.aborted) return;
  }
  if (!n) throw new Error('Ovoz chiqmadi.');
  const ms = performance.now() - t0, sec = n / SAMPLE_RATE;
  write(new Float32Array(Math.round(rest * SAMPLE_RATE)));
  push(enc.flush());
  postMessage({ id, blob: new Blob(out, { type: 'audio/mpeg' }), sec: sec + rest, pace: sec * 1000 / ms });
}

onmessage = ({ data: m }) => {
  if (m.t === 'stop') { running.get(m.id)?.abort(); return; }
  const fail = e => postMessage({ id: m.id, error: String(e?.message || e) });
  if (m.t === 'load') queue = load(m).then(() => postMessage({ id: m.id }), fail);
  else {
    running.set(m.id, new AbortController());
    queue = queue.then(() => say(m)).catch(fail).finally(() => running.delete(m.id));
  }
};
