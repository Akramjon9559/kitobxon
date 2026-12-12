// Bobni o'zbekcha ovozda ketma-ket o'qiydi. Matn 1-3 daqiqalik bo'laklarga bo'linadi,
// bittasi eshitilayotganda keyingi ikkitasi tayyorlanadi.
import { speak, getAudio, putAudio } from './tts.js';

const $ = s => document.querySelector(s);
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
const SPEEDS = [1, 1.25, 1.5, 1.75, 0.85];

// Bo'linish faqat inglizcha matnga bog'liq, shuning uchun saqlangan ovoz har safar mos tushadi
function group(blocks) {
  const out = [];
  let size = 0;
  blocks.forEach((b, i) => {
    if (b.t === 'img') return;
    const limit = out.length < 2 ? 700 : 2000; // bob boshida tezroq boshlansin
    if (!out.length || size + b.x.length > limit) { out.push([]); size = 0; }
    out.at(-1).push(i);
    size += b.x.length;
  });
  return out;
}

// host: chapter() -> { id, ch, title, book, blocks, tr }, translated(list) -> Promise,
//       next() -> Promise<bool>, mark(i), here() -> ko'rinib turgan xatboshi
export function createPlayer(host) {
  const audio = new Audio();
  audio.preload = 'auto';
  let open = false, playing = false, session = 0, ctl = null, groups = [], cur = null, g = 0, url = '', cache = new Map(), marked = -1;
  let voice = localStorage.getItem('voice') || 'Sulafat', speed = +localStorage.getItem('speed') || 1;

  const status = t => { $('#p-status').textContent = t; };
  function draw() {
    $('#player').hidden = !open;
    document.documentElement.classList.toggle('listening', open);
    $('#p-play').setAttribute('aria-label', playing ? 'To‘xtatib turish' : 'Eshitish');
    $('#p-play path').setAttribute('d', playing ? 'M8 5v14M16 5v14' : 'M8 5l11 7-11 7z');
    $('#p-speed').textContent = speed.toLocaleString('uz') + '×';
    $('#p-voice').value = voice;
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }

  function begin() { // yangi bob yoki ovoz: eski so'rovlar bekor
    ctl?.abort();
    ctl = new AbortController();
    cache = new Map();
    groups = group(host.chapter().blocks);
    cur = null;
  }

  function load(n) {
    if (!cache.has(n)) {
      const p = make(n, host.chapter(), ctl.signal);
      cache.set(n, p);
      p.catch(() => cache.delete(n));
    }
    return cache.get(n);
  }

  async function make(n, c, signal) {
    const key = `${c.id}/${c.ch}/${voice}/${n}`, who = voice;
    const saved = await getAudio(key);
    if (saved) return saved;
    await host.translated(groups[n]);
    signal.throwIfAborted();
    const list = groups[n].filter(i => c.tr[i]);
    if (!list.length) return null;
    const blob = await speak(list.map(i => c.tr[i]).join('\n\n'), who, signal, () => { if (!cur) status('Limitga yetildi, biroz kutilmoqda…'); });
    const item = { blob, list, sizes: list.map(i => c.tr[i].length + 15) };
    signal.throwIfAborted();
    await putAudio(key, item).catch(e => console.warn(e)); // joy yetmasa ham eshitilaveradi
    return item;
  }

  async function play(n, from = 0) { // from: 0..1 ulush yoki manfiy - oxiridan sekund
    const mine = ++session;
    g = n;
    cur = null;
    playing = true;
    audio.pause();
    status('Ovoz tayyorlanmoqda…');
    draw();
    try {
      const item = groups.length ? await load(n) : null;
      if (mine !== session) return;
      if (!item) return advance();
      URL.revokeObjectURL(url);
      audio.src = url = URL.createObjectURL(item.blob);
      audio.defaultPlaybackRate = audio.playbackRate = speed;
      if (from) {
        await new Promise((res, rej) => { audio.onloadedmetadata = res; audio.onerror = () => rej(new Error('Ovoz fayli ochilmadi.')); });
        if (mine !== session) return;
        audio.currentTime = from < 0 ? Math.max(0, audio.duration + from) : from * audio.duration;
      }
      cur = item;
      if (playing) await audio.play();
      if (mine !== session) return;
      status('');
      media();
      for (const k of [n + 1, n + 2]) if (k < groups.length) await load(k).catch(e => console.warn(e));
    } catch (e) {
      if (mine === session) broke(e);
    }
  }

  function broke(e) {
    if (e.name === 'AbortError') return;
    console.warn(e);
    playing = false;
    status(e.name === 'NotAllowedError' ? 'Davom etish uchun eshitish tugmasini bosing.' : e.message || 'Ovoz chiqmadi.');
    draw();
  }

  async function advance() {
    if (g + 1 < groups.length) return play(g + 1);
    const mine = ++session;
    status('Keyingi bob ochilmoqda…');
    const more = await host.next();
    if (mine !== session) return;
    if (!more) { playing = false; status('Kitob tugadi.'); draw(); return; }
    begin();
    play(0);
  }

  // Ovoz ichidagi xatboshi uzunligiga qarab taxminlanadi
  const total = item => item.sizes.reduce((s, n) => s + n, 0);
  audio.ontimeupdate = () => {
    if (!cur || !audio.duration) return;
    let left = audio.currentTime / audio.duration * total(cur), k = 0;
    while (k < cur.list.length - 1 && left >= cur.sizes[k]) left -= cur.sizes[k++];
    if (cur.list[k] !== marked) { marked = cur.list[k]; host.mark(marked); }
  };
  audio.onended = () => { if (cur) advance(); };
  // Qo'ng'iroq yoki quloqchin uzilishi kabi tashqi to'xtashlar
  audio.onpause = () => { if (cur && audio.paused && !audio.ended && playing) { playing = false; draw(); } };
  audio.onplay = () => { if (cur && !playing) { playing = true; draw(); } };

  async function playFrom(i) {
    const n = Math.max(0, groups.findIndex(l => l.at(-1) >= i));
    const mine = ++session;
    playing = true;
    status('Ovoz tayyorlanmoqda…');
    draw();
    let item;
    try { item = groups.length ? await load(n) : null; } catch (e) { if (mine === session) { g = n; marked = i; broke(e); } return; }
    if (mine !== session) return;
    const k = item ? item.list.findIndex(x => x >= i) : 0;
    play(n, k > 0 ? item.sizes.slice(0, k).reduce((s, x) => s + x, 0) / total(item) : 0);
  }

  function toggle() {
    if (playing) {
      playing = false;
      if (cur) audio.pause(); else { session++; status(''); }
      draw();
    } else if (cur) {
      playing = true;
      draw();
      audio.play().catch(() => { playing = false; draw(); });
    } else { unlock(); playFrom(marked >= 0 ? marked : host.here()); }
  }

  // Telefonlar ovozni faqat tugma bosilgan zahoti boshlashga ruxsat beradi
  function unlock() { cur = null; audio.src = SILENT; audio.play().catch(() => {}); }

  function skip(s) {
    if (!cur) return;
    const t = audio.currentTime + s;
    if (t < 0 && g > 0) play(g - 1, s);
    else if (t >= audio.duration) advance();
    else audio.currentTime = Math.max(0, t);
  }

  function media() {
    if (!('mediaSession' in navigator)) return;
    const c = host.chapter();
    navigator.mediaSession.metadata = new MediaMetadata({ title: c.title, artist: c.book, artwork: [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] });
    const on = { play: toggle, pause: toggle, seekbackward: () => skip(-15), seekforward: () => skip(15), previoustrack: () => skip(-15), nexttrack: () => skip(15) };
    for (const [k, f] of Object.entries(on)) try { navigator.mediaSession.setActionHandler(k, f); } catch { /* bu tugma qo'llanmaydi */ }
  }

  function start(i = host.here()) {
    if (!open) begin();
    open = true;
    marked = -1;
    unlock();
    playFrom(i);
  }

  function stop() {
    if (!open) return;
    session++;
    open = playing = false;
    ctl?.abort();
    cur = null;
    marked = -1;
    audio.pause();
    audio.removeAttribute('src');
    URL.revokeObjectURL(url);
    host.mark(-1);
    status('');
    draw();
  }

  $('#p-play').onclick = toggle;
  $('#p-back').onclick = () => skip(-15);
  $('#p-fwd').onclick = () => skip(15);
  $('#p-close').onclick = stop;
  $('#p-speed').onclick = () => {
    speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    audio.defaultPlaybackRate = audio.playbackRate = speed;
    localStorage.setItem('speed', speed);
    draw();
  };
  $('#p-voice').onchange = e => {
    voice = e.target.value;
    localStorage.setItem('voice', voice);
    const at = marked >= 0 ? marked : host.here();
    begin();
    unlock();
    playFrom(at);
  };
  draw();
  return { start, stop, get open() { return open; } };
}
