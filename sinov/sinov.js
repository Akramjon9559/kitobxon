// Gapiring Edge v2 uchun alohida sinov sahifasi. Asosiy ilovaning birorta moduli ishlatilmaydi.
import { splitText } from './vendor/gapiring/text.js';

const $ = s => document.querySelector(s);
const RATE = 24000, GAP = 0.25, AHEAD = 60; // oldindan ko'pi bilan shuncha soniya ovoz tayyorlanadi
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
$('#text').value = `Qishloqning chekkasida, eski tegirmon yonida bir keksa soatsoz yashardi. Uning hovlisida tong otishi bilan qushlar sayrar, kechqurun esa soatlarning chiqillashi ariq suvining shildirashiga qo'shilib ketardi.

Bir kuni eshik ohista taqilladi. Ostonada yelkasiga xurjun osgan o'n yoshlar chamasidagi bola turardi.

"Amaki, buvimning soati to'xtab qoldi," dedi u past ovozda. "Uni tuzatib bera olasizmi?"

Soatsoz ko'zoynagini taqib, soatni qo'liga oldi. Qopqog'i tirnalgan, mili egilgan, ammo ichidagi mayda g'ildiraklar hali ham yaltirab turardi. U uzoq tikilib turdi-da, jilmayib qo'ydi.

"Bu soatni men yasaganman, bolam. Qirq yil oldin, sening bobong uylanayotgan kuni. U menga to'lashga puli yo'qligini aytgan edi, men esa undan faqat bitta narsa so'ragandim: soat to'xtasa, uni albatta menga olib kelishsin."

Bola hayron bo'lib qaradi. Tashqarida shamol turdi, daraxt shoxlari derazaga urildi. Soatsoz chiroqni yaqinroq surib, ishga kirishdi. Oradan bir soatcha o'tgach, xonada yana bir tanish ovoz paydo bo'ldi: sekin, bir tekis, go'yo yurak urishidek.

"Mana, endi yana yuradi," dedi u. "Lekin buvingga ayt, uni har kuni kechqurun burab tursin. Soat ham odamga o'xshaydi, uni eslab turishsa, uzoq yashaydi."

Bola soatni ko'ksiga bosib, uyiga qarab yugurdi. Soatsoz esa eshik oldida uzoq turib qoldi. Qirq yil oldingi to'y, yosh do'stining kulgisi va o'sha kungi yomg'ir hidi birdan yodiga tushgan edi.`;

/* ---------- Natija ---------- */

const report = { qurilma: [], model: [], tezlik: [], eshitish: [] };
const say1 = n => n.toFixed(1), time = () => new Date().toLocaleTimeString('uz', { hour12: false });
function log(part, line) {
  report[part].push(line);
  $('#report').textContent = Object.entries(report).filter(([, l]) => l.length).map(([k, l]) => `[${k}]\n${l.join('\n')}`).join('\n\n');
}
const state = t => { $('#state').textContent = t; };
// Xotira yetmasa iPhone sahifani ogohlantirmay yopadi: qaysi bosqichda bo'lgani shu yerda qoladi
const stage = s => s ? localStorage.setItem('sinov-bosqich', s) : localStorage.removeItem('sinov-bosqich');

const THREADS = self.crossOriginIsolated ? 2 : 1;
const yes = b => b ? 'ha' : 'YO‘Q';
log('qurilma', navigator.userAgent);
log('qurilma', `yadrolar: ${navigator.hardwareConcurrency || '?'}, https: ${yes(isSecureContext)}, cross-origin isolated: ${yes(self.crossOriginIsolated)}`);
// 1 ta SIMD buyrug'i bor eng kichik modul
const SIMD = WebAssembly?.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
log('qurilma', `WebAssembly: ${yes(self.WebAssembly)}, SIMD: ${yes(SIMD)}, Media Session: ${yes('mediaSession' in navigator)}, audioSession: ${yes('audioSession' in navigator)}`);
navigator.storage?.estimate?.().then(e => log('qurilma', `brauzer xotirasi: ${Math.round(e.usage / 1e6)} MB band, ${Math.round(e.quota / 1e6)} MB gacha`));
const crashed = localStorage.getItem('sinov-bosqich');
if (crashed) { log('qurilma', `DIQQAT: oldingi safar sahifa shu bosqichda yopilgan: ${crashed}`); stage(); }
addEventListener('pagehide', () => stage());

// Sahifa qotishi: 100 ms taymer necha ms kechikdi
let lag = 0, tick = performance.now();
setInterval(() => { const t = performance.now(); if (!document.hidden) lag = Math.max(lag, t - tick - 100); tick = t; }, 100);
document.addEventListener('visibilitychange', () => { tick = performance.now(); if (run) log('eshitish', `${time()} ${document.hidden ? 'ekran yopildi yoki boshqa ilovaga o‘tildi' : 'sahifaga qaytildi'}`); });

/* ---------- Worker ---------- */

let loaded = false, busy = false, jobs = new Map(), ids = 0, run = null;
const worker = new Worker('worker.js', { type: 'module' });
worker.onerror = e => { state('Ovoz moduli ishga tushmadi.'); log('model', `worker xatosi: ${e.message || 'noma’lum'}`); };
worker.onmessage = ({ data: m }) => {
  if (m.t === 'progress') { $('#bar').value = m.got / m.total; state(`Model yuklanmoqda… ${Math.round(m.got / 1e6)} / ${Math.round(m.total / 1e6)} MB`); }
  else if (m.t === 'stage') { state(m.text); stage('model ishga tushishi'); }
  else if (m.t === 'loaded') {
    stage();
    loaded = true;
    $('#bar').hidden = true;
    state('Model tayyor.');
    log('model', `${m.net ? `${Math.round(m.net / 1e6)} MB internetdan` : 'keshdan'}: ${say1(m.filesMs / 1000)} s, ishga tushish: ${say1(m.initMs / 1000)} s, oqimlar: ${m.threads}, WASM xotirasi: ${m.heapMB} MB (chegara ${m.limitGB} GB)`);
    if (m.note) log('model', m.note);
    buttons();
  }
  else if (m.t === 'chunk') jobs.get(m.id)?.chunk?.(m.pcm);
  else if (m.t === 'done') { const j = jobs.get(m.id); jobs.delete(m.id); j?.res(m); }
  else if (m.t === 'cleared') { state('Model xotiradan o‘chirildi.'); log('model', 'kesh tozalandi'); }
  else if (m.t === 'error') {
    const j = jobs.get(m.id);
    jobs.delete(m.id);
    if (j) return j.rej(new Error(m.text));
    stage();
    state(m.text);
    log('model', `xato: ${m.text}`);
    $('#load').textContent = 'Modelni qayta yuklash';
    buttons();
  }
};
const make = (text, voice, manner, file, chunk) => new Promise((res, rej) => {
  const id = ++ids;
  jobs.set(id, { res, rej, chunk });
  worker.postMessage({ t: 'say', id, text, voice, manner, file });
});

function buttons() {
  $('#load').disabled = loaded || busy;
  $('#clear').disabled = busy || !!run;
  for (const s of ['#bench', '#live', '#files']) $(s).disabled = !loaded || busy || !!run;
  $('#pause').disabled = $('#stop').disabled = !run;
  $('#pause').textContent = run?.paused ? 'Davom etish' : 'Pauza';
}
const line = s => `${s.chars} harf -> ${say1(s.sec)} s ovoz, ${say1(s.genMs / 1000)} s da (${say1(s.sec * 1000 / s.genMs)}x), birinchi ovoz ${s.firstMs} ms, WASM ${s.heapMB} MB`;

$('#load').onclick = () => {
  $('#load').disabled = true;
  $('#bar').hidden = false;
  state('Model yuklanmoqda…');
  stage('model yuklanishi');
  navigator.storage?.persist?.().then(ok => log('qurilma', `doimiy saqlash: ${yes(ok)}`));
  worker.postMessage({ t: 'load', threads: THREADS });
};
// 2 oqim uchun sahifa service worker orqali "cross-origin isolated" bo'lishi kerak
$('#threads').value = THREADS;
$('#threads').onchange = async e => {
  const two = e.target.value === '2';
  try {
    if (two) { await navigator.serviceWorker.register('sw.js', { scope: './' }); await navigator.serviceWorker.ready; }
    else for (const r of await navigator.serviceWorker.getRegistrations()) if (r.scope.endsWith('/sinov/')) await r.unregister(); // asosiy ilovanikiga tegilmaydi
    location.reload();
  } catch { e.target.value = THREADS; state('Bu yerda 2 oqim yoqilmaydi: https kerak.'); }
};
$('#clear').onclick = () => worker.postMessage({ t: 'clear' });

$('#bench').onclick = async () => {
  const SHORT = 'Assalomu alaykum! Bugun siz bilan yangi kitobni boshlaymiz.';
  const LONG = splitText($('#text').value, 280, 340).reduce((a, b) => a.length >= b.length ? a : b, '') || SHORT;
  busy = true;
  buttons();
  stage('tezlik sinovi');
  lag = 0;
  try {
    const list = [['m1', 'book', SHORT], ['f1', 'book', SHORT], ['m1', 'book', LONG], ['f1', 'tale', LONG], ['m1', 'article', LONG]];
    for (const [i, [v, k, t]] of list.entries()) {
      state(`Ovoz tayyorlanmoqda… ${i + 1}/${list.length}`);
      const { stat } = await make(t, v, k, true);
      log('tezlik', `${v} ${k}: ${line(stat)}${stat.rms > 0.005 && stat.peak <= 2 ? '' : ' DIQQAT: ovoz buzuq'}`);
    }
    log('tezlik', `sahifa eng ko‘pi ${Math.round(lag)} ms qotdi`);
    state('Tezlik o‘lchandi.');
  } catch (e) { state(e.message); log('tezlik', `xato: ${e.message}`); }
  stage();
  busy = false;
  buttons();
};

/* ---------- Eshitish ---------- */

const audio = new Audio();
let ctx;
const wait = fn => new Promise(res => { const t = setInterval(() => { if (fn()) { clearInterval(t); res(); } }, 100); });

async function listen(mode) {
  const pieces = $('#text').value.split(/\n+/).flatMap(p => splitText(p, 280, 340));
  if (!pieces.length) return state('Matn yozing.');
  const me = run = { mode, paused: false, gaps: 0, gapSec: 0 }, t0 = performance.now();
  const voice = $('#voice').value, manner = $('#manner').value;
  if ('audioSession' in navigator) navigator.audioSession.type = 'playback'; // ovozsiz rejim tugmasi xalaqit bermasin
  const out = mode === 'live' ? liveOut(me) : fileOut(me);
  stage('eshitish');
  lag = 0;
  buttons();
  state('Ovoz tayyorlanmoqda…');
  log('eshitish', `${time()} boshlandi: ${mode === 'live' ? 'Darhol' : 'Navbat bilan'}, ${voice} ${manner}, ${pieces.length} parcha`);
  me.first = () => { state('Eshitilmoqda.'); log('eshitish', `bosilgandan birinchi ovozgacha ${Math.round(performance.now() - t0)} ms`); };
  try {
    for (const [i, p] of pieces.entries()) {
      await wait(() => run !== me || out.ahead() < AHEAD);
      if (run !== me) return;
      const { stat, bytes } = await make(p, voice, manner, mode === 'files', out.chunk);
      if (run !== me) return;
      out.piece(bytes, stat.sec + GAP);
      log('eshitish', `${time()} ${i + 1}/${pieces.length}${document.hidden ? ' (ekran yopiq)' : ''}: ${line(stat)}, zaxira ${Math.round(out.ahead())} s`);
    }
    me.all = true;
    await wait(() => run !== me || out.finished());
    if (run === me) finish('Tugadi.');
  } catch (e) { if (run === me) finish(e.message); }
}

function finish(text) {
  const me = run;
  if (!me) return;
  run = null;
  worker.postMessage({ t: 'stop' });
  for (const j of jobs.values()) j.rej(new Error('to‘xtatildi'));
  jobs.clear();
  me.close();
  stage();
  state(text);
  log('eshitish', `${time()} ${text} uzilishlar: ${me.gaps} ta, jami ${say1(me.gapSec)} s; sahifa eng ko‘pi ${Math.round(lag)} ms qotdi`);
  buttons();
}

// Web Audio: har 240 ms lik bo'lak kelishi bilan navbatga qo'yiladi
function liveOut(me) {
  ctx = new (self.AudioContext || self.webkitAudioContext)({ sampleRate: RATE });
  const c = ctx;
  c.resume();
  c.onstatechange = () => { if (run === me && !me.paused && c.state !== 'running') log('eshitish', `${time()} AudioContext: ${c.state}`); };
  let at = 0;
  me.toggle = () => me.paused ? c.suspend() : c.resume();
  me.close = () => c.close();
  return {
    chunk(pcm) {
      if (run !== me) return;
      const b = c.createBuffer(1, pcm.length, RATE), n = c.createBufferSource();
      b.copyToChannel(pcm, 0);
      n.buffer = b;
      n.connect(c.destination);
      if (!at) { me.first(); at = c.currentTime + 0.1; }
      else if (at < c.currentTime) { me.gaps++; me.gapSec += c.currentTime - at; at = c.currentTime + 0.1; }
      n.start(at);
      at += b.duration;
    },
    piece() { at += GAP; },
    ahead: () => at ? Math.max(0, at - c.currentTime) : 0,
    finished: () => c.currentTime >= at,
  };
}

// <audio>: har parcha alohida WAV. Ekran qulflanganda iPhone faqat shuni davom ettiradi
function fileOut(me) {
  const list = [];
  let playing = null, idle = 0, started = false;
  audio.src = SILENT; // ruxsat tugma bosilgan zahoti olinadi
  audio.play().catch(() => {});
  const next = () => {
    if (playing) URL.revokeObjectURL(playing.url);
    playing = list.shift() || null;
    if (!playing) { idle = performance.now(); return; }
    if (!started) { started = true; me.first(); } else if (idle) { me.gaps++; me.gapSec += (performance.now() - idle) / 1000; }
    idle = 0;
    audio.src = playing.url;
    if (!me.paused) audio.play().catch(e => log('eshitish', `${time()} o‘ynatilmadi: ${e.name}`));
  };
  audio.onended = () => { if (run === me && started) next(); };
  audio.onpause = () => { if (run === me && playing && !audio.ended && !me.paused) { me.paused = true; log('eshitish', `${time()} tashqaridan to‘xtatildi`); buttons(); } };
  me.toggle = () => me.paused ? audio.pause() : audio.play().catch(e => log('eshitish', `${time()} o‘ynatilmadi: ${e.name}`));
  me.close = () => { audio.onended = audio.onpause = null; audio.pause(); audio.removeAttribute('src'); for (const x of [playing, ...list]) if (x) URL.revokeObjectURL(x.url); };
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: 'Offline AI sinovi', artist: 'Kitobxon', artwork: [{ src: '../icon-512.png', sizes: '512x512', type: 'image/png' }] });
    for (const [k, want] of [['play', false], ['pause', true]]) navigator.mediaSession.setActionHandler(k, () => { if (run === me && me.paused !== want) toggle(); });
  }
  return {
    piece(bytes, sec) { list.push({ url: URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' })), sec }); if (!playing) next(); },
    ahead: () => list.reduce((s, x) => s + x.sec, 0) + (playing ? Math.max(0, playing.sec - audio.currentTime) : 0),
    finished: () => !playing && !list.length,
  };
}

function toggle() { run.paused = !run.paused; run.toggle(); buttons(); }
$('#live').onclick = () => listen('live');
$('#files').onclick = () => listen('files');
$('#pause').onclick = toggle;
$('#stop').onclick = () => finish('To‘xtatildi.');
$('#copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('#report').textContent); state('Natija nusxalandi.'); }
  catch { getSelection().selectAllChildren($('#report')); state('Belgilangan matnni qo‘lda nusxalang.'); }
};
