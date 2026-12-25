import type { Rec } from "./schema.js";

/**
 * Storage used by the app core. Records are JSON documents grouped into
 * collections. There are two implementations: Postgres (server/postgres.ts)
 * and the browser (src/lib/demo-store.ts).
 */
export interface Store {
  get<T extends Rec>(collection: string, id: string): Promise<T | null>;
  list<T extends Rec>(collection: string): Promise<T[]>;
  /** Records whose top-level `field` equals `value`. */
  find<T extends Rec>(collection: string, field: string, value: string): Promise<T[]>;
  put(collection: string, record: Rec): Promise<void>;
  putMany(collection: string, records: Rec[]): Promise<void>;
  delete(collection: string, id: string): Promise<void>;
  deleteWhere(collection: string, field: string, value: string): Promise<void>;
  /** Deletes every collection whose name starts with `prefix`. */
  clear(prefix: string): Promise<void>;
  /** Runs `fn` alone: writes are serialized and rolled back if it throws. */
  tx<T>(fn: (store: Store) => Promise<T>): Promise<T>;
}

type Data = Record<string, Record<string, Rec>>;

/** In-memory store with optional persistence, used by demo mode and tests. */
export class MemoryStore implements Store {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    public data: Data = {},
    private persist?: (data: Data) => Promise<void>,
  ) {}
  async get<T extends Rec>(c: string, id: string) {
    const r = this.data[c]?.[id];
    return r ? (structuredClone(r) as T) : null;
  }
  async list<T extends Rec>(c: string) {
    return structuredClone(Object.values(this.data[c] ?? {})) as T[];
  }
  async find<T extends Rec>(c: string, field: string, value: string) {
    return structuredClone(
      Object.values(this.data[c] ?? {}).filter((r) => String((r as unknown as Record<string, unknown>)[field]) === value),
    ) as T[];
  }
  async put(c: string, r: Rec) {
    (this.data[c] ??= {})[r.id] = structuredClone(r);
  }
  async putMany(c: string, rs: Rec[]) {
    for (const r of rs) await this.put(c, r);
  }
  async delete(c: string, id: string) {
    delete this.data[c]?.[id];
  }
  async deleteWhere(c: string, field: string, value: string) {
    for (const r of await this.find(c, field, value)) await this.delete(c, r.id);
  }
  async clear(prefix: string) {
    for (const c of Object.keys(this.data)) if (c.startsWith(prefix)) delete this.data[c];
  }
  tx<T>(fn: (s: Store) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      const before = structuredClone(this.data);
      try {
        const out = await fn(this);
        await this.persist?.(this.data);
        return out;
      } catch (e) {
        this.data = before;
        throw e;
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
