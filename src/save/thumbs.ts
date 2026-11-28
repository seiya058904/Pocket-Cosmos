/**
 * Orb thumbnails (rendered images of museum bodies) in IndexedDB, keyed by body id. Falls back to
 * an in-memory map when IndexedDB is missing or fails (private mode, blocked storage), so callers
 * never need to care. Thumbnails are a cache: losing them only costs a re-render.
 */
export class ThumbStore {
  private readonly dbName: string;
  private readonly storeName: string;
  private db: Promise<IDBDatabase | null> | null = null;
  private readonly memory = new Map<string, Blob>();
  private fallback = false;

  constructor(dbName = 'pocketcosmos', storeName = 'thumbs') {
    this.dbName = dbName;
    this.storeName = storeName;
  }

  /** False when thumbnails only live in memory. */
  get persistent(): boolean {
    return !this.fallback;
  }

  private open(): Promise<IDBDatabase | null> {
    if (this.db) return this.db;
    this.db = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
        if (!idb) throw new Error('IndexedDB unavailable');
        const req = idb.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(this.storeName)) req.result.createObjectStore(this.storeName);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          this.fallback = true;
          resolve(null);
        };
        req.onblocked = () => {
          this.fallback = true;
          resolve(null);
        };
      } catch {
        this.fallback = true;
        resolve(null);
      }
    });
    return this.db;
  }

  private async run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    const db = await this.open();
    if (!db) return undefined;
    return new Promise<T | undefined>((resolve) => {
      try {
        const req = op(db.transaction(this.storeName, mode).objectStore(this.storeName));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  }

  async put(id: string, blob: Blob): Promise<void> {
    this.memory.set(id, blob);
    const ok = await this.run('readwrite', (s) => s.put(blob, id));
    if (ok !== undefined) this.memory.delete(id);
  }

  async get(id: string): Promise<Blob | null> {
    const mem = this.memory.get(id);
    if (mem) return mem;
    const v = await this.run<unknown>('readonly', (s) => s.get(id));
    return v instanceof Blob ? v : null;
  }

  async delete(id: string): Promise<void> {
    this.memory.delete(id);
    await this.run('readwrite', (s) => s.delete(id));
  }

  async clear(): Promise<void> {
    this.memory.clear();
    await this.run('readwrite', (s) => s.clear());
  }
}
