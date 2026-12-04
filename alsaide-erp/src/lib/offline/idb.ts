/** Tiny IndexedDB wrapper: a key/value store and the outbox of operations waiting for the network. */
const DB_NAME = 'alsaide-offline';
const DB_VERSION = 1;
let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { opening = null; reject(req.error); };
    });
  }
  return opening;
}

async function run<T>(store: 'kv' | 'outbox', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const kvGet = <T>(key: string) => run<T | undefined>('kv', 'readonly', (s) => s.get(key));
export const kvSet = (key: string, value: unknown) => run<IDBValidKey>('kv', 'readwrite', (s) => s.put(value, key));
export const kvDel = (key: string) => run<undefined>('kv', 'readwrite', (s) => s.delete(key));

export interface OutboxItem {
  id: string;
  userId: string;
  fn: string;
  args: Record<string, unknown>;
  label: string;
  createdAt: string;
  status: 'pending' | 'failed';
  error?: string;
  attempts: number;
}

export const outboxAll = () => run<OutboxItem[]>('outbox', 'readonly', (s) => s.getAll());
export const outboxPut = (item: OutboxItem) => run<IDBValidKey>('outbox', 'readwrite', (s) => s.put(item));
export const outboxDelete = (id: string) => run<undefined>('outbox', 'readwrite', (s) => s.delete(id));
