// Matnni ovozga tayyorlaydi: kirill lotinga, raqam, sana, vaqt va belgilar so'zga aylanadi.
const ONES = ['nol', 'bir', 'ikki', 'uch', "to'rt", 'besh', 'olti', 'yetti', 'sakkiz', "to'qqiz"];
const TENS = ['', "o'n", 'yigirma', "o'ttiz", 'qirq', 'ellik', 'oltmish', 'yetmish', 'sakson', "to'qson"];
const BIG = ['', 'ming', 'million', 'milliard', 'trillion'];
const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

export function number(digits) {
  digits = String(digits);
  if (digits.length > 15 || /^0\d/.test(digits)) return [...digits].map(d => ONES[d]).join(' '); // 007, uzun kodlar
  const n = +digits, out = [];
  if (n < 10) return ONES[n];
  if (n === 100) return 'yuz';
  if (n === 1000) return 'ming';
  for (let p = 4; p >= 0; p--) {
    const t = Math.floor(n / 1000 ** p) % 1000;
    if (!t) continue;
    if (t >= 100) out.push(ONES[Math.floor(t / 100)], 'yuz');
    if (Math.floor(t / 10) % 10) out.push(TENS[Math.floor(t / 10) % 10]);
    if (t % 10) out.push(ONES[t % 10]);
    if (p) out.push(BIG[p]);
  }
  return out.join(' ');
}
export const ordinal = n => { const w = number(n); return w + (/[aeiou]$/.test(w) ? 'nchi' : 'inchi'); };

// Kelishik qo'shimchasi songa yopishadi: 10 ga -> o'nga, 40 ga -> qirqqa
const CASE = "(?:gacha|ga|dan|dagi|da|ning|ni|tadan|tasi|tani|taga|tacha|ta|lab|dek)";
function join(word, end) {
  if (!end) return word;
  if (/^g/.test(end) && /q$/.test(word)) end = 'q' + end.slice(1);
  if (/^g/.test(end) && /k$/.test(word)) end = 'k' + end.slice(1);
  if (/^ta/.test(end) && /(^| )bir$/.test(word)) word = word.slice(0, -1) + 't';
  return word + end;
}

function decimal(a, b) {
  if (b === '5' && a !== '0') return number(a) + ' yarim';
  const part = { 1: "o'ndan", 2: 'yuzdan', 3: 'mingdan' }[b.length];
  return `${number(a)} butun ${part ? `${part} ${number(String(+b))}` : number(b)}`;
}

function roman(s) {
  const V = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  if (!/^(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/.test(s)) return 0;
  return [...s].reduce((n, c, i) => n + (V[c] < (V[s[i + 1]] || 0) ? -V[c] : V[c]), 0);
}

const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ч: 'ch', ш: 'sh', щ: 'sh', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: "o'", ғ: "g'", қ: 'q', ҳ: 'h' };
export function latin(text) {
  if (!/[Ѐ-ӿ]/.test(text)) return text;
  return text.replace(/[Ѐ-ӿ]/g, (c, i) => {
    const l = c.toLowerCase(), before = (text[i - 1] || '').toLowerCase(), after = (text[i + 1] || '').toLowerCase();
    let r = CYR[l];
    if (l === 'е') r = !/[\p{L}]/u.test(before) || /[аеёиоуўэюяыъь]/.test(before) ? 'ye' : 'e';
    if (l === 'ц') r = /[аеёиоуўэюя]/.test(before) ? 'ts' : 's';
    if (l === 'ъ') r = /[еёюя]/.test(after) ? '' : "'";
    if (r === undefined) return c;
    if (c === l) return r;
    return /[Ѐ-ӿ]/.test(text[i + 1] || '') && text[i + 1] !== after ? r.toUpperCase() : r.charAt(0).toUpperCase() + r.slice(1);
  });
}

const N = '(?<![\\d.,])(\\d+)(?![.,]?\\d)';
const NOUN = '(?:asr|bob|qism|jild|jahon|kitob|sinf|fasl|parda|ko\'rinish|bo\'lim|tom|kurs|s\'yezd)';
const UNIT = { km: 'kilometr', kg: 'kilogramm', sm: 'santimetr', mm: 'millimetr', m: 'metr', g: 'gramm', l: 'litr' };
const MONEY = { $: 'dollar', '€': 'yevro', '£': 'funt', '₽': 'rubl' };

export function spoken(text) {
  let t = latin(text).normalize('NFC').replace(/[ʻʼ‘’′ʹ`´]/g, "'").replace(/[   ]/g, ' ').replace(/­/g, '');
  t = t.replace(/\[\d+\]/g, ''); // izoh raqami
  const go = (re, f) => { t = t.replace(re, f); };

  // Rim raqamlari: XIX asr, II bob, Lui XIV
  go(new RegExp(`\\b([IVXLC]+)(?:-| )(?=${NOUN})`, 'gi'), (m, r) => r === r.toUpperCase() && roman(r) ? ordinal(roman(r)) + ' ' : m);
  go(/(?<=\p{Lu}[\p{Ll}']+ )([IVX]{2,}(?![\p{L}\d'-])|[IV](?![\p{L}\d'.-]))/gu, (m, r) => roman(r) ? ordinal(roman(r)) : m);

  // Telefon, mingliklar ajratilgan son
  go(/\+\d[\d ()-]{7,}\d/g, m => 'plyus ' + m.match(/\d+/g).map(number).join(', '));
  go(/(?<![\d.,])\d{1,3}(?:[ ,]\d{3})+(?![\d]|[.,]\d)/g, m => m.replace(/[ ,]/g, ''));
  go(/(?<![\d.,])\d{1,3}(?:\.\d{3}){2,}(?![\d]|[.,]\d)/g, m => m.replace(/\./g, ''));

  // Sana va vaqt
  go(/(?<![\d.])(\d{1,2})[./](\d{1,2})[./](\d{4})(?![\d.]\d)(?: (?=(?:da|dan|gacha)\b))?/g, (m, d, mo, y) => +d && d < 32 && MONTHS[mo - 1] ? `${ordinal(y)} yil ${ordinal(+d)} ${MONTHS[mo - 1]}` : m);
  go(new RegExp(`(?<![\\d:])([01]?\\d|2[0-3]):([0-5]\\d)(?![\\d:])(?:[- ]?(${CASE})(?![\\p{L}']))?`, 'gu'), (m, h, mi, e) => join(number(+h) + (+mi ? ' ' + (mi < 10 ? 'nol ' : '') + number(+mi) : ''), e));
  go(new RegExp(`${N} (?=(?:${MONTHS.join('|')})(?:${CASE}|ning|lik)?(?![\\p{L}']))`, 'giu'), (m, d) => +d && d < 32 ? ordinal(d) + ' ' : m);
  go(/(?<![\d.,])(1[1-9]\d\d|20\d\d) (?=yil(?!lik|lar (?:oldin|avval))(?![\p{L}']* (?:oldin|avval|muqaddam|davomida|ichida|keyin|o'tgach|o'tib)))/gu, (m, y) => ordinal(y) + ' ');

  // Pul, foiz, o'lchov
  const num = '\\d+(?:[.,]\\d+)?', scale = '(?: (?:ming|million|milliard|trillion|mln|mlrd))?';
  go(new RegExp(`([$€£₽]) ?(${num}${scale})`, 'g'), (m, c, n) => `${n} ${MONEY[c]}`);
  go(new RegExp(`(${num}${scale}) ?([$€£₽])`, 'g'), (m, n, c) => `${n} ${MONEY[c]}`);
  go(/ mln\b\.?/g, ' million');
  go(/ mlrd\b\.?/g, ' milliard');
  go(/(\d) ?%/g, '$1 foiz');
  go(/(\d) ?°C?(?![\p{L}])/gu, '$1 daraja');
  go(/(\d) ?(km|kg|sm|mm|m|g|l)(?![\p{L}\d'])/gu, (m, d, u) => `${d} ${UNIT[u]}`);
  go(/(?:№|#) ?(?=\d)/g, 'raqam ');
  go(/(?<=^|\s)[-−](?=\d)/gm, 'minus ');

  // Kasr: 1/2 -> ikkidan bir; 3,5 -> uch yarim
  go(/(?<![\d/])(\d{1,2})\/(\d{1,3})(?![\d/])/g, (m, a, b) => +a && +a < +b ? `${number(b)}dan ${number(a)}` : `${number(a)}, ${number(b)}`);
  go(new RegExp(`(?<![\\d.,])(\\d+)[.,](\\d{1,3})(?![\\d]|[.,]\\d)(?:[- ]?(${CASE})(?![\\p{L}']))?`, 'gu'), (m, a, b, e) => join(decimal(a, b), e));

  // Oraliq: 1941-1945-yillar, 3-5 kun
  go(/(?<![\d-])(\d+) ?[-–—] ?(\d+)(?:-(?=\p{L})|(?!\d|-\d))/gu, (m, a, b, i, all) => {
    const nth = m.endsWith('-') && !new RegExp(`^${CASE}(?![\\p{L}'])`, 'u').test(all.slice(i + m.length));
    if (nth) return `${ordinal(a)}, ${ordinal(b)} `;
    return a.length < 3 && b.length < 3 ? `${number(a)}-${number(b)}` : `${number(a)}, ${number(b)}`;
  });

  // 5-chi, 5-bob, 10 ga, 3 ta, oxirida oddiy sonlar
  go(/(\d+)-?(?:inchi|nchi|chi)(?![\p{L}'])/gu, (m, n) => ordinal(n));
  go(new RegExp(`(\\d+)(?:-| )?(${CASE})(?![\\p{L}'])`, 'gu'), (m, n, e) => join(number(n), e));
  go(/(\d+)-(?=\p{L})/gu, (m, n) => ordinal(n) + ' ');
  go(/(\p{L})?-?(\d+)(\p{L})?/gu, (m, a, n, b) => (a ? a + ' ' : '') + number(n) + (b ? ' ' + b : ''));

  go(/ ?& ?/g, ' va ');
  go(/[*_~|<>{}\\^=]+/g, ' ');
  go(/(?<=[\p{L}])\[|\](?=[\p{L}])/gu, ' ');
  go(/[[\]]/g, '');
  go(/[^\S\n]+/g, ' ');
  go(/(?<=^["“«]?|[.!?…]["”»]?\s+["“«]?)\p{Ll}/gu, c => c.toUpperCase());
  return t.trim();
}
