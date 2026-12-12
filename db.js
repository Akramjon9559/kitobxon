// IndexedDB: books (kartochka + joy), content (boblar), images, tr (tarjimalar)
const STORES = ['books', 'content', 'images', 'tr'];
let opening;

function open() {
  opening ||= new Promise((res, rej) => {
    const r = indexedDB.open('kitobxon', 1);
    r.onupgradeneeded = () => STORES.forEach(s => r.result.createObjectStore(s));
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return opening;
}

async function run(store, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => res(req?.result);
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
}

export const get = (s, k) => run(s, 'readonly', o => o.get(k));
export const all = s => run(s, 'readonly', o => o.getAll());
export const put = (s, k, v) => run(s, 'readwrite', o => o.put(v, k));

// Bir kitobga tegishli kalitlar "id/..." ko'rinishida
const range = id => IDBKeyRange.bound(id + '/', id + '/￿');
export async function entries(s, id) {
  const [keys, vals] = await Promise.all([
    run(s, 'readonly', o => o.getAllKeys(range(id))),
    run(s, 'readonly', o => o.getAll(range(id))),
  ]);
  return keys.map((k, i) => [k.slice(id.length + 1), vals[i]]);
}

// Kitob to'liq yoziladi yoki umuman yozilmaydi
export async function saveBook(card, chapters, images, tr = []) {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORES, 'readwrite');
    tx.objectStore('books').put(card, card.id);
    tx.objectStore('content').put(chapters, card.id);
    for (const [k, v] of images) tx.objectStore('images').put(v, `${card.id}/${k}`);
    for (const [k, v] of tr) tx.objectStore('tr').put(v, `${card.id}/${k}`);
    tx.oncomplete = () => res();
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
}

export async function removeBook(id) {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(STORES, 'readwrite');
    tx.objectStore('books').delete(id);
    tx.objectStore('content').delete(id);
    tx.objectStore('images').delete(range(id));
    tx.objectStore('tr').delete(range(id));
    tx.oncomplete = () => res();
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
}
