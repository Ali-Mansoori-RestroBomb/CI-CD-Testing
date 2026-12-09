// Tiny promise-wrapped IndexedDB (no dependency). Stores:
//  - cache  : read-GET responses (key = request url)
//  - outbox : queued offline write ops (key = clientOpId)  [Slice C]
//  - meta   : misc (leases, cursors)                       [Slice C]
const DB_NAME = 'rb-offline';
const DB_VERSION = 1;
const STORES = ['cache', 'outbox', 'meta'];

let dbP = null;
function open() {
  if (dbP) return dbP;
  dbP = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      STORES.forEach((s) => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s); });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbP;
}

export async function idbSet(store, key, val) {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(val, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}
export async function idbGet(store, key) {
  const db = await open();
  return new Promise((res) => {
    const tx = db.transaction(store, 'readonly');
    const rq = tx.objectStore(store).get(key);
    rq.onsuccess = () => res(rq.result ?? null);
    rq.onerror = () => res(null);
  });
}
export async function idbDel(store, key) {
  const db = await open();
  return new Promise((res) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => res();
    tx.onerror = () => res();
  });
}
export async function idbAll(store) {
  const db = await open();
  return new Promise((res) => {
    const tx = db.transaction(store, 'readonly');
    const rq = tx.objectStore(store).getAll();
    rq.onsuccess = () => res(rq.result || []);
    rq.onerror = () => res([]);
  });
}
