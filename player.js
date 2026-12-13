// Bobni o'zbekcha ovozda ketma-ket o'qiydi. Matn 1-3 daqiqalik bo'laklarga bo'linadi,
// bittasi eshitilayotganda keyingi ikkitasi tayyorlanadi.
// Brauzerning o'zida o'zbekcha ovoz bo'lsa (Edge: Madina, Sardor), matn limitsiz, to'g'ridan-to'g'ri o'qiladi.
import { speak, split, azure, getAudio, putAudio } from './tts.js';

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
  let voice = 'Sulafat', speed = +localStorage.getItem('speed') || 1;

  // Brauzer ovozlari: spot - o'qilayotgan joy (xatboshi, uning parchasi, parchadagi harf)
  const synth = window.speechSynthesis;
  const AZURE = { 'uz-UZ-MadinaNeural': 'Madina', 'uz-UZ-SardorNeural': 'Sardor' };
  let voices = [], drawn = '', spot = null, utter = null, watch;
  const live = () => voices.find(v => v.voiceURI === voice);
  const hush = () => { clearTimeout(watch); utter = null; if (synth && (synth.speaking || synth.pending)) synth.cancel(); };
  function findVoices() {
    const list = (synth?.getVoices() || []).filter(v => /^uz/i.test(v.lang));
    const names = list.map(v => v.name).join(), cloud = azure.key && !/Madina/.test(names) ? Object.keys(AZURE) : []; // Edge'da bular bepul
    if (drawn === names + cloud) return;
    drawn = names + cloud;
    voices = list;
    $('#p-voice').querySelectorAll('[data-live]').forEach(o => o.remove());
    $('#p-voice').prepend(...voices.map(v => {
      const o = new Option(v.name.match(/Madina|Sardor/)?.[0] || v.name, v.voiceURI);
      o.dataset.live = '';
      return o;
    }), ...cloud.map(id => { const o = new Option(AZURE[id], id); o.dataset.live = ''; return o; }));
    if (!open) choose();
  }
  function choose() {
    const saved = localStorage.getItem('voice');
    voice = [...$('#p-voice').options].some(o => o.value === saved) ? saved : $('#p-voice').options[0].value;
    draw();
  }

  const status = t => { $('#p-status').textContent = t; };
  function draw() {
    $('#player').hidden = !open;
    document.documentElement.classList.toggle('listening', open);
    $('#p-play').setAttribute('aria-label', playing ? 'To‘xtatib turish' : 'Eshitish');
    $('#p-play path').setAttribute('d', playing ? 'M8 5v14M16 5v14' : 'M8 5l11 7-11 7z');
    $('#p-speed').textContent = speed.toLocaleString('uz') + '×';
    $('#p-voice').value = voice;
    const l = !!live();
    $('#p-back').textContent = l ? '«' : '−15';
    $('#p-fwd').textContent = l ? '»' : '+15';
    $('#p-back').setAttribute('aria-label', l ? 'Oldingi parcha' : '15 soniya orqaga');
    $('#p-fwd').setAttribute('aria-label', l ? 'Keyingi parcha' : '15 soniya oldinga');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }

  function begin() { // yangi bob yoki ovoz: eski so'rovlar bekor
    ctl?.abort();
    ctl = new AbortController();
    cache = new Map();
    groups = group(host.chapter().blocks);
    cur = spot = null;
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
    if (e.kind === 'voice' && $('#p-voice').options.length > 2) { // Gemini limiti tugadi: shu joydan limitsiz ovoz davom etadi
      const at = marked >= 0 ? marked : groups[g]?.[0] ?? host.here();
      const other = [...$('#p-voice').options].filter(o => 'live' in o.dataset);
      voice = (other.find(o => (o.text === 'Sardor') === (voice === 'Charon')) || other[0]).value;
      begin();
      return playFrom(at);
    }
    playing = false;
    status(e.name === 'NotAllowedError' ? 'Davom etish uchun eshitish tugmasini bosing.' : e.message || 'Ovoz chiqmadi.');
    draw();
  }

  // k - parcha raqami (manfiy bo'lsa oxirgisi), at - parchaning qaysi harfidan
  async function say(i, k = 0, at = 0) {
    const mine = ++session, { blocks, tr } = host.chapter();
    audio.pause();
    hush();
    playing = true;
    while (blocks[i]?.t === 'img') i++;
    if (i >= blocks.length) return nextChapter();
    spot = { i, k, at };
    marked = i;
    host.mark(i);
    draw();
    try {
      if (!tr[i]) { status('Tarjima kutilmoqda…'); await host.translated([i]); }
      if (mine !== session) return;
      if (!tr[i]) return say(i + 1);
      const ahead = [];
      for (let j = i + 1, n = 0; j < blocks.length && n < 3000; j++) if (blocks[j].t !== 'img') { ahead.push(j); n += blocks[j].x.length; }
      host.translated(ahead).catch(() => {}); // xato bo'lsa, navbati kelganda ko'rsatiladi
      const parts = split(tr[i], 350);
      spot.k = k = k < 0 ? parts.length - 1 : k;
      const text = parts[k]?.slice(at);
      if (!text?.trim()) return k + 1 < parts.length ? say(i, k + 1) : say(i + 1);
      await new Promise((res, rej) => {
        const u = utter = new SpeechSynthesisUtterance(text);
        u.voice = live();
        u.lang = u.voice?.lang.replace('_', '-') || 'uz-UZ';
        u.rate = speed;
        const fail = () => rej(new Error(navigator.onLine ? 'Ovoz chiqmadi. Eshitish tugmasini qayta bosing.' : 'Bu ovoz uchun internet kerak.'));
        watch = setTimeout(fail, 15000);
        u.onstart = () => { if (mine === session) { clearTimeout(watch); status(''); } };
        u.onboundary = e => { if (mine === session) spot.at = at + e.charIndex; };
        u.onend = res;
        u.onerror = fail;
        synth.speak(u);
      });
      if (mine === session) k + 1 < parts.length ? say(i, k + 1) : say(i + 1);
    } catch (e) {
      if (mine === session) { session++; hush(); broke(e); }
    }
  }

  async function advance() {
    if (g + 1 < groups.length) return play(g + 1);
    return nextChapter();
  }

  async function nextChapter() {
    const mine = ++session;
    status('Keyingi bob ochilmoqda…');
    const more = await host.next();
    if (mine !== session) return;
    if (!more) { playing = false; status('Kitob tugadi.'); draw(); return; }
    begin();
    if (live()) say(0); else play(0);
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
    if (live()) return say(i);
    hush();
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
      if (cur) audio.pause(); else if (live()) { session++; hush(); status(''); } else { session++; status(''); }
      draw();
    } else if (live() && spot) say(spot.i, spot.k, spot.at);
    else if (cur) {
      playing = true;
      draw();
      audio.play().catch(() => { playing = false; draw(); });
    } else { unlock(); playFrom(marked >= 0 ? marked : host.here()); }
  }

  // Telefonlar ovozni faqat tugma bosilgan zahoti boshlashga ruxsat beradi
  function unlock() { if (live()) return; cur = null; audio.src = SILENT; audio.play().catch(() => {}); }

  function skip(s) {
    if (live()) {
      if (!spot) return;
      if (s > 0) say(spot.i, spot.k + 1);
      else if (spot.k > 0) say(spot.i, spot.k - 1);
      else {
        const { blocks } = host.chapter();
        let i = spot.i - 1;
        while (i >= 0 && blocks[i].t === 'img') i--;
        if (i >= 0) say(i, -1); else say(spot.i);
      }
      return;
    }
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
    cur = spot = null;
    marked = -1;
    hush();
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
    if (live() && playing && spot) say(spot.i, spot.k, spot.at);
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
  findVoices();
  choose();
  synth?.addEventListener?.('voiceschanged', findVoices);
  addEventListener('pagehide', hush);
  // Azure kaliti o'zgarganda ro'yxat yangilanadi va Madina tanlanadi
  function refresh() {
    stop();
    localStorage.removeItem('voice');
    findVoices();
    choose();
  }
  return { start, stop, refresh, get open() { return open; } };
}
