// The editor's browser database: autosaved drafts, and since version 2 the recent files.

import { t } from './i18n.ts';

export type StoreName = 'autosave' | 'recent';
const VERSION = 2;
const WAIT = 5000;

/** One connection per operation, closed after it, and closed at once when another tab wants to upgrade. An
 *  upgrade only adds stores: what is there stays. */
export function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('home-studio', VERSION);
    let gaveUp = false, timer: ReturnType<typeof setTimeout> | undefined;
    r.onupgradeneeded = () => {
      for (const name of ['autosave', 'recent'] satisfies StoreName[]) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name);
    };
    // another tab holds the old version open: wait a little, then say so (the upgrade goes through when it closes)
    r.onblocked = () => { timer ??= setTimeout(() => { gaveUp = true; reject(new Error(t('Close the other Home Studio tabs and try again.'))); }, WAIT); };
    r.onsuccess = () => {
      clearTimeout(timer);
      const db = r.result;
      db.onversionchange = () => db.close();
      if (gaveUp) db.close(); else resolve(db);
    };
    r.onerror = () => { clearTimeout(timer); reject(r.error); };
  });
}

export async function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(store, mode);
      const request = fn(transaction.objectStore(store));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error('Browser storage transaction aborted'));
    });
  } finally { db.close(); }
}
