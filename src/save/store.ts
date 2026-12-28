import { migrateSave, repairSave } from './migrate';
import { SAVE_APP, SAVE_VERSION, type SaveData } from './schema';

/**
 * Local persistence for the save document.
 *
 * - Two slots (`<key>.a`, `<key>.b`) plus a pointer at `<key>`: each write goes to the slot not
 *   currently in use, then the pointer flips, so a crash mid-write never loses the last good save.
 *   Every slot carries a sequence number and a checksum; on load the newest valid slot wins and a
 *   damaged one falls back to the other.
 * - Debounced autosave (`save(data)`), immediate writes for critical moments
 *   (`save(data, true)`), and a flush when the page is hidden or closed.
 * - When storage is unavailable (private mode, quota, blocked) the game keeps running in memory
 *   and a warning is reported once; export still works.
 */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type SaveWarningCode = 'unavailable' | 'quota' | 'write-failed' | 'conflict' | 'recovered' | 'repaired' | 'corrupt' | 'newer-version';
export type SaveStatus = 'ready' | 'unsaved' | 'read-only' | 'blocked' | 'unavailable';

export interface SaveWarning {
  code: SaveWarningCode;
  message: string;
  detail?: string[];
}

export interface LoadResult {
  data: SaveData | null;
  /** Slot the data came from. */
  slot: 'a' | 'b' | null;
  /** The newest slot was unreadable and an older copy was used. */
  recovered: boolean;
  migratedFrom: number | null;
  repairs: string[];
  warnings: SaveWarning[];
}

export interface SaveStoreOptions {
  /** Storage backend; defaults to `localStorage` when usable. `null` = memory only. */
  storage?: StorageLike | null;
  /** Read the shared save without changing it while another document holds the write lock. */
  readOnly?: boolean;
  key?: string;
  /** Debounce for autosaves, ms. */
  debounceMs?: number;
  now?: () => number;
  onWarning?: (w: SaveWarning) => void;
  onStatus?: (status: SaveStatus) => void;
}

export const SAVE_KEY = 'pocketcosmos.save';
const HEADER = 'PCSAVE';

/** Reserve the shared save for this document before constructing the synchronous store. */
export function acquireSaveWriter(): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const locks = globalThis.navigator?.locks;
      if (!locks) {
        // Browsers without Web Locks retain the exact-slot conflict checks.
        resolve(true);
        return;
      }
      void locks.request(SAVE_KEY, { ifAvailable: true }, (lock) => {
        resolve(Boolean(lock));
        // Keep the lock through pagehide so the final synchronous save is still protected.
        if (lock) return new Promise<void>(() => {});
      }).catch(() => resolve(false));
    } catch {
      resolve(false);
    }
  });
}

/** cyrb53: a fast 53-bit string hash (hex), used as the slot checksum. */
export function checksum(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** Slot text: `PCSAVE <version> <seq> <checksum> <length>\n<json>`. */
export function encodeSlot(json: string, seq: number): string {
  return `${HEADER} ${SAVE_VERSION} ${seq} ${checksum(json)} ${json.length}\n${json}`;
}

export type SlotDecode = { ok: true; seq: number; json: string } | { ok: false; reason: string };

export function decodeSlot(text: string | null): SlotDecode {
  if (text === null) return { ok: false, reason: 'empty' };
  const nl = text.indexOf('\n');
  if (nl < 0) return { ok: false, reason: 'no-header' };
  const parts = text.slice(0, nl).split(' ');
  if (parts.length !== 5 || parts[0] !== HEADER) return { ok: false, reason: 'bad-header' };
  const seq = Number(parts[2]);
  const json = text.slice(nl + 1);
  if (!Number.isInteger(seq) || seq < 0) return { ok: false, reason: 'bad-seq' };
  if (json.length !== Number(parts[4])) return { ok: false, reason: 'truncated' };
  if (checksum(json) !== parts[3]) return { ok: false, reason: 'checksum' };
  return { ok: true, seq, json };
}

function defaultStorage(): StorageLike | null {
  try {
    const ls = (globalThis as { localStorage?: StorageLike }).localStorage;
    if (!ls) return null;
    // Quota can prevent writes while existing saves are still readable.
    ls.getItem(SAVE_KEY);
    return ls;
  } catch {
    return null;
  }
}

/** Parse, migrate and repair a save document. */
export function readSaveJson(json: string, now: number): { data: SaveData; migratedFrom: number | null; repairs: string[] } | { error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { error: 'bad-json' };
  }
  return readSaveDocument(parsed, now);
}

function readSaveDocument(parsed: unknown, now: number): ReturnType<typeof readSaveJson> {
  const migrated = migrateSave(parsed, now);
  if ('error' in migrated) return { error: migrated.error };
  const repaired = repairSave(migrated.data, now);
  if (!repaired) return { error: 'not-a-save' };
  return { data: repaired.data, migratedFrom: migrated.from === SAVE_VERSION ? null : migrated.from, repairs: repaired.repairs };
}

export type ImportResult = { ok: true; data: SaveData; migratedFrom: number | null; repairs: string[] } | { ok: false; error: 'bad-json' | 'checksum' | 'not-a-save' | 'newer-version' | string };

/** Export format: a small JSON envelope with a checksum over the save document. */
export function exportSaveText(data: SaveData, now = Date.now()): string {
  const json = JSON.stringify(data);
  return JSON.stringify({ app: SAVE_APP, kind: 'backup', version: SAVE_VERSION, exportedAt: now, sum: checksum(json), data }, null, 1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasSaveIdentity(doc: unknown): boolean {
  if (!isRecord(doc) || !Number.isInteger(doc.version)) return false;
  if (doc.version === 1) {
    // Prototype saves predate the app marker. Require the original layout before replacement.
    return (doc.app === undefined || doc.app === SAVE_APP)
      && Number.isFinite(doc.seed) && Number.isFinite(doc.stardust) && Number.isFinite(doc.discovered)
      && isRecord(doc.pods) && Array.isArray(doc.museum);
  }
  if (doc.app !== SAVE_APP) return false;
  if (doc.version !== SAVE_VERSION) return true; // Let the migrator report an unsupported version.
  // Repair damaged values after identifying the document. A truncated header can't replace a save.
  return 'masterSeed' in doc && 'balance' in doc && Array.isArray(doc.pods)
    && 'pending' in doc && Array.isArray(doc.collection) && Array.isArray(doc.history);
}

/** Read a backup (export envelope, a raw save document, or a copied storage slot). */
export function parseSaveText(text: string, now = Date.now()): ImportResult {
  let json = text.trim();
  if (json.startsWith(HEADER)) {
    const slot = decodeSlot(json);
    if (!slot.ok) return { ok: false, error: slot.reason === 'checksum' ? 'checksum' : 'not-a-save' };
    json = slot.json;
  }
  let doc: unknown;
  try {
    doc = JSON.parse(json);
  } catch {
    return { ok: false, error: 'bad-json' };
  }
  if (isRecord(doc) && doc.kind === 'backup') {
    if (doc.app !== SAVE_APP || !('data' in doc)) return { ok: false, error: 'not-a-save' };
    if (typeof doc.sum === 'string' && checksum(JSON.stringify(doc.data)) !== doc.sum) return { ok: false, error: 'checksum' };
    doc = doc.data;
  }
  if (!hasSaveIdentity(doc)) return { ok: false, error: 'not-a-save' };
  const r = readSaveDocument(doc, now);
  return 'error' in r ? { ok: false, error: r.error } : { ok: true, ...r };
}

export class SaveStore {
  readonly key: string;
  private storage: StorageLike | null;
  private readonly readOnly: boolean;
  private readonly onStatus?: (status: SaveStatus) => void;
  private readonly debounceMs: number;
  private readonly now: () => number;
  private readonly handlers = new Set<(w: SaveWarning) => void>();
  private readonly queued: SaveWarning[] = [];
  private slot: 'a' | 'b' | null = null;
  private seq = 0;
  // Compare both slot texts exactly, so a same-sequence replacement is detected too.
  private expectedSlots: { a: string | null; b: string | null } = { a: null, b: null };
  private dirty: SaveData | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Writes are suspended (e.g. a newer-version save is on disk; don't overwrite it). */
  private blocked = false;
  private warnedFailure = false;
  private detach: (() => void) | null = null;

  constructor(opts: SaveStoreOptions = {}) {
    this.key = opts.key ?? SAVE_KEY;
    this.storage = opts.storage === undefined ? defaultStorage() : opts.storage;
    this.readOnly = opts.readOnly ?? false;
    this.onStatus = opts.onStatus;
    this.debounceMs = opts.debounceMs ?? 1200;
    this.now = opts.now ?? (() => Date.now());
    if (opts.onWarning) this.handlers.add(opts.onWarning);
    if (!this.storage && opts.storage === undefined) {
      this.warn({ code: 'unavailable', message: '本地存储不可用，进度只保存在本次会话中' });
    }
  }

  /** A queued debounce is normal. Only a failed write needs the player's attention. */
  get status(): SaveStatus {
    if (this.readOnly) return 'read-only';
    if (!this.storage) return 'unavailable';
    if (this.blocked) return 'blocked';
    return this.dirty && this.warnedFailure ? 'unsaved' : 'ready';
  }

  get persistent(): boolean {
    return this.status === 'ready';
  }

  private reportStatus(): void {
    try {
      this.onStatus?.(this.status);
    } catch {
      // A UI failure must not interrupt a committed replacement before the game adopts it.
    }
  }

  private slotKey(s: 'a' | 'b'): string {
    return `${this.key}.${s}`;
  }

  /** Listen for warnings; warnings raised before anyone listened go to the first listener. */
  onWarning(handler: (w: SaveWarning) => void): () => void {
    this.handlers.add(handler);
    for (const w of this.queued.splice(0)) this.deliver(w);
    return () => this.handlers.delete(handler);
  }

  private deliver(w: SaveWarning): void {
    for (const h of this.handlers) {
      try {
        h(w);
      } catch {
        // a broken listener must not break saving
      }
    }
  }

  private warn(w: SaveWarning): void {
    if (this.handlers.size === 0) {
      console.warn(`[save] ${w.message}`, w.detail ?? '');
      this.queued.push(w);
      return;
    }
    this.deliver(w);
  }

  private get(key: string): string | null {
    try {
      return this.storage ? this.storage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  private readSlots(): { a: string | null; b: string | null } | null {
    if (!this.storage) return null;
    try {
      return {
        a: this.storage.getItem(this.slotKey('a')),
        b: this.storage.getItem(this.slotKey('b')),
      };
    } catch {
      return null;
    }
  }

  /** Check immediately before a mutation. localStorage has no atomic compare-and-swap. */
  private storageUnchanged(): boolean {
    const current = this.readSlots();
    if (!current) {
      if (!this.warnedFailure) {
        this.warnedFailure = true;
        this.warn({ code: 'write-failed', message: '无法检查本地存档，最新进度暂未保存' });
      }
      return false;
    }
    if (current.a === this.expectedSlots.a && current.b === this.expectedSlots.b) return true;
    this.blocked = true;
    this.warn({ code: 'conflict', message: '另一窗口已更新存档，请导出当前进度后重新加载' });
    return false;
  }

  /** Load the newest valid save (null data = no save yet). */
  load(): LoadResult {
    const res: LoadResult = { data: null, slot: null, recovered: false, migratedFrom: null, repairs: [], warnings: [] };
    if (!this.storage) return res;
    const now = this.now();
    let pointer: { slot?: string; seq?: number } = {};
    try {
      pointer = JSON.parse(this.get(this.key) ?? '{}') ?? {};
    } catch {
      pointer = {};
    }
    const current = this.readSlots();
    if (!current) {
      res.warnings.push({ code: 'unavailable', message: '本地存档读取失败' });
      this.reportAll(res.warnings);
      return res;
    }
    this.expectedSlots = current;
    const slots = (['a', 'b'] as const).map((s) => ({ s, text: current[s], dec: decodeSlot(current[s]) }));
    const valid = slots.filter((x) => x.dec.ok).sort((x, y) => (y.dec.ok ? y.dec.seq : 0) - (x.dec.ok ? x.dec.seq : 0));
    const anyStored = slots.some((x) => x.text !== null);
    const pointerSeq = typeof pointer.seq === 'number' && Number.isSafeInteger(pointer.seq) ? pointer.seq : 0;
    const newestSeq = Math.max(pointerSeq, ...slots.map((x) => (x.dec.ok ? x.dec.seq : 0)));
    for (const cand of valid) {
      if (!cand.dec.ok) continue;
      const r = readSaveJson(cand.dec.json, now);
      if ('error' in r) {
        if (r.error === 'newer-version') {
          this.blocked = true;
          res.warnings.push({ code: 'newer-version', message: '存档来自更新的版本，本次不会覆盖它' });
          this.reportAll(res.warnings);
          return res;
        }
        continue;
      }
      res.data = r.data;
      res.slot = cand.s;
      res.migratedFrom = r.migratedFrom;
      res.repairs = r.repairs;
      res.recovered = cand.dec.seq < newestSeq || cand !== valid[0];
      this.slot = cand.s;
      // Only the validated survivor has to be outranked. A corrupt
      // pointer (or the discarded slot) must not poison future writes.
      this.seq = cand.dec.seq;
      if (!Number.isSafeInteger(this.seq + 1)) {
        this.blocked = true;
        res.warnings.push({ code: 'corrupt', message: '存档序号异常，原数据已保留。请手动导出进度' });
      }
      break;
    }
    if (!res.data && anyStored) {
      const backedUp = this.backupCorrupt(slots.map((x) => x.text));
      if (!backedUp) this.blocked = true;
      res.warnings.push({ code: 'corrupt', message: backedUp
        ? '存档已损坏，已开始新的进度（原数据已备份）'
        : '存档已损坏，原数据仍保留。本次进度可手动导出' });
    } else if (res.recovered) {
      const backedUp = this.backupCorrupt(slots.filter((x) => x.s !== res.slot).map((x) => x.text));
      if (!backedUp) this.blocked = true;
      res.warnings.push({ code: 'recovered', message: backedUp
        ? '最新存档损坏，已从备份恢复'
        : '已恢复旧进度，损坏的存档仍保留。本次进度可手动导出', detail: slots.map((x) => `${x.s}: ${x.dec.ok ? 'ok' : x.dec.reason}`) });
    }
    if (res.repairs.length > 0) res.warnings.push({ code: 'repaired', message: '存档已自动修复', detail: res.repairs });
    this.reportAll(res.warnings);
    return res;
  }

  private reportAll(ws: SaveWarning[]): void {
    for (const w of ws) this.warn(w);
  }

  /** Keep unreadable slots aside instead of overwriting the only copy of someone's progress. */
  private backupCorrupt(texts: Array<string | null>): boolean {
    const kept = texts.filter((t): t is string => t !== null);
    return kept.length === 0 || this.write(`${this.key}.corrupt`, JSON.stringify({ at: this.now(), slots: kept }));
  }

  /** Queue an autosave (debounced), or write immediately for critical events. */
  save(data: SaveData, immediate = false): void {
    if (this.readOnly) return;
    this.dirty = data;
    if (immediate) {
      this.flush();
      return;
    }
    if (this.timer === null) {
      this.timer = setTimeout(() => this.flush(), this.debounceMs);
      // Never keep a Node process (tests, simulations) alive just for an autosave.
      (this.timer as { unref?: () => void }).unref?.();
    }
  }

  /** Write any queued save now. Returns false if it couldn't reach storage. */
  flush(): boolean {
    const saved = this.commit();
    this.reportStatus();
    return saved;
  }

  private commit(): boolean {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const data = this.dirty;
    if (!data) return true;
    if (!this.storage || this.readOnly || this.blocked || !this.storageUnchanged()) return false;
    if (!Number.isSafeInteger(this.seq + 1)) {
      this.blocked = true;
      this.warn({ code: 'corrupt', message: '存档序号异常，原数据已保留。请手动导出进度' });
      return false;
    }
    this.dirty = null;
    data.updatedAt = this.now();
    const json = JSON.stringify(data);
    const target: 'a' | 'b' = this.slot === 'a' ? 'b' : 'a';
    const seq = this.seq + 1;
    const text = encodeSlot(json, seq);
    if (!this.write(this.slotKey(target), text)) {
      this.dirty = data;
      if (!this.storageUnchanged()) return false;
      let retried = false;
      if (this.slot && this.expectedSlots[target] !== null) {
        // Free a stale slot only while a known-good copy remains in the other slot.
        try {
          this.storage.removeItem(this.slotKey(target));
          this.expectedSlots[target] = null;
        } catch {
          // The slot may still be replaceable.
        }
        if (!this.storageUnchanged()) return false;
        retried = this.write(this.slotKey(target), text);
      }
      if (!retried) {
        if (!this.warnedFailure) {
          this.warnedFailure = true;
          this.warn({ code: 'quota', message: '存储空间不足，最新进度暂未保存' });
        }
        return false;
      }
      this.dirty = null;
    }
    this.expectedSlots[target] = text;
    this.write(this.key, JSON.stringify({ slot: target, seq, v: SAVE_VERSION }));
    this.slot = target;
    this.seq = seq;
    this.warnedFailure = false;
    return true;
  }

  /** Commit a replacement before the game drops its current in-memory progress. */
  replace(data: SaveData, discardBackup = false): boolean {
    const previous = this.dirty;
    this.dirty = data;
    if (!this.commit()) {
      this.dirty = previous;
      if (!previous) this.warnedFailure = false;
      this.reportStatus();
      return false;
    }
    // Reset discards the old progress only after the fresh save is safely stored.
    if (discardBackup && this.slot && this.storage && this.storageUnchanged()) {
      const backup = this.slot === 'a' ? 'b' : 'a';
      try {
        this.storage.removeItem(this.slotKey(backup));
        this.expectedSlots[backup] = null;
      } catch {
        // The fresh slot is still valid.
      }
    }
    this.reportStatus();
    return true;
  }

  private write(key: string, value: string): boolean {
    if (this.readOnly) return false;
    try {
      this.storage!.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  /** Remove every stored copy (reset). */
  clear(): void {
    if (this.readOnly || (this.storage && (this.blocked || !this.storageUnchanged()))) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.dirty = null;
    this.slot = null;
    this.seq = 0;
    this.blocked = false;
    if (!this.storage) return;
    for (const k of [this.key, this.slotKey('a'), this.slotKey('b')]) {
      try {
        this.storage.removeItem(k);
        if (k === this.slotKey('a')) this.expectedSlots.a = null;
        if (k === this.slotKey('b')) this.expectedSlots.b = null;
      } catch {
        // Keep the expected contents for any slot that could not be cleared.
      }
    }
  }

  /** Ask the browser not to evict our storage (best effort). */
  async requestPersistence(): Promise<boolean> {
    try {
      const storage = (globalThis as { navigator?: { storage?: { persisted?: () => Promise<boolean>; persist?: () => Promise<boolean> } } }).navigator?.storage;
      if (!storage?.persist) return false;
      if (storage.persisted && (await storage.persisted())) return true;
      return await storage.persist();
    } catch {
      return false;
    }
  }

  /** Flush on pagehide / tab hidden. Returns a detach function. */
  attachLifecycle(): () => void {
    if (this.detach) return this.detach;
    const w = globalThis as { addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void };
    const d = (globalThis as { document?: { visibilityState?: string; addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void } }).document;
    if (!w.addEventListener) return () => {};
    const onHide = () => {
      this.flush();
    };
    const onVisibility = () => {
      if (d?.visibilityState === 'hidden') this.flush();
    };
    w.addEventListener('pagehide', onHide);
    d?.addEventListener?.('visibilitychange', onVisibility);
    this.detach = () => {
      w.removeEventListener?.('pagehide', onHide);
      d?.removeEventListener?.('visibilitychange', onVisibility);
      this.detach = null;
    };
    return this.detach;
  }
}

/** A Storage-like map in memory (tests, simulations, or as an explicit fallback). */
export class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  keys(): string[] {
    return [...this.map.keys()];
  }
}
