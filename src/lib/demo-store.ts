import { createApp } from "@shared/app";
import { builtin } from "@shared/plugins/index";
import { root } from "./root";
import { demoData } from "@shared/seed";
import { MemoryStore } from "@shared/store";

/* Demo mode: the same app core as the server, saved in this browser. */

type Data = MemoryStore["data"];
const KEY = "data-v2";

const open = () =>
  new Promise<IDBDatabase>((ok, fail) => {
    const r = indexedDB.open("plenary-demo", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
async function kv<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise((ok, fail) => {
      const t = db.transaction("kv", mode);
      const r = run(t.objectStore("kv"));
      t.oncomplete = () => ok(r.result as T);
      t.onerror = t.onabort = () => fail(t.error);
    });
  } finally {
    db.close();
  }
}

const fresh = (): Data => Object.fromEntries(Object.entries(demoData()).map(([c, rows]) => [c, Object.fromEntries(rows.map((r) => [r.id, r]))]));
const store = new MemoryStore({}, (data) => kv("readwrite", (s) => s.put(data, KEY)));
const app = createApp({ store, mode: "demo", plugins: builtin });
let token = localStorage.getItem("plenary-demo-token");

async function call(method: string, path: string, body: unknown) {
  // Read before every request, so two open tabs stay in step.
  let data = await kv<Data | undefined>("readonly", (s) => s.get(KEY));
  if (!data) {
    data = fresh();
    await kv("readwrite", (s) => s.put(data, KEY));
  }
  store.data = data;
  const res = await app.handle({ method, path, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)), token });
  if (res.setToken !== undefined) {
    token = res.setToken;
    if (token) localStorage.setItem("plenary-demo-token", token);
    else localStorage.removeItem("plenary-demo-token");
  }
  return { status: res.status, body: JSON.parse(JSON.stringify(res.body ?? null)) as unknown };
}

let queue: Promise<unknown> = Promise.resolve();
export function demoRequest(method: string, path: string, body?: unknown): ReturnType<typeof call> {
  const next = queue.then(async () => (navigator.locks ? await navigator.locks.request("plenary-demo", () => call(method, path, body)) : call(method, path, body)));
  queue = next.catch(() => undefined);
  return next;
}
export async function resetDemo() {
  await kv("readwrite", (s) => s.delete(KEY));
  localStorage.removeItem("plenary-demo-token");
  location.assign(`${root}/`);
}
