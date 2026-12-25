import type { Rec } from "../shared/schema.js";
import type { Store } from "../shared/store.js";

/** The part of node-postgres and PGlite that we use. */
export interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: { data: unknown }[] }>;
  transaction<T>(fn: (q: Db["query"]) => Promise<T>): Promise<T>;
}

const SCHEMA = [
  `create table if not exists plenary_records (
     collection text not null, id text not null, data jsonb not null, primary key (collection, id))`,
  `create unique index if not exists plenary_user_email on plenary_records ((data->>'email')) where collection = 'users'`,
  `create unique index if not exists plenary_ticket_codes on plenary_records (collection, (data->>'code')) where collection like '%registrations'`,
  `create index if not exists plenary_user_id on plenary_records (collection, (data->>'userId'))`,
];
const LOCK = 7_536_201; // app-wide advisory lock: one write at a time

class Records implements Store {
  constructor(
    private q: Db["query"],
    private begin: Store["tx"],
  ) {}
  async get<T extends Rec>(c: string, id: string) {
    const r = await this.q("select data from plenary_records where collection = $1 and id = $2", [c, id]);
    return (r.rows[0]?.data ?? null) as T | null;
  }
  async list<T extends Rec>(c: string) {
    return (await this.q("select data from plenary_records where collection = $1 order by data->>'createdAt', id", [c])).rows.map((r) => r.data as T);
  }
  async find<T extends Rec>(c: string, field: string, value: string) {
    // `field` always comes from our own code; the check keeps it that way.
    if (!/^\w+$/.test(field)) throw new Error("Bad field name");
    const r = await this.q(`select data from plenary_records where collection = $1 and data->>'${field}' = $2 order by data->>'createdAt', id`, [c, value]);
    return r.rows.map((x) => x.data as T);
  }
  put(c: string, r: Rec) {
    return this.putMany(c, [r]);
  }
  async putMany(c: string, rs: Rec[]) {
    if (!rs.length) return;
    await this.q(
      `insert into plenary_records (collection, id, data)
       select $1, r->>'id', r from jsonb_array_elements($2::jsonb) r
       on conflict (collection, id) do update set data = excluded.data`,
      [c, JSON.stringify(rs).replaceAll("\\u0000", "")],
    );
  }
  async delete(c: string, id: string) {
    await this.q("delete from plenary_records where collection = $1 and id = $2", [c, id]);
  }
  async deleteWhere(c: string, field: string, value: string) {
    if (!/^\w+$/.test(field)) throw new Error("Bad field name");
    await this.q(`delete from plenary_records where collection = $1 and data->>'${field}' = $2`, [c, value]);
  }
  async clear(prefix: string) {
    if (!prefix) throw new Error("A prefix is needed");
    await this.q("delete from plenary_records where starts_with(collection, $1)", [prefix]);
  }
  tx<T>(fn: (s: Store) => Promise<T>) {
    return this.begin(fn);
  }
}

export async function postgresStore(db: Db): Promise<Store> {
  await db.transaction(async (q) => {
    await q("select pg_advisory_xact_lock($1)", [LOCK]);
    for (const sql of SCHEMA) await q(sql);
  });
  const begin: Store["tx"] = (fn) =>
    db.transaction(async (q) => {
      await q("select pg_advisory_xact_lock($1)", [LOCK]);
      const inner: Records = new Records(q, (f) => f(inner));
      return fn(inner);
    });
  return new Records((sql, params) => db.query(sql, params), begin);
}

/** `postgres://…` for a real server, or `pglite:./dir` for a local file database. */
export async function connect(url: string): Promise<Db> {
  if (url.startsWith("pglite:")) {
    const pkg = "@electric-sql/pglite"; // dev dependency, kept out of the deployed bundle
    const { PGlite } = (await import(pkg)) as typeof import("@electric-sql/pglite");
    const dir = url.slice(7);
    const db = await (dir && dir !== "memory" ? PGlite.create(dir) : PGlite.create());
    return {
      query: (sql, params) => db.query(sql, params),
      transaction: async (fn) => (await db.transaction((t) => fn((sql, params) => t.query(sql, params)))) as never,
    };
  }
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: url, max: process.env.VERCEL ? 3 : 10, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000 });
  pool.on("error", (e) => console.error("Postgres connection:", e.message));
  return {
    query: (sql, params) => pool.query(sql, params),
    async transaction(fn) {
      const client = await pool.connect();
      let last: Promise<unknown> = Promise.resolve();
      try {
        await client.query("begin");
        const out = await fn((sql, params) => {
          const run = last.then(() => client.query(sql, params)); // one connection runs one query at a time
          last = run.catch(() => undefined);
          return run;
        });
        await client.query("commit");
        client.release();
        return out;
      } catch (e) {
        await last;
        await client.query("rollback").then(() => client.release(), (err) => client.release(err));
        throw e;
      }
    },
  };
}
