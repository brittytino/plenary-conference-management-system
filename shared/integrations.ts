import { seal, unseal } from "./crypto.js";
import { fieldsOf, infoOf, siteOnly, type Alert, type AlertPlugin, type AnalyticsPlugin, type CaptchaPlugin, type Email, type EmailPlugin, type Failure, type Kind, type MessagePlugin, type PaymentPlugin, type Plugin, type PluginField, type PluginInfo, type SigninPlugin, type TextMessage, type Tools, type Values } from "./plugins/index.js";
import type { Rec } from "./schema.js";
import { Scope } from "./scope.js";
import type { Store } from "./store.js";

/** Who an integration is for. "env" ones come from the server's settings file. */
export type Level = "conference" | "server" | "env";
/** A plugin with saved settings. The id is the plugin's id. */
interface Saved extends Rec {
  on: boolean;
  /** Email providers are tried from the lowest number up. */
  order: number;
  values: Values;
  sealed: string | null;
  has: string[];
}
interface Problem extends Rec {
  error: string;
}
export interface IntegrationView {
  plugin: string;
  level: Level;
  on: boolean;
  order: number;
  values: Values;
  /** Names of the secret fields that are filled in. */
  has: string[];
  problem: { text: string; at: string } | null;
}
export interface Integrations {
  plugins: PluginInfo[];
  list: IntegrationView[];
  /** False until the server has a SECRET_KEY to encrypt with. */
  canSave: boolean;
  /** Address of the site when the server knows it. Email and payments need it. */
  origin: string;
}
export interface Active<P extends Plugin = Plugin> {
  plugin: P;
  level: Level;
  order: number;
  read(): Promise<Values>;
}
interface PluginOf {
  email: EmailPlugin;
  message: MessagePlugin;
  payment: PaymentPlugin;
  signin: SigninPlugin;
  alert: AlertPlugin;
  captcha: CaptchaPlugin;
  analytics: AnalyticsPlugin;
}
export interface IntegrationDeps {
  plugins: Plugin[];
  /** Set up in the server's settings file, for every conference. */
  presets: { plugin: string; values: Values }[];
  tools?: Tools;
  secretKey?: string;
  demo: boolean;
  now: () => string;
}
export class FieldError extends Error {
  constructor(
    public key: string,
    message: string,
  ) {
    super(message);
  }
}

const NAMES = { conference: "integrations", server: "server_integrations" } as const;
const PROBLEMS = { conference: "integration_problems", server: "server_integration_problems" } as const;

export function createIntegrations(deps: IntegrationDeps) {
  const byId = new Map(deps.plugins.map((p) => [p.id, p]));
  const view = (all: Store, conf: string) => new Scope(all, conf);
  const label = (level: string, conf: string, id: string) => `${level === "server" ? "server" : conf}:${id}`;

  function fromRecord(r: Saved, level: "conference" | "server", conf: string): Active | null {
    const plugin = byId.get(r.id);
    if (!plugin) return null;
    return {
      plugin, level, order: r.order,
      async read() {
        if (!r.sealed) return r.values;
        if (!deps.secretKey) throw new Error("SECRET_KEY is missing on the server");
        const text = await unseal(r.sealed, deps.secretKey, label(level, conf, r.id)).catch(() => { throw new Error("The saved keys cannot be read because SECRET_KEY has changed. Enter them again."); });
        return { ...r.values, ...(JSON.parse(text) as Values) };
      },
    };
  }
  const env = (kind: Kind): Active[] => deps.presets.flatMap((x, i) => {
    const plugin = byId.get(x.plugin);
    return plugin?.kind === kind ? [{ plugin, level: "env" as const, order: i, read: () => Promise.resolve(x.values) }] : [];
  });
  async function at(all: Store, conf: string, level: "conference" | "server", kind: Kind) {
    const rows = await view(all, conf).list<Saved>(NAMES[level]);
    return rows.filter((r) => r.on).flatMap((r) => fromRecord(r, level, conf) ?? []).filter((a) => a.plugin.kind === kind).sort((a, b) => a.order - b.order);
  }

  /** What is in use for one conference. Nothing is in the demo, which has no server. */
  async function active<K extends Kind>(all: Store, conf: string, kind: K): Promise<Active<PluginOf[K]>[]> {
    if (deps.demo) return [];
    const [own, server] = await Promise.all([at(all, conf, "conference", kind), at(all, conf, "server", kind)]);
    const shared = [...server, ...env(kind).filter((e) => !server.some((s) => s.plugin.id === e.plugin.id))];
    // Email and messages fall through to the next provider and alerts go everywhere. For the rest, a conference's own setup replaces the server's.
    // Accounts belong to the whole server, so a single conference cannot decide who somebody is.
    if (kind === "signin") return shared as Active<PluginOf[K]>[];
    return (kind === "email" || kind === "message" || kind === "alert" ? [...own, ...shared] : own.length ? own : shared) as Active<PluginOf[K]>[];
  }
  /** One integration, also when it is switched off: a payment that has begun must still be checked. */
  async function find(all: Store, conf: string, level: Level, id: string): Promise<Active | null> {
    if (level === "env") return deps.presets.some((p) => p.plugin === id) ? env(byId.get(id)!.kind).find((e) => e.plugin.id === id) ?? null : null;
    const r = await view(all, conf).get<Saved>(NAMES[level], id);
    return r && fromRecord(r, level, conf);
  }

  const tools = () => {
    if (!deps.tools) throw new Error("This server cannot reach other services");
    return deps.tools;
  };
  /** Connects, runs, and hides the secrets if the service repeats them in an error. */
  async function connect<P extends Plugin, T>(a: Active<P>, run: (p: P, v: Values, t: Tools) => Promise<T>): Promise<T> {
    let v: Values = {};
    try {
      v = await a.read();
      return await run(a.plugin, v, tools());
    } catch (e) {
      throw new Error(hide(a.plugin, v, (e as Error).message));
    }
  }
  const hide = (p: Plugin, v: Values, text: string) => p.fields.filter((f) => f.secret).map((f) => String(v[f.key] ?? "")).filter((x) => x.length > 3).reduce((s, x) => s.replaceAll(x, "•••"), text).slice(0, 400);

  const mail = (a: Active<EmailPlugin>, emails: Email[]) => connect(a, async (p, v, t) =>
    ((await p.connect(v, t).send(emails)) ?? []).map((f): Failure => ({ ...f, error: hide(p, v, f.error) })));

  /** Remembers the last problem, so it shows on the settings screen, and clears it when things work again. */
  async function note(all: Store, conf: string, a: Active, error: string | null) {
    if (error) console.error(`${a.plugin.name}: ${error}`);
    if (a.level === "env") return;
    const s = view(all, conf), c = PROBLEMS[a.level];
    try {
      if (error) await s.put(c, { id: a.plugin.id, createdAt: deps.now(), error } as Problem);
      else if (await s.get(c, a.plugin.id)) await s.delete(c, a.plugin.id);
    } catch (e) {
      console.error(e);
    }
  }

  /**
   * Tries each email provider in turn until every email is sent. `server` leaves out
   * a conference's own providers, whose owners could read what goes through them.
   */
  async function sendMail(all: Store, conf: string, emails: Email[], server = false) {
    let left = emails;
    for (const a of await active(all, conf, "email")) {
      if (!left.length) return;
      if (server && a.level === "conference") continue;
      let failed: Failure[];
      try {
        failed = await mail(a, left);
      } catch (e) {
        failed = left.map((email) => ({ email, error: (e as Error).message }));
      }
      await note(all, conf, a, failed.length ? `${failed.length} of ${left.length} emails failed: ${failed[0]!.error}` : null);
      left = failed.map((f) => f.email);
    }
    if (left.length) console.error(`${left.length} emails were not sent by any provider${server ? ". Sign-in links need an email provider for every conference" : ""}`);
  }
  /** The same for messages to phones. */
  async function sendTexts(all: Store, conf: string, texts: TextMessage[]) {
    let left = texts;
    for (const a of await active(all, conf, "message")) {
      if (!left.length) return;
      const failed: TextMessage[] = [], queue = [...left];
      let error = "";
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
        for (let m = queue.shift(); m; m = queue.shift()) {
          const one = m;
          await connect(a, (p, v, t) => p.connect(v, t).send(one)).catch((e: Error) => { failed.push(one); error = e.message; });
        }
      }));
      await note(all, conf, a, failed.length ? `${failed.length} of ${left.length} messages failed: ${error}` : null);
      left = failed;
    }
    if (left.length) console.error(`${left.length} messages were not sent by any provider`);
  }
  async function alert(all: Store, conf: string, alerts: Alert[]) {
    await Promise.all((await active(all, conf, "alert")).map(async (a) => {
      const wanted = (await a.read().catch(() => ({}) as Values)).events as string[] | undefined;
      for (const x of alerts) {
        if (wanted && !wanted.includes(x.event)) continue;
        const problem = await connect(a, (p, v, t) => p.connect(v, t).send(x)).then(() => null, (e: Error) => e.message);
        await note(all, conf, a, problem);
      }
    }));
  }

  /* ---------- the settings screen ---------- */

  async function list(all: Store, conf: string, site: boolean): Promise<IntegrationView[]> {
    const s = view(all, conf);
    const [own, server, p1, p2] = await Promise.all([s.list<Saved>(NAMES.conference), s.list<Saved>(NAMES.server), s.list<Problem>(PROBLEMS.conference), s.list<Problem>(PROBLEMS.server)]);
    const show = (level: "conference" | "server", rows: Saved[], problems: Problem[]) => rows.filter((r) => byId.has(r.id)).map((r): IntegrationView => {
      const p = problems.find((x) => x.id === r.id), open = level === "conference" || site;
      return { plugin: r.id, level, on: r.on, order: r.order, values: open ? r.values : {}, has: open ? r.has : [], problem: p && open ? { text: p.error, at: p.createdAt } : null };
    });
    return [...show("conference", own, p1), ...show("server", server, p2), ...deps.presets.filter((x) => byId.has(x.plugin) && !server.some((r) => r.on && r.id === x.plugin)).map((x, i): IntegrationView => ({ plugin: x.plugin, level: "env", on: true, order: i, values: {}, has: [], problem: null }))].sort((a, b) => a.order - b.order);
  }

  function check(f: PluginField, raw: unknown): Values[string] | undefined {
    const fail = (m: string): never => { throw new FieldError(f.key, m); };
    if (f.type === "check") return raw === true;
    if (f.type === "checks") {
      const known = (f.options ?? []).map((o) => (typeof o === "string" ? o : o.value));
      return Array.isArray(raw) ? known.filter((k) => raw.includes(k)) : [];
    }
    const text = String(raw ?? "").trim();
    if (!text) return f.required ? fail("This field is required") : undefined;
    if (text.length > 5000) fail("This is too long");
    if (f.type !== "area" && /[\r\n]/.test(text)) fail("Use one line");
    if (f.type === "number") return Number.isFinite(Number(text)) && Number(text) >= 0 ? Number(text) : fail("Enter a number");
    if (f.type === "email" && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(text)) fail("Enter a valid email address");
    if (f.type === "select" && !(f.options ?? []).some((o) => (typeof o === "string" ? o : o.value) === text)) fail("Choose one from the list");
    if (f.type === "url") {
      let u: URL;
      try { u = new URL(text); } catch { return fail("Enter a full link starting with https://"); }
      if (u.protocol !== "https:" && (f.hosts?.length || u.protocol !== "http:")) fail("Enter a full link starting with https://");
      if (u.username || u.password) fail("Leave the user name and password out of the link");
      if (f.hosts?.length && (!f.hosts.includes(u.hostname) || u.port)) fail(`The link must start with https://${f.hosts[0]}/`);
    }
    if (f.pattern && !new RegExp(`^(?:${f.pattern})$`).test(text)) fail(f.message ?? "This does not look right");
    return text;
  }
  async function save(all: Store, conf: string, id: string, level: "conference" | "server", on: boolean, input: Record<string, unknown>) {
    const p = byId.get(id)!;
    const s = view(all, conf), old = await s.get<Saved>(NAMES[level], id);
    const values: Values = {}, secrets: Values = {}, fields = fieldsOf(p);
    for (const f of fields) if (!f.secret) { const v = check(f, input[f.key]); if (v !== undefined) values[f.key] = v; }
    const moved = old && fields.some((f) => !f.secret && f.target && old.values[f.key] !== values[f.key]);
    let kept: Values = {};
    if (old?.sealed && !deps.demo) kept = await fromRecord(old, level, conf)!.read().catch(() => ({}));
    for (const f of fields.filter((x) => x.secret)) {
      const typed = String(input[f.key] ?? "").trim();
      if (!typed && old?.has.includes(f.key)) {
        if (moved) throw new FieldError(f.key, "Enter this again, because the address it is sent to has changed");
        if (kept[f.key] !== undefined) { secrets[f.key] = kept[f.key]!; continue; }
        if (deps.demo) { secrets[f.key] = ""; continue; }
      }
      const v = check(f, typed);
      if (v !== undefined) secrets[f.key] = v;
    }
    const has = Object.keys(secrets);
    const order = old?.order ?? Math.max(0, ...(await s.list<Saved>(NAMES[level])).map((r) => r.order)) + 1;
    // The demo runs in a browser, so it never keeps a key that someone typed.
    const sealed = has.length && !deps.demo ? await seal(JSON.stringify(secrets), deps.secretKey!, label(level, conf, id)) : null;
    await s.put(NAMES[level], { id, createdAt: old?.createdAt ?? deps.now(), on, order, values, sealed, has } as Saved);
    await s.delete(PROBLEMS[level], id);
  }
  async function remove(all: Store, conf: string, id: string, level: "conference" | "server") {
    const s = view(all, conf);
    await Promise.all([s.delete(NAMES[level], id), s.delete(PROBLEMS[level], id)]);
  }
  async function first(all: Store, conf: string, id: string, level: "conference" | "server") {
    const s = view(all, conf), rows = await s.list<Saved>(NAMES[level]);
    const r = rows.find((x) => x.id === id);
    if (r) await s.put(NAMES[level], { ...r, order: Math.min(...rows.map((x) => x.order)) - 1 } as Saved);
  }

  return { byId, active, find, connect, mail, note, sendMail, sendTexts, alert, list, save, remove, first, siteOnly, info: deps.plugins.map(infoOf), canSave: deps.demo || Boolean(deps.secretKey), hasTools: Boolean(deps.tools) };
}
