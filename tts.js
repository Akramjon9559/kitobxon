// O'zbekcha matnni Gemini ovoziga aylantiradi va MP3 qilib qaytaradi.
import { call, settings, TrError } from './translate.js';

// Birinchisining kunlik limiti tugasa, ikkinchisiga o'tiladi
const MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
const RATE = 24000, PART = 2600;
const LIMIT = () => new TrError('voice', 'Gemini ovoz limiti bugunga tugadi. Ovozlar ro‘yxatidan Offline AI’ni tanlang: u limitsiz ishlaydi.');
const spent = new Map(); // model -> limiti tugagan vaqt

/* ---------- Saqlash: alohida baza, kitoblar bazasiga tegmaydi ---------- */

let opening;
function store(mode, fn) {
  opening ||= new Promise((res, rej) => {
    const r = indexedDB.open('kitobxon-audio', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('audio');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return opening.then(db => new Promise((res, rej) => {
    const tx = db.transaction('audio', mode), q = fn(tx.objectStore('audio'));
    tx.oncomplete = () => res(q.result);
    tx.onerror = tx.onabort = () => rej(tx.error);
  }));
}
export const getAudio = key => store('readonly', s => s.get(key));
export const putAudio = (key, v) => store('readwrite', s => s.put(v, key));
export const removeAudio = id => store('readwrite', s => s.delete(IDBKeyRange.bound(id + '/', id + '/￿')));

// Offline AI yasagan ovozlar (kaliti: kitob/bob/gap-...)
export const removeOfflineAudio = async () => {
  const keys = (await store('readonly', s => s.getAllKeys())).filter(k => k.includes('/gap-'));
  if (keys.length) await store('readwrite', s => { for (const k of keys) s.delete(k); return {}; });
};

/* ---------- Azure: Madina va Sardor ---------- */

export const azure = {
  get key() { return localStorage.getItem('azure-key') || ''; },
  get region() { return localStorage.getItem('azure-region') || ''; },
  save(key, region) { localStorage.setItem('azure-key', key); localStorage.setItem('azure-region', region); },
  clear() { localStorage.removeItem('azure-key'); localStorage.removeItem('azure-region'); },
};

async function azureCall(path, { key, region }, init = {}) {
  let r;
  try {
    r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/${path}`, { ...init, headers: { 'Ocp-Apim-Subscription-Key': key, ...init.headers } });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new TrError('net', 'Azure’ga ulanib bo‘lmadi. Internetni va hududni tekshiring.');
  }
  if (r.ok) return r;
  if (r.status === 401) throw new TrError('key', 'Azure kaliti yoki hudud mos kelmadi. Sozlamalarda ikkalasini tekshiring.');
  if (r.status === 403) throw new TrError('other', 'Azure so‘rovni rad etdi: oylik bepul limit tugagan yoki resurs o‘chirilgan bo‘lishi mumkin.');
  if (r.status === 429) throw new TrError('quota', '', Math.min(60, +r.headers.get('retry-after') || 15) * 1000);
  if (r.status >= 500) throw new TrError('quota', '', 5000);
  throw new TrError('other', `Azure xatosi (${r.status}).`);
}

// Belgilar sarflanmaydi: faqat ovozlar ro'yxati so'raladi
export async function checkAzure(key, region) {
  if (!/^[a-z0-9]+$/.test(region)) throw new TrError('other', 'Hududni Azure’dagidek yozing, masalan: germanywestcentral.');
  const list = await (await azureCall('voices/list', { key, region })).json();
  if (!list.some(v => v.ShortName === 'uz-UZ-MadinaNeural')) throw new TrError('other', 'Bu hududda o‘zbekcha ovoz yo‘q. Boshqa hududda resurs oching.');
}

const xml = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
async function azureSpeak(text, voice, signal, onWait) {
  // Sarlavha keyingi gapga qo'shilib ketmasin
  const clean = text.replace(/([\p{L}\p{N}])(\n\n|$)/gu, '$1.$2'), out = [];
  for (const p of split(clean)) {
    for (let tries = 0; ; tries++) {
      try {
        const r = await azureCall('v1', azure, {
          method: 'POST', signal,
          headers: { 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3' },
          body: `<speak version='1.0' xml:lang='uz-UZ'><voice name='${voice}'>${xml(p)}</voice></speak>`,
        });
        const b = await r.blob();
        if (!b.size) throw new TrError('bad', 'Ovoz to‘liq kelmadi. Qayta urinib ko‘ring.');
        out.push(b);
        break;
      } catch (e) {
        if (signal.aborted || e.kind !== 'quota') throw e;
        if (tries >= 3) throw new TrError('other', 'Azure javob bermayapti: oylik bepul limit tugagan yoki server band. Birozdan keyin urinib ko‘ring.');
        onWait?.();
        await pause(e.wait, signal);
      }
    }
  }
  return new Blob(out, { type: 'audio/mpeg' });
}

/* ---------- Gemini ovozi ---------- */

// Uzun matn gap chegarasida bo'linadi
export function split(text, max = PART) {
  const out = [''];
  for (const s of text.match(/[^.!?…\n]+[.!?…"”»’)\]]*\s*|\s+|[.!?…]+/g) || [text]) {
    if (out.at(-1) && out.at(-1).length + s.length > max) out.push('');
    out[out.length - 1] += s;
  }
  return out.map(s => s.trim()).filter(Boolean);
}

function pcm(base64) {
  const raw = atob(base64), u = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) u[i] = raw.charCodeAt(i);
  let start = 0, end = u.length;
  if (raw.startsWith('RIFF')) {
    const v = new DataView(u.buffer);
    for (let p = 12; p + 8 <= u.length;) {
      const size = v.getUint32(p + 4, true);
      if (raw.substr(p, 4) === 'data') { start = p + 8; end = Math.min(u.length, start + size); break; }
      p += 8 + size + (size & 1);
    }
  }
  return new Int16Array(u.buffer.slice(start, end - ((end - start) & 1)));
}

async function request(text, voice, signal) {
  const free = MODELS.filter(m => !(Date.now() - spent.get(m) < 30 * 60000));
  if (!free.length) throw LIMIT();
  let last;
  for (const model of free) {
    try {
      const d = await call('interactions', settings.key, {
        model, store: false,
        input: [{ type: 'user_input', content: [{
          type: 'text', text: text.replace(/[<>]/g, ' '), // burchak qavs ovoz buyrug'i hisoblanadi
          annotations: [{ type: 'speech_metadata', style: 'Calm, warm audiobook narrator reading in Uzbek with clear native pronunciation, at an even, unhurried pace' }],
        }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice }] },
      }, signal);
      const data = (d.steps || []).filter(s => s.type === 'model_output').flatMap(s => s.content || []).filter(c => c.type === 'audio').at(-1)?.data;
      if (!data || (d.status && d.status !== 'completed')) throw new TrError('bad', 'Ovoz to‘liq kelmadi. Qayta urinib ko‘ring.');
      return pcm(data);
    } catch (e) {
      if (e.kind === 'day') spent.set(model, Date.now());
      else if (e.kind !== 'model') throw e;
      last = e;
    }
  }
  throw last.kind === 'day'
    ? LIMIT()
    : new TrError('other', 'Bu kalit uchun ovoz modeli ochiq emas.');
}

const pause = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('', 'AbortError')); }, { once: true });
});

export async function speak(text, voice, signal, onWait) {
  if (voice.startsWith('uz-UZ-')) return azureSpeak(text, voice, signal, onWait);
  const parts = [];
  for (const p of split(text)) {
    for (let tries = 0; ; tries++) {
      try { parts.push(await request(p, voice, signal)); break; } catch (e) {
        if (signal.aborted || tries >= 3 || (e.kind !== 'quota' && e.kind !== 'bad')) throw e.kind === 'quota' ? new TrError('other', 'Gemini ovoz limiti band. Birozdan keyin qayta urinib ko‘ring.') : e;
        if (e.kind === 'quota') { onWait?.(); await pause(e.wait + 500, signal); }
      }
    }
  }
  return mp3(parts);
}

async function mp3(parts) {
  const { Mp3Encoder } = await import('./vendor/lame.js');
  const enc = new Mp3Encoder(1, RATE, 48), out = [];
  let n = 0;
  for (const p of parts) for (let i = 0; i < p.length; i += 1152) {
    const b = enc.encodeBuffer(p.subarray(i, i + 1152));
    if (b.length) out.push(new Uint8Array(b));
    if (++n % 60 === 0) await new Promise(r => setTimeout(r)); // sahifa qotib qolmasin
  }
  const end = enc.flush();
  if (end.length) out.push(new Uint8Array(end));
  return new Blob(out, { type: 'audio/mpeg' });
}
