import { z } from "zod";
import { conferenceConfig } from "../conference.config.js";
import { hashPassword, newId, randomToken, safeEqual, sha256, ticketCode, verifyPassword } from "./crypto.js";
import { createIntegrations, FieldError, type Active, type Integrations } from "./integrations.js";
import { type Alert, type Email, type EmailPlugin, type PaymentPlugin, type Plugin, type TextMessage, type Tools, type Values } from "./plugins/index.js";
import { quote, saleState, toMinor } from "./pricing.js";
import { can, isStaff, ROLE_INFO, type Cap } from "./roles.js";
import * as S from "./schema.js";
import { MAIN, prefixOf, Scope } from "./scope.js";
import { sampleContent } from "./seed.js";
import { carryOver, starterSettings } from "./starter.js";
import type { Store } from "./store.js";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export interface Deps {
  store: Store;
  mode: "live" | "demo";
  /** Secret that authorizes creating the first organizer. */
  setupToken?: string;
  /** Trusted public address of the site, used in links. */
  origin?: string;
  /** Everything that can be connected, see shared/plugins. */
  plugins?: Plugin[];
  /** Plugins set up in the server's settings file, for every conference. */
  presets?: { plugin: string; values: Values }[];
  /** How plugins reach other services. */
  tools?: Tools;
  /** Encrypts the keys that administrators enter. */
  secretKey?: string;
  now?: () => Date;
  /** True on a long-running server, where emails can go out after the response. */
  background?: boolean;
}
export interface Request {
  method: string;
  path: string;
  body?: unknown;
  token?: string | null;
  ip?: string;
}
export interface Response {
  status: number;
  body: unknown;
  /** A new session token, or null to clear the current one. */
  setToken?: string | null;
}

interface Session extends S.Rec {
  userId: string;
  expiresAt: string;
}
interface Doc<T> extends S.Rec {
  value: T;
}
interface Payment extends S.Rec {
  conference: string;
  provider: string;
  level?: "conference" | "server" | "env";
  registrationId: string;
  minor: number;
  currency: string;
  url: string;
  paid: boolean;
}
/** Someone who is on their way to Google or another provider and back. The id is the hash of `state`. */
interface Signin extends S.Rec {
  /** Hash of a value only their browser has, so nobody can be signed in with someone else's link. */
  key: string;
  provider: string;
  verifier: string;
  nonce: string;
  conference: string;
  next: string;
  /** Set when a signed-in person adds a way to sign in. */
  link: string;
  /** Set when the provider gave no verified email, so the person must still enter one. */
  who?: { id: string; label: string };
  expiresAt: string;
}
interface StoredFile extends S.Rec {
  name: string;
  data: string;
}
/** Sent after the change is saved. */
interface Outbox {
  /** `account` marks links that open an account, which only the server's own provider may carry. */
  mail: { conf: string; account: boolean; email: Email }[];
  texts: { conf: string; text: TextMessage }[];
  alerts: { conf: string; alert: Alert }[];
}
interface Ctx {
  /** This conference. */
  s: Store;
  /** The whole server. */
  all: Store;
  body: unknown;
  params: string[];
  user: S.User | null;
  me: S.User;
  settings: S.Settings;
  conf: S.ConferenceRecord;
  /** Address of this conference: "" or "/e/slug". */
  base: string;
  tokenId: string | null;
  outbox: Outbox;
  /** Whether emails can go out for this conference. */
  canMail: () => Promise<boolean>;
  canText: () => Promise<boolean>;
  setToken?: string | null;
}
type Access = "public" | "user" | "site" | Cap;
interface Route {
  method: string;
  re: RegExp;
  access: Access;
  /** Runs outside the write lock because it waits for another service. */
  slow: boolean;
  run: (c: Ctx) => Promise<unknown>;
}

const SESSION_DAYS = 14;

export function createApp(deps: Deps) {
  const now = deps.now ?? (() => new Date());
  const stamp = () => now().toISOString();
  const hub = createIntegrations({ plugins: deps.plugins ?? [], presets: deps.presets ?? [], tools: deps.tools, secretKey: deps.secretKey, demo: deps.mode === "demo", now: stamp });
  const check = (all: Store, conf: string, kind: "email" | "message") => {
    let known: Promise<boolean> | undefined;
    return () => (known ??= deps.origin ? hub.active(all, conf, kind).then((x) => x.length > 0) : Promise.resolve(false));
  };
  const checks = (all: Store, conf: string) => ({ canMail: check(all, conf, "email"), canText: check(all, conf, "message") });
  const routes: Route[] = [];
  const on = (method: string, path: string, access: Access, run: Route["run"], slow = false) =>
    routes.push({ method, access, run, slow, re: new RegExp(`^${path.replace(/:\w+/g, "([\\w-]+)")}$`) });

  /* ---------- helpers ---------- */

  function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
    const r = schema.safeParse(body);
    if (r.success) return r.data;
    const fields: Record<string, string> = {};
    for (const i of r.error.issues) fields[i.path.join(".")] ??= i.message;
    const [key, message] = Object.entries(fields)[0] ?? ["", "Check the form"];
    throw new HttpError(422, key ? `${key.split(".")[0]}: ${message}` : message, fields);
  }
  const bad = (message: string, status = 409): never => {
    throw new HttpError(status, message);
  };
  async function need<T extends S.Rec>(s: Store, collection: string, id: string, what: string): Promise<T> {
    return (await s.get<T>(collection, id)) ?? bad(`${what} not found`, 404);
  }
  const strip = ({ passwordHash: _hash, phone: _phone, textOk: _ok, ...u }: S.User): S.PublicUser => u;
  /** "invited" marks an account whose owner has not chosen a password yet. */
  const hasPassword = (u: S.User) => Boolean(u.passwordHash && u.passwordHash !== "invited");
  /** What only the person themselves sees. */
  const self = (u: S.User): S.PublicUser => ({ ...strip(u), phone: u.phone, textOk: u.textOk, hasPassword: hasPassword(u) });
  const loadSettings = async (s: Store): Promise<S.Settings> => {
    const saved = (await s.get<Doc<Partial<S.Settings>>>("settings", "main"))?.value;
    return saved ? { ...starterSettings(), ...saved } : conferenceConfig; // older saves can lack newer settings
  };
  const pathOf = (x: S.ConferenceRecord) => (x.id === MAIN.id ? "" : `/e/${x.slug}`);
  const conferences = async (all: Store) => {
    const list = await all.list<S.ConferenceRecord>("conferences");
    return list.some((x) => x.id === MAIN.id) ? list : [MAIN, ...list];
  };
  const loadSite = async (all: Store): Promise<S.Site> => (await all.get<Doc<S.Site>>("site", "main"))?.value ?? { name: "Conferences", home: "conference" };
  async function summary(all: Store, x: S.ConferenceRecord, site: S.Site): Promise<S.ConferenceSummary> {
    const { name, edition, startDate, endDate, city, country, theme } = await loadSettings(new Scope(all, x.id));
    // With the list on the home page, the first conference moves to /e/main.
    return { id: x.id, path: pathOf(x) || (site.home === "directory" ? "/e/main" : "/"), name, edition, startDate, endDate, city, country, theme };
  }
  /** Conferences this person has joined, except `but`. */
  async function joined(all: Store, userId: string, but = "") {
    const list = (await conferences(all)).filter((x) => x.id !== but);
    const has = await Promise.all(list.map((x) => new Scope(all, x.id).get("members", userId)));
    return list.filter((_, i) => has[i]);
  }
  const log = (c: Ctx, text: string, actor = c.user?.name ?? "Visitor") =>
    c.s.put("activity", { id: newId(), createdAt: stamp(), actor, text } as S.Activity);

  const post = (c: Ctx, email: Email, account = false) => c.outbox.mail.push({ conf: c.conf.id, account, email });
  /** Tells the team's own tools, such as Slack or a webhook. */
  const event = (c: Ctx, name: string, text: string, link: string, data: Record<string, unknown>) =>
    c.outbox.alerts.push({ conf: c.conf.id, alert: { event: name, text, conference: c.settings.name, link: `${deps.origin ?? ""}${c.base}${link}`, at: stamp(), data } });

  /** In the dashboard, by email, and to the phones of people who asked for that. Returns the number of phones. */
  async function notify(c: Ctx, users: S.User[], title: string, body: string, link: string, text = true) {
    await c.s.putMany(
      "notifications",
      users.map((u) => ({ id: newId(), createdAt: stamp(), userId: u.id, title, body, link, read: false }) as S.Notification),
    );
    if (await c.canMail())
      for (const u of users)
        post(c, {
          to: u.email,
          replyTo: c.settings.contactEmail,
          subject: `${title} · ${c.settings.name}`,
          text: `Hello ${u.name},\n\n${body}\n\n${deps.origin}${c.base}${link}\n\n${c.settings.name}`,
        });
    const phones = text && (await c.canText()) ? users.filter((u) => u.phone && u.textOk) : [];
    for (const u of phones) c.outbox.texts.push({ conf: c.conf.id, text: { to: u.phone!, name: u.name, conference: c.settings.name, title, text: body, link: `${deps.origin}${c.base}${link}` } });
    return phones.length;
  }

  /** Fixed-window limit, committed on its own so failed attempts still count. */
  async function limit(key: string, max: number, minutes: number) {
    if (deps.mode === "demo") return;
    const id = await sha256(key);
    const blocked = await deps.store.tx(async (s) => {
      type L = S.Rec & { count: number; resetAt: string };
      const cur = await s.get<L>("limits", id);
      if (Math.random() < 0.01) for (const old of await s.list<L>("limits")) if (old.resetAt < stamp()) await s.delete("limits", old.id);
      const live = cur && cur.resetAt > stamp();
      const count = live ? cur.count + 1 : 1;
      const resetAt = live ? cur.resetAt : new Date(now().getTime() + minutes * 60_000).toISOString();
      await s.put("limits", { id, createdAt: stamp(), count, resetAt } as L);
      return count > max;
    });
    if (blocked) bad(`Too many attempts. Try again in ${minutes} minutes.`, 429);
  }

  async function startSession(c: Ctx, userId: string) {
    for (const old of await c.s.find<Session>("sessions_auth", "userId", userId))
      if (old.expiresAt < stamp()) await c.s.delete("sessions_auth", old.id);
    const token = randomToken();
    await c.s.put("sessions_auth", {
      id: await sha256(token),
      createdAt: stamp(),
      userId,
      expiresAt: new Date(now().getTime() + SESSION_DAYS * 864e5).toISOString(),
    } as Session);
    c.setToken = token;
  }

  const today = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, dateStyle: "short" }).format(now());
  const canSubmit = (st: S.Settings) => st.submissionsOpen && today(st.timezone) <= st.submissionDeadline;
  const isAuthor = (p: S.Submission, u: S.User) => p.ownerId === u.id || p.authors.some((a) => a.email === u.email);
  const num = (p: S.Submission) => `#${p.number}`;

  async function saveFile(s: Store, f: z.infer<typeof S.fileSchema>) {
    if (!f.data.startsWith("JVBERi") || !/^[A-Za-z0-9+/]+={0,2}$/.test(f.data)) bad("Upload a PDF file", 422);
    const id = newId();
    await s.put("files", { id, createdAt: stamp(), name: f.name.replace(/[^\w.\- ]+/g, "_"), data: f.data } as StoredFile);
    return id;
  }

  async function loadContent(s: Store): Promise<S.Content> {
    const lists = await Promise.all(S.CONTENT_NAMES.map((n) => s.list<S.Rec>(n)));
    const content = Object.fromEntries(S.CONTENT_NAMES.map((n, i) => [n, lists[i]])) as unknown as S.Content;
    const byOrder = (a: { order: number; createdAt: string }, b: { order: number; createdAt: string }) =>
      a.order - b.order || a.createdAt.localeCompare(b.createdAt);
    for (const n of ["speakers", "tickets", "sponsors", "committee", "faqs", "stays", "pages"] as const) (content[n] as S.Speaker[]).sort(byOrder);
    content.sessions.sort((a, b) => `${a.date}${a.start}${a.room}`.localeCompare(`${b.date}${b.start}${b.room}`));
    content.dates.sort((a, b) => a.date.localeCompare(b.date));
    content.announcements.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt.localeCompare(a.createdAt));
    if (content.tickets.some((t) => t.quantity > 0)) {
      const sold = (await s.list<S.Registration>("registrations")).filter((r) => r.status !== "cancelled");
      for (const t of content.tickets)
        t.remaining = t.quantity > 0 ? Math.max(0, t.quantity - sold.filter((r) => r.ticketId === t.id).length) : null;
    }
    return content;
  }

  /* ---------- site ---------- */

  on("GET", "/bootstrap", "public", async (c): Promise<S.Bootstrap> => {
    const on = <K extends "payment" | "signin" | "captcha" | "analytics">(kind: K) => hub.active(c.all, c.conf.id, kind);
    const [content, installed, site, list, emailEnabled, texting, payments, signin, captchas, analytics] = await Promise.all([loadContent(c.s), c.all.get("site", "installed"), loadSite(c.all), conferences(c.all), c.canMail(), c.canText(), on("payment"), on("signin"), on("captcha"), on("analytics")]);
    const captcha = captchas[0];
    const scheduleHidden = !c.settings.schedulePublished && !can(c.user?.role, "content");
    if (scheduleHidden) content.sessions = [];
    const papers = c.settings.papersPublished
      ? (await c.s.list<S.Submission>("submissions")).filter((p) => p.status === "accepted").sort((a, b) => a.number - b.number).map((p): S.PublicPaper => ({
          id: p.id, number: p.number, title: p.title, abstract: p.abstract, topic: p.topic, type: p.type, keywords: p.keywords,
          authors: p.authors.map(({ name, affiliation }) => ({ name, affiliation })), fileId: p.cameraReadyId,
        }))
      : [];
    return {
      settings: c.settings, content, papers, me: c.user && self(c.user), needsSetup: !installed, emailEnabled, texting, scheduleHidden, site: { ...site, listed: list.filter((x) => x.listed).length },
      payments: deps.origin ? payments.map(({ plugin: p }) => ({ id: p.id, label: p.label ?? p.name, currencies: p.currencies })) : [],
      signin: deps.origin ? await Promise.all(signin.map(async (a) => ({ id: a.plugin.id, label: String((await a.read().catch(() => ({}) as Values)).label || a.plugin.label || a.plugin.name) }))) : [],
      captcha: captcha ? { ...captcha.plugin.widget, siteKey: String((await captcha.read().catch(() => ({}) as Values)).siteKey ?? "") } : null,
      analytics: (await Promise.all(analytics.map(async (a) => a.read().then((v) => [{ id: a.plugin.id, ...a.plugin.script(v) }], () => [])))).flat(),
    };
  });

  on("POST", "/setup", "public", async (c) => {
    const b = parse(S.setupSchema, c.body);
    if (!deps.setupToken) bad("Set the SETUP_TOKEN environment variable, then redeploy", 403);
    if (!safeEqual(await sha256(b.token), await sha256(deps.setupToken!))) bad("That setup token is not correct", 403);
    if (await c.all.get("site", "installed")) bad("This site is already set up");
    const user = await createUser(c, b, "organizer", true);
    await c.all.put("site", { id: "installed", createdAt: stamp(), value: true } as Doc<boolean>);
    await c.all.put("conferences", { ...MAIN, createdAt: stamp() } as S.ConferenceRecord);
    const own = { ...(b.conference && { name: b.conference }), timezone: b.timezone, currency: b.currency };
    await c.s.put("settings", { id: "main", createdAt: stamp(), value: b.sample ? { ...conferenceConfig, ...(b.conference && { name: b.conference }) } : starterSettings({ ...own, contactEmail: b.email }, now()) } as Doc<S.Settings>);
    if (b.sample) for (const [n, rows] of Object.entries(sampleContent())) await c.s.putMany(n, rows);
    await startSession(c, user.id);
    return { ok: true };
  });

  on("POST", "/contact", "public", async (c) => {
    const b = parse(S.contactSchema, c.body);
    await c.s.put("messages", { ...b, id: newId(), createdAt: stamp(), status: "new" } as S.Message);
    event(c, "message.received", `New message from ${b.name}: ${b.subject}`, "/dashboard/messages", { name: b.name, email: b.email, subject: b.subject, message: b.body });
    if (await c.canMail())
      post(c, { to: c.settings.contactEmail, replyTo: b.email, subject: `Contact form: ${b.subject}`, text: `${b.name} <${b.email}>\n\n${b.body}` });
    return { ok: true };
  });

  on("GET", "/verify/:code", "public", async (c) => {
    const [r] = await c.s.find<S.Registration>("registrations", "code", c.params[0]!.toUpperCase());
    if (!r || r.status !== "confirmed") return { valid: false };
    const papers = r.checkedInAt ? (await c.s.find<S.Submission>("submissions", "ownerId", r.userId)).filter((p) => p.status === "accepted").map((p) => p.title) : [];
    return { valid: true, name: r.badgeName, affiliation: r.affiliation, attended: Boolean(r.checkedInAt), papers };
  });

  /* ---------- accounts ---------- */

  const setRole = (s: Store, id: string, role: S.Role) => s.put("members", { id, createdAt: stamp(), role } as S.Membership);
  async function createUser(c: Ctx, b: Omit<z.infer<typeof S.signupSchema>, "password"> & { password?: string }, role: S.Role, admin = false) {
    if ((await c.s.find("users", "email", b.email)).length) throw new HttpError(409, "An account with this email already exists. Sign in instead.");
    const user: S.User = {
      id: newId(),
      createdAt: stamp(),
      name: b.name,
      email: b.email,
      affiliation: b.affiliation,
      country: "",
      bio: "",
      expertise: [],
      role,
      admin,
      ...(b.password && { passwordHash: await hashPassword(b.password) }),
    };
    await c.s.put("users", user);
    await setRole(c.s, user.id, role);
    return user;
  }
  on("POST", "/auth/signup", "public", async (c) => {
    if (!(await c.all.get("site", "installed"))) bad("This site is not set up yet", 403);
    const user = await createUser(c, parse(S.signupSchema, c.body), "member");
    await log(c, "created an account", user.name);
    await startSession(c, user.id);
    return { ok: true };
  });
  on("POST", "/auth/login", "public", async (c) => {
    const b = parse(S.loginSchema, c.body);
    const [user] = await c.s.find<S.User>("users", "email", b.email);
    // Hash either way, so timing does not reveal which emails have accounts.
    const ok = user?.passwordHash ? await verifyPassword(b.password, user.passwordHash) : (await hashPassword(b.password), false);
    if (!ok) bad("The email or password is not correct", 401);
    await startSession(c, user!.id);
    return { ok: true };
  });
  on("POST", "/auth/demo/:role", "public", async (c) => {
    if (deps.mode !== "demo") bad("Not found", 404);
    const user = (await c.s.get<S.User>("users", `demo-${c.params[0]}`)) ?? bad("Not found", 404);
    await startSession(c, (user as S.User).id);
    return { ok: true };
  });
  on("POST", "/auth/logout", "public", async (c) => {
    if (c.tokenId) await c.s.delete("sessions_auth", c.tokenId);
    c.setToken = null;
    return { ok: true };
  });

  async function resetToken(s: Store, userId: string, hours: number) {
    const token = randomToken();
    await s.deleteWhere("resets", "userId", userId);
    await s.put("resets", {
      id: await sha256(token),
      createdAt: stamp(),
      userId,
      expiresAt: new Date(now().getTime() + hours * 36e5).toISOString(),
    } as Session);
    return token;
  }
  on("POST", "/auth/forgot", "public", async (c) => {
    if (!(await c.canMail())) bad("Password emails are not set up on this site. Contact the organizers for a reset link.");
    const [user] = await c.s.find<S.User>("users", "email", parse(S.forgotSchema, c.body).email);
    // The owner of a conference's email account could read the link, so it must not open other conferences too.
    if (user)
      post(c, {
        to: user.email,
        subject: `Reset your ${c.settings.name} password`,
        text: `Hello ${user.name},\n\nUse this link within 2 hours to choose a new password:\n${deps.origin}${c.base}/reset#${await resetToken(c.s, user.id, 2)}\n\nIf you did not ask for this, ignore this email.`,
      }, user.admin || (await joined(c.all, user.id, c.conf.id)).length > 0);
    return { ok: true };
  });
  on("POST", "/auth/reset", "public", async (c) => {
    const b = parse(S.resetSchema, c.body);
    const r = await c.s.get<Session>("resets", await sha256(b.token));
    const user = r && r.expiresAt > stamp() ? await c.s.get<S.User>("users", r.userId) : null;
    if (!user) return bad("This link has expired. Ask for a new one.", 400);
    await c.s.put("users", { ...user, passwordHash: await hashPassword(b.password) } as S.User);
    await c.s.deleteWhere("resets", "userId", user.id);
    await c.s.deleteWhere("sessions_auth", "userId", user.id);
    // The link proves who owns the email. Someone else may have made this account and connected their own sign-in.
    for (const x of await c.s.find<S.Identity>("identities", "userId", user.id)) if (x.email !== user.email) await c.s.delete("identities", x.id);
    await startSession(c, user.id);
    return { ok: true };
  });

  /* ---------- signing in with another account ---------- */

  const callback = `${deps.origin ?? ""}/signin/callback`;
  const ticketSchema = z.object({ state: z.string().max(200), key: z.string().max(200) });
  async function pending(s: Store, body: unknown) {
    const { state, key } = parse(ticketSchema, body);
    const x = await s.get<Signin>("signins", await sha256(state));
    if (!x || x.expiresAt < stamp() || !safeEqual(x.key, await sha256(key))) return bad("This sign-in has expired. Please start again.", 400);
    return x;
  }
  const signinPlugin = async (c: Ctx, id: string) => (deps.origin ? (await hub.active(c.all, c.conf.id, "signin")).find((x) => x.plugin.id === id) : undefined) ?? bad("This way to sign in is not available", 404);
  const connectTo = (s: Store, userId: string, provider: string, who: { id: string; label: string }, email: string) =>
    s.put("identities", { id: who.id, createdAt: stamp(), provider, userId, label: who.label, email } as S.Identity);

  /** Back from the provider, with a code that only our server can exchange. */
  on("POST", "/auth/signin/finish", "public", async (c) => {
    const { code } = parse(z.object({ code: z.string().min(1).max(4000) }), c.body);
    // Used once, whatever happens next.
    const x = await deps.store.tx(async (s) => { const p = await pending(s, c.body); await s.delete("signins", p.id); return p; });
    if (x.who) bad("This sign-in has expired. Please start again.", 400);
    const a = (await signinPlugin(c, x.provider))!;
    const failed = async (e: Error) => {
      await hub.note(c.all, c.conf.id, a, e.message);
      return bad(`Signing in with ${a.plugin.name} did not work. Try again or use another way.`, 502);
    };
    const got = (await hub.connect(a, async (p, v, t) => {
      const r = await p.connect(v, t).finish({ code, verifier: x.verifier, nonce: x.nonce, redirectUri: callback });
      if (!r.id || typeof r.id !== "string") throw new Error("The provider did not say who signed in");
      return r;
    }).catch(failed))!;
    await hub.note(c.all, c.conf.id, a, null);
    const mail = S.forgotSchema.safeParse({ email: got.email });
    const email = mail.success ? mail.data.email : "", verified = got.verified === true && Boolean(email);
    const name = String(got.name ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    const who = { id: await sha256(`${x.provider}|${got.id}`), label: (email || name || got.id).slice(0, 200) };

    return deps.store.tx(async (all) => {
      const conf = (await conferences(all)).find((y) => y.id === x.conference) ?? MAIN;
      const s = new Scope(all, conf.id), base = pathOf(conf);
      const inner: Ctx = { ...c, s, all, conf, base, settings: await loadSettings(s), ...checks(all, conf.id) };
      const enter = async (userId: string) => {
        await startSession(inner, userId);
        c.setToken = inner.setToken;
        return { path: `${base}${x.next}` };
      };
      const known = await all.get<S.Identity>("identities", who.id);
      if (x.link) {
        if (c.user?.id !== x.link) return bad("Sign in again, then connect the account", 403);
        if (known && known.userId !== x.link) return bad(`This ${a.plugin.name} account already belongs to another account here`);
        await connectTo(all, x.link, x.provider, who, verified ? email : "");
        if (!known) await notify(inner, [c.user], `${a.plugin.name} was connected`, `You can now sign in with ${who.label}. If this was not you, change your password and disconnect it in your profile.`, "/dashboard/profile", false);
        return { path: `${base}/dashboard/profile` };
      }
      if (known) return enter(known.userId);
      const [user] = verified ? await all.find<S.User>("users", "email", email) : [];
      if (user) {
        // Emails are not checked at sign-up, so whoever made this account may not own the address.
        const others = await all.find<S.Identity>("identities", "userId", user.id);
        if (hasPassword(user) || others.some((o) => o.email !== user.email))
          return bad(`You already have an account with ${email}. Sign in the way you did before, then connect ${a.plugin.name} in your profile.`);
        await all.put("users", { ...user, passwordHash: undefined } as S.User);
        await all.deleteWhere("resets", "userId", user.id);
        await connectTo(all, user.id, x.provider, who, email);
        return enter(user.id);
      }
      if (!verified || !name) {
        await all.put("signins", { ...x, who, expiresAt: new Date(now().getTime() + 30 * 60_000).toISOString() } as Signin);
        return { need: { name, email } };
      }
      const made = await createUser(inner, { name, email, affiliation: "" }, "member");
      await connectTo(all, made.id, x.provider, who, email);
      await log(inner, `created an account with ${a.plugin.name}`, name);
      return enter(made.id);
    });
  }, true);
  /** For providers that do not share an email, such as ORCID. */
  on("POST", "/auth/signin/complete", "public", async (c) => {
    const x = await pending(c.all, c.body);
    if (!x.who) return bad("This sign-in has expired. Please start again.", 400);
    const b = parse(S.signupSchema.omit({ password: true }), c.body);
    const conf = (await conferences(c.all)).find((y) => y.id === x.conference) ?? MAIN;
    if (await c.all.get("identities", x.who.id)) bad("This account is already in use. Sign in again.");
    const inner: Ctx = { ...c, s: new Scope(c.all, conf.id), conf };
    const user = await createUser(inner, b, "member");
    await connectTo(c.all, user.id, x.provider, x.who, "");
    await c.all.delete("signins", x.id);
    await log(inner, "created an account", user.name);
    await startSession(c, user.id);
    return { path: `${pathOf(conf)}${x.next}` };
  });
  /** Returns the provider's sign-in page. `key` stays in the browser until the person comes back. */
  on("POST", "/auth/signin/:id", "public", async (c) => {
    const b = parse(z.object({ next: z.string().max(500).regex(/^\/(?![/\\])[\w\-./?=&]*$/).catch("/dashboard"), link: z.boolean().default(false), password: z.string().max(200).default("") }), c.body ?? {});
    if (b.link && !c.user) bad("Sign in to continue", 401);
    if (b.link && hasPassword(c.user!) && !(await verifyPassword(b.password, c.user!.passwordHash!))) throw new HttpError(403, "The password is not correct", { password: "The password is not correct" });
    const a = (await signinPlugin(c, c.params[0]!))!;
    const state = randomToken(), key = randomToken(), nonce = randomToken(), verifier = randomToken();
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...hash)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const url = await hub.connect(a, async (p, v, t) => {
      const to = await p.connect(v, t).begin({ state, nonce, challenge, redirectUri: callback });
      if (!/^https?:\/\//.test(to)) throw new Error("The provider has no sign-in page");
      return to;
    }).catch(async (e: Error) => {
      await hub.note(c.all, c.conf.id, a, e.message);
      return bad(`${a.plugin.name} cannot be reached right now. Try again or use another way.`, 502);
    });
    await deps.store.tx(async (s) => {
      if (Math.random() < 0.05) for (const old of await s.list<Signin>("signins")) if (old.expiresAt < stamp()) await s.delete("signins", old.id);
      await s.put("signins", { id: await sha256(state), createdAt: stamp(), key: await sha256(key), provider: a.plugin.id, verifier, nonce, conference: c.conf.id, next: b.next, link: b.link ? c.user!.id : "", expiresAt: new Date(now().getTime() + 15 * 60_000).toISOString() } as Signin);
    });
    return { url, key };
  }, true);
  on("GET", "/me/signins", "user", async (c) =>
    (await c.s.find<S.Identity>("identities", "userId", c.me.id)).map(({ id, provider, label }) => ({ id, provider, label, name: hub.byId.get(provider)?.name ?? provider })));
  on("DELETE", "/me/signins/:id", "user", async (c) => {
    const mine = await c.s.find<S.Identity>("identities", "userId", c.me.id);
    if (!mine.some((x) => x.id === c.params[0])) bad("Not found", 404);
    if (mine.length === 1 && !hasPassword(c.me)) bad("Choose a password first, or you could not sign in again");
    await c.s.delete("identities", c.params[0]!);
    return { ok: true };
  });
  on("PATCH", "/me", "user", async (c) => {
    await c.s.put("users", { ...c.me, ...parse(S.profileSchema, c.body) } as S.User);
    return { ok: true };
  });
  on("POST", "/me/password", "user", async (c) => {
    const b = parse(S.passwordSchema, c.body);
    if (c.me.passwordHash && !(await verifyPassword(b.current, c.me.passwordHash))) bad("Your current password is not correct", 403);
    await c.s.put("users", { ...c.me, passwordHash: await hashPassword(b.password) } as S.User);
    await c.s.deleteWhere("sessions_auth", "userId", c.me.id);
    await startSession(c, c.me.id);
    return { ok: true };
  });

  /** Everything we hold about the person asking. */
  on("GET", "/me/export", "user", async (c) => {
    const { role: _role, ...own } = self(c.me);
    const account = { ...own, signIns: (await c.s.find<S.Identity>("identities", "userId", c.me.id)).map(({ provider, label, createdAt }) => ({ provider, label, createdAt })) };
    const parts = await Promise.all((await conferences(c.all)).map(async (x) => {
      const s = new Scope(c.all, x.id);
      const of = <T extends S.Rec>(n: string) => s.find<T>(n, "userId", c.me.id);
      const [settings, member, registrations, notifications, feedback, questions, submissions, bookmarks] = await Promise.all([
        loadSettings(s), s.get<S.Membership>("members", c.me.id), of("registrations"), of("notifications"), of("feedback"), of("questions"), s.find<S.Submission>("submissions", "ownerId", c.me.id), s.get("bookmarks", c.me.id),
      ]);
      return member || registrations.length ? [{ conference: settings.name, role: member?.role, registrations, submissions: submissions.map(({ reviewerIds: _r, ...p }) => p), feedback, questions, notifications, bookmarks }] : [];
    }));
    return { account, conferences: parts.flat() };
  });
  on("POST", "/me/delete", "user", async (c) => {
    const { password } = parse(z.object({ password: z.string().max(200).default("") }), c.body);
    if (c.me.passwordHash && !(await verifyPassword(password, c.me.passwordHash))) bad("The password is not correct", 403);
    if (c.me.admin) bad("Ask another site administrator to remove your access first");
    for (const x of await conferences(c.all)) await leave(new Scope(c.all, x.id), c.me.id);
    await deleteAccount(c.all, c.me.id);
    c.setToken = null;
    return { ok: true };
  });
  /** Invoices are accounting records, so cancelled paid registrations stay. */
  async function leave(s: Store, id: string) {
    const u = await s.get<S.User>("users", id);
    if (!u) return;
    const { name } = await loadSettings(s);
    if (u.role === "organizer") bad(`Another administrator of ${name} must change this role first`);
    if (await activeReg(s, u.id)) bad(`Cancel the registration for ${name} first`);
    const subs = await s.list<S.Submission>("submissions");
    if (subs.some((p) => p.ownerId === u.id || p.reviewerIds.includes(u.id))) bad("Accounts with papers or review assignments cannot be deleted");
    for (const r of await s.find<S.Registration>("registrations", "userId", u.id)) if (!r.invoice) await s.delete("registrations", r.id);
    for (const n of ["notifications", "feedback", "questions"]) await s.deleteWhere(n, "userId", u.id);
    await s.delete("bookmarks", u.id);
    await s.delete("members", u.id);
  }
  async function deleteAccount(all: Store, id: string) {
    for (const n of ["sessions_auth", "resets", "identities"]) await all.deleteWhere(n, "userId", id);
    await all.delete("users", id);
  }

  /* ---------- workspace ---------- */

  on("GET", "/workspace", "user", async (c): Promise<S.Workspace> => {
    const { s, me } = c;
    const staff = isStaff(me.role), may = (cap: Cap) => can(me.role, cap);
    const [regs, submissions, reviews, notifications, marks, feedback] = await Promise.all([
      s.find<S.Registration>("registrations", "userId", me.id),
      s.list<S.Submission>("submissions"),
      s.list<S.Review>("reviews"),
      s.find<S.Notification>("notifications", "userId", me.id),
      s.get<Doc<string[]>>("bookmarks", me.id),
      s.list<S.Feedback>("feedback"),
    ]);
    submissions.sort((a, b) => b.number - a.number);
    const newest = <T extends S.Rec>(l: T[]) => l.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const decided = (p: S.Submission) => p.status === "accepted" || p.status === "rejected";
    const blind = c.settings.doubleBlind;
    const mine = new Set(submissions.filter((p) => isAuthor(p, me)).map((p) => p.id));

    let org: S.Workspace["organizer"] = null;
    if (staff) {
      const [allUsers, allRegistrations, messages, activity, coupons] = await Promise.all([
        s.list<S.User>("users"),
        s.list<S.Registration>("registrations"),
        s.list<S.Message>("messages"),
        s.list<S.Activity>("activity"),
        s.list<S.Coupon>("coupons"),
      ]);
      const everyone = newest(allUsers).map(strip);
      const registrations = newest(allRegistrations);
      const none: never[] = [];
      org = {
        users: may("admin") ? everyone : may("papers") ? everyone.filter((u) => can(u.role, "review")) : none,
        // Door staff need names and access needs, not payment details.
        registrations: may("registrations") ? registrations : may("checkin") ? registrations.filter((r) => r.status === "confirmed").map((r) => ({ ...r, price: 0, billingName: "", billingAddress: "", billingTaxId: "", reference: "", invoice: null })) : none,
        coupons: may("registrations") ? newest(coupons).map((x) => ({ ...x, used: registrations.filter((r) => r.coupon === x.code && r.status !== "cancelled").length })) : none,
        // Organizers who are authors must not see who reviews their own paper.
        submissions: !may("papers") ? none : submissions.map((p) => (mine.has(p.id) ? { ...p, reviewerIds: [] } : p)),
        reviews: !may("papers") ? none : reviews.filter((r) => !mine.has(r.submissionId)),
        messages: may("messages") ? newest(messages) : none,
        activity: may("admin") ? newest(activity).slice(0, 200) : none,
        feedback: may("content") ? newest(feedback) : none,
      };
    }
    const site = await loadSite(c.all);
    const mineToo = me.admin ? await conferences(c.all) : await joined(c.all, me.id);
    return {
      conferences: (await Promise.all(mineToo.map((x) => summary(c.all, x, site)))).map(({ name, path }) => ({ name, path })),
      registration: newest(regs).find((r) => r.status !== "cancelled") ?? null,
      submissions: submissions
        .filter((p) => p.ownerId === me.id)
        .map(({ reviewerIds: _ids, ...p }) => ({
          ...p,
          reviews: decided(p as S.Submission)
            ? reviews.filter((r) => r.submissionId === p.id).map(({ reviewerId: _r, confidential: _c, ...r }) => r)
            : [],
        })),
      assignments: submissions
        .filter((p) => p.reviewerIds.includes(me.id) && p.status !== "withdrawn")
        .map((p) => ({
          id: p.id, number: p.number, title: p.title, abstract: p.abstract, keywords: p.keywords, topic: p.topic, type: p.type,
          status: p.status, fileId: p.fileId, fileName: blind && p.fileId ? `submission-${p.number}.pdf` : p.fileName,
          authors: blind ? null : p.authors,
          review: reviews.find((r) => r.submissionId === p.id && r.reviewerId === me.id) ?? null,
        })),
      notifications: newest(notifications).slice(0, 50),
      bookmarks: marks?.value ?? [],
      feedback: feedback.filter((f) => f.userId === me.id),
      organizer: org,
    };
  });
  on("POST", "/notifications/read", "user", async (c) => {
    const unread = (await c.s.find<S.Notification>("notifications", "userId", c.me.id)).filter((n) => !n.read);
    await c.s.putMany("notifications", unread.map((n) => ({ ...n, read: true }) as S.Notification));
    return { ok: true };
  });
  on("POST", "/bookmarks/:id", "user", async (c) => {
    const id = c.params[0]!;
    await need(c.s, "sessions", id, "Session");
    const cur = (await c.s.get<Doc<string[]>>("bookmarks", c.me.id))?.value ?? [];
    const value = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    await c.s.put("bookmarks", { id: c.me.id, createdAt: stamp(), value } as Doc<string[]>);
    return { bookmarks: value };
  });
  on("POST", "/feedback/:id", "user", async (c) => {
    const b = parse(z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).default("") }), c.body);
    await need(c.s, "sessions", c.params[0]!, "Session");
    await c.s.put("feedback", { id: `${c.params[0]}-${c.me.id}`, createdAt: stamp(), sessionId: c.params[0]!, userId: c.me.id, ...b } as S.Feedback);
    return { ok: true };
  });

  on("GET", "/questions/:id", "user", async (c): Promise<S.PublicQuestion[]> => {
    const list = await c.s.find<S.Question>("questions", "sessionId", c.params[0]!);
    return list
      .sort((a, b) => Number(a.answered) - Number(b.answered) || b.votes.length - a.votes.length)
      .map(({ userId, votes, ...q }) => ({ ...q, votes: votes.length, voted: votes.includes(c.me.id), mine: userId === c.me.id }));
  });
  on("POST", "/questions/:id", "user", async (c) => {
    const { text } = parse(z.object({ text: z.string().trim().min(3, "Write a question").max(500) }), c.body);
    await need(c.s, "sessions", c.params[0]!, "Session");
    if ((await c.s.find<S.Question>("questions", "sessionId", c.params[0]!)).filter((q) => q.userId === c.me.id).length >= 10) bad("You have asked 10 questions in this session");
    await c.s.put("questions", { id: newId(), createdAt: stamp(), sessionId: c.params[0]!, userId: c.me.id, name: c.me.name, text, votes: [], answered: false } as S.Question);
    return { ok: true };
  });
  on("POST", "/questions/:id/:action", "user", async (c) => {
    const q = await need<S.Question>(c.s, "questions", c.params[0]!, "Question");
    const action = c.params[1], staff = can(c.me.role, "content");
    if (action === "vote") await c.s.put("questions", { ...q, votes: q.votes.includes(c.me.id) ? q.votes.filter((v) => v !== c.me.id) : [...q.votes, c.me.id] } as S.Question);
    else if (action === "answered" && staff) await c.s.put("questions", { ...q, answered: !q.answered } as S.Question);
    else if (action === "delete" && (staff || q.userId === c.me.id)) await c.s.delete("questions", q.id);
    else bad("Not found", 404);
    return { ok: true };
  });

  /* ---------- registration ---------- */

  on("POST", "/registrations", "user", async (c) => {
    const b = parse(S.registrationSchema, c.body), contact = parse(S.textingSchema, c.body);
    if (!c.settings.registrationOpen) bad("Registration is closed");
    const ticket = await need<S.Ticket>(c.s, "tickets", b.ticketId, "Ticket");
    const sale = saleState(ticket, today(c.settings.timezone));
    if (sale !== "open") bad(sale === "soon" ? "This ticket is not on sale yet" : "This ticket is no longer on sale");
    if ((await c.s.find<S.Registration>("registrations", "userId", c.me.id)).some((r) => r.status !== "cancelled"))
      bad("You are already registered");
    if (ticket.quantity > 0) {
      const sold = (await c.s.find<S.Registration>("registrations", "ticketId", ticket.id)).filter((r) => r.status !== "cancelled");
      if (sold.length >= ticket.quantity) bad("This ticket is sold out");
    }
    const price = quote(ticket, await findCoupon(c, b.coupon, ticket.id), c.settings);
    const free = price.total === 0;
    const reg: S.Registration = {
      ...b, id: newId(), createdAt: stamp(), userId: c.me.id, email: c.me.email, ticketName: ticket.name, price: price.total, quote: price, reference: "", paidVia: "", refunded: false, invoice: null,
      code: ticketCode(), status: free ? "confirmed" : "pending", checkedInAt: null,
    };
    await c.s.put("registrations", reg);
    if (contact.textOk !== undefined) {
      c.me = { ...c.me, ...contact };
      await c.s.put("users", c.me);
    }
    await log(c, `registered for ${ticket.name}`);
    if (!free) event(c, "registration.created", `${reg.badgeName} registered for ${ticket.name} and has not paid yet`, "/dashboard/registrations", about(reg));
    else event(c, "registration.confirmed", `${reg.badgeName} registered for ${ticket.name}`, "/dashboard/registrations", about(reg));
    await notify(
      c, [c.me], free ? "Your place is confirmed" : "Registration received",
      free ? `Your ${ticket.name} ticket is ready.` : `Your code is ${reg.code}. ${c.settings.paymentInstructions}`, "/dashboard/ticket",
    );
    return reg;
  });
  const about = (r: S.Registration) => ({ id: r.id, code: r.code, name: r.badgeName, email: r.email, affiliation: r.affiliation, country: r.country, ticket: r.ticketName, total: r.price, currency: r.quote.currency, status: r.status, invoice: r.invoice?.number ?? null });
  async function findCoupon(c: Ctx, code: string, ticketId: string) {
    if (!code) return null;
    const [x] = await c.s.find<S.Coupon>("coupons", "code", code);
    if (!x || (x.until && today(c.settings.timezone) > x.until) || (x.ticketIds.length && !x.ticketIds.includes(ticketId)))
      throw new HttpError(422, "This discount code does not work for this ticket", { coupon: "This discount code does not work for this ticket" });
    if (x.limit) {
      const used = (await c.s.find<S.Registration>("registrations", "coupon", code)).filter((r) => r.status !== "cancelled").length;
      if (used >= x.limit) throw new HttpError(422, "This discount code has been used up", { coupon: "This discount code has been used up" });
    }
    return x;
  }
  on("POST", "/quote", "user", async (c) => {
    const b = parse(z.object({ ticketId: z.string().max(60), coupon: z.string().trim().toUpperCase().max(40).default("") }), c.body);
    const ticket = await need<S.Ticket>(c.s, "tickets", b.ticketId, "Ticket");
    return quote(ticket, await findCoupon(c, b.coupon, ticket.id), c.settings);
  });
  /** Confirms a place and issues the invoice for a paid one. */
  async function confirm(c: Ctx, r: S.Registration, via: string) {
    let invoice = r.invoice;
    if (!invoice && r.price > 0) {
      const n = ((await c.s.get<Doc<number>>("counters", "invoices"))?.value ?? 0) + 1;
      await c.s.put("counters", { id: "invoices", createdAt: stamp(), value: n } as Doc<number>);
      const { legalName, legalAddress, taxId, invoiceNote, invoicePrefix, name } = c.settings;
      invoice = { number: `${invoicePrefix}${String(n).padStart(4, "0")}`, date: today(c.settings.timezone), seller: { name: legalName || name, address: legalAddress, taxId, note: invoiceNote } };
    }
    const next: S.Registration = { ...r, status: "confirmed", refunded: false, paidVia: r.price > 0 ? via : "", invoice };
    await c.s.put("registrations", next);
    event(c, "registration.confirmed", `${r.badgeName}'s place is confirmed${invoice ? `, invoice ${invoice.number}` : ""}`, "/dashboard/registrations", about(next));
    const user = await c.s.get<S.User>("users", r.userId);
    if (user) await notify(c, [user], "Your place is confirmed", `Your ${r.ticketName} ticket is ready.${invoice ? ` Your invoice number is ${invoice.number}.` : ""}`, "/dashboard/ticket");
    return next;
  }
  const activeReg = async (s: Store, userId: string) => (await s.find<S.Registration>("registrations", "userId", userId)).find((r) => r.status !== "cancelled");
  on("POST", "/registrations/reference", "user", async (c) => {
    const { reference } = parse(z.object({ reference: z.string().trim().min(4, "Enter the reference from your bank or UPI app").max(100) }), c.body);
    const r = await activeReg(c.s, c.me.id);
    if (r?.status !== "pending") return bad("There is no payment due");
    await c.s.put("registrations", { ...r, reference } as S.Registration);
    await log(c, `sent payment reference ${reference}`);
    return { ok: true };
  });

  /* ---------- online payments ---------- */

  on("POST", "/payments/:provider", "user", async (c) => {
    const p = deps.origin ? (await hub.active(c.all, c.conf.id, "payment")).find((x) => x.plugin.id === c.params[0]) : undefined;
    if (!p) return bad("This payment method is not available", 404);
    const r = await activeReg(c.s, c.me.id);
    if (r?.status !== "pending") return bad("There is no payment due");
    const { id, currencies } = p.plugin, currency = r.quote.currency, minor = toMinor(r.price, currency);
    if (currencies && !currencies.includes(currency)) return bad(`${p.plugin.name} does not take ${currency}`);
    const old = (await c.s.find<Payment>("payments", "registrationId", r.id)).find((x) => x.provider === id && (x.level ?? "env") === p.level && x.minor === minor && !x.paid && now().getTime() - Date.parse(x.createdAt) < 20 * 60_000);
    if (old) return { url: old.url };
    const order = { amount: r.price, minor, currency, description: `${c.settings.name}: ${r.ticketName}`, reference: newId(), name: r.badgeName, email: r.email, returnUrl: `${deps.origin}${c.base}/dashboard/ticket?paid=1`, webhookUrl: `${deps.origin}/api${c.base}/webhooks/${id}` };
    const made = await hub.connect(p, async (plugin, v, t) => {
      const x = await plugin.connect(v, t).create(order);
      if (!x.id || !/^https?:\/\//.test(x.url)) throw new Error("The answer has no payment page");
      return x;
    }).then(async (x) => { await hub.note(c.all, c.conf.id, p, null); return x; }, async (e: Error) => {
      await hub.note(c.all, c.conf.id, p, e.message);
      return bad("The payment page could not open. Try again or choose another way to pay.", 502);
    });
    await deps.store.tx((s) => s.put("payments", { id: made.id, createdAt: stamp(), provider: id, level: p.level, conference: c.conf.id, registrationId: r.id, minor, currency, url: made.url, paid: false } as Payment));
    return { url: made.url };
  }, true);
  async function settle(c: Ctx, id: string) {
    const open = await deps.store.get<Payment>("payments", id);
    if (!open || open.paid) return;
    // Whoever created the payment must answer for it, even if it was switched off since.
    const from = (await hub.find(deps.store, open.conference, open.level ?? "env", open.provider)) as Active<PaymentPlugin> | null;
    if (!from) return console.error(`Payment ${id} cannot be checked because ${open.provider} was removed`);
    const st = await hub.connect(from, (p, v, t) => p.connect(v, t).status(id));
    if (!st.paid || st.minor !== open.minor || st.currency !== open.currency) return;
    await deps.store.tx(async (s) => {
      const pay = await s.get<Payment>("payments", id);
      if (!pay || pay.paid) return;
      await s.put("payments", { ...pay, paid: true } as Payment);
      // A webhook does not say which conference it is for, so the payment does.
      const conf = (await conferences(s)).find((x) => x.id === pay.conference);
      if (!conf) return console.error(`Payment ${id} is for a deleted conference. Refund it at ${pay.provider}.`);
      const here = new Scope(s, conf.id);
      const r = await here.get<S.Registration>("registrations", pay.registrationId);
      const inner: Ctx = { ...c, s: here, all: s, conf, base: pathOf(conf), settings: await loadSettings(here), ...checks(s, conf.id) };
      if (r?.status === "pending" && toMinor(r.price, r.quote.currency) === pay.minor) {
        await confirm(inner, r, pay.provider);
        await log(inner, "paid online", r.badgeName);
      } else await log(inner, `paid online, but the registration was ${r?.status ?? "deleted"}. Refund payment ${id}`, r?.badgeName ?? "Someone");
    });
  }
  /** The attendee came back from the payment page. */
  on("POST", "/payments", "user", async (c) => {
    const r = await activeReg(c.s, c.me.id);
    if (r) for (const p of await c.s.find<Payment>("payments", "registrationId", r.id)) await settle(c, p.id).catch((e) => console.error("Payment:", e));
    return { status: (await activeReg(c.s, c.me.id))?.status ?? null };
  }, true);
  on("POST", "/webhooks/:provider", "public", async (c) => {
    const p = hub.byId.get(c.params[0]!);
    if (p?.kind !== "payment" || !p.webhookId) return bad("Not found", 404);
    const id = p.webhookId(c.body);
    if (typeof id === "string" && id.length < 300) await settle(c, id);
    return { ok: true };
  }, true);

  on("POST", "/coupons", "registrations", async (c) => {
    const b = parse(S.couponSchema, c.body);
    if ((await c.s.find("coupons", "code", b.code)).length) bad("This code already exists");
    await c.s.put("coupons", { ...b, id: newId(), createdAt: stamp() } as S.Coupon);
    await log(c, `created discount code ${b.code}`);
    return { ok: true };
  });
  on("DELETE", "/coupons/:id", "registrations", async (c) => {
    await c.s.delete("coupons", c.params[0]!);
    await log(c, "deleted a discount code");
    return { ok: true };
  });

  on("POST", "/registrations/cancel", "user", async (c) => {
    const r = (await c.s.find<S.Registration>("registrations", "userId", c.me.id)).find((x) => x.status !== "cancelled");
    if (!r) return bad("You are not registered", 404);
    if (r.checkedInAt) bad("You have already checked in");
    await c.s.put("registrations", { ...r, status: "cancelled" } as S.Registration);
    await log(c, "cancelled their registration");
    event(c, "registration.cancelled", `${r.badgeName} cancelled their registration`, "/dashboard/registrations", about({ ...r, status: "cancelled" }));
    return { ok: true };
  });
  on("PATCH", "/registrations/:id", "registrations", async (c) => {
    const { status, refunded } = parse(z.object({ status: z.enum(["pending", "confirmed", "cancelled"]), refunded: z.boolean().optional() }), c.body);
    const r = await need<S.Registration>(c.s, "registrations", c.params[0]!, "Registration");
    if (refunded !== undefined) {
      if (r.status !== "cancelled" || !r.invoice) bad("Only a cancelled, paid registration can be refunded");
      await c.s.put("registrations", { ...r, refunded } as S.Registration);
      await log(c, `${refunded ? "recorded" : "removed"} a refund for ${r.badgeName}`);
      return { ...r, refunded };
    }
    if (r.status === status) return r;
    if (r.status === "cancelled") {
      const others = await c.s.find<S.Registration>("registrations", "userId", r.userId);
      if (others.some((o) => o.id !== r.id && o.status !== "cancelled")) bad("This person has a newer registration");
      const ticket = await c.s.get<S.Ticket>("tickets", r.ticketId);
      const sold = (await c.s.find<S.Registration>("registrations", "ticketId", r.ticketId)).filter((o) => o.status !== "cancelled");
      if (ticket && ticket.quantity > 0 && sold.length >= ticket.quantity) bad("This ticket is sold out");
    }
    if (status === "confirmed") {
      await log(c, `confirmed ${r.badgeName}'s registration`);
      return confirm(c, r, r.reference ? `reference ${r.reference}` : "manual");
    }
    const next: S.Registration = { ...r, status, checkedInAt: null };
    await c.s.put("registrations", next);
    await log(c, `marked ${r.badgeName}'s registration as ${status}`);
    const user = await c.s.get<S.User>("users", r.userId);
    if (status === "cancelled") event(c, "registration.cancelled", `${r.badgeName}'s registration was cancelled`, "/dashboard/registrations", about(next));
    if (user && status === "cancelled") await notify(c, [user], "Your registration was cancelled", "Contact the organizers if this is a mistake.", "/dashboard/ticket");
    return next;
  });
  on("POST", "/checkin", "checkin", async (c) => {
    const b = parse(z.object({ code: z.string().trim().toUpperCase().max(40), undo: z.boolean().default(false) }), c.body);
    const [r] = await c.s.find<S.Registration>("registrations", "code", b.code);
    if (!r) return bad("No registration has this code", 404);
    if (r.status !== "confirmed") bad(`${r.badgeName}'s registration is ${r.status}`);
    if (b.undo) {
      await c.s.put("registrations", { ...r, checkedInAt: null } as S.Registration);
      return { ...r, checkedInAt: null, already: false };
    }
    if (r.checkedInAt) return { ...r, already: true };
    const next = { ...r, checkedInAt: stamp() };
    await c.s.put("registrations", next);
    await log(c, `checked in ${r.badgeName}`);
    return { ...next, already: false };
  });

  /* ---------- submissions and review ---------- */

  on("POST", "/submissions", "user", async (c) => {
    const { file, ...b } = parse(S.submissionSchema, c.body);
    if (!canSubmit(c.settings)) bad("Submissions are closed");
    if (!c.settings.topics.includes(b.topic)) bad("Choose a topic from the list", 422);
    const counter = (await c.s.get<Doc<number>>("counters", "submissions"))?.value ?? 100;
    await c.s.put("counters", { id: "submissions", createdAt: stamp(), value: counter + 1 } as Doc<number>);
    const p: S.Submission = {
      ...b, id: newId(), createdAt: stamp(), number: counter + 1, ownerId: c.me.id, status: "submitted", decisionNote: "", decidedAt: null,
      reviewerIds: [], fileId: file ? await saveFile(c.s, file) : null, fileName: file?.name ?? "", cameraReadyId: null, cameraReadyName: "",
    };
    await c.s.put("submissions", p);
    await log(c, `submitted paper ${num(p)}`);
    event(c, "paper.submitted", `New paper ${num(p)}: ${p.title}`, `/dashboard/papers?open=${p.id}`, { id: p.id, number: p.number, title: p.title, topic: p.topic, type: p.type });
    await notify(c, [c.me], "Submission received", `We received ${num(p)}, "${p.title}".`, "/dashboard/submissions");
    return { id: p.id, number: p.number };
  });
  async function own(c: Ctx) {
    const p = await need<S.Submission>(c.s, "submissions", c.params[0]!, "Submission");
    return p.ownerId === c.me.id ? p : bad("Submission not found", 404);
  }
  on("PATCH", "/submissions/:id", "user", async (c) => {
    const p = await own(c);
    const { file, ...b } = parse(S.submissionSchema, c.body);
    if (p.status !== "submitted" || !canSubmit(c.settings)) bad("This submission can no longer be edited");
    if (!c.settings.topics.includes(b.topic)) bad("Choose a topic from the list", 422);
    const next: S.Submission = { ...p, ...b };
    if (file) {
      if (p.fileId) await c.s.delete("files", p.fileId);
      next.fileId = await saveFile(c.s, file);
      next.fileName = file.name;
    }
    await c.s.put("submissions", next);
    return { id: p.id, number: p.number };
  });
  on("POST", "/submissions/:id/withdraw", "user", async (c) => {
    const p = await own(c);
    if (p.status === "withdrawn" || p.status === "rejected") bad("This submission is already closed");
    await c.s.put("submissions", { ...p, status: "withdrawn" } as S.Submission);
    await log(c, `withdrew paper ${num(p)}`);
    return { ok: true };
  });
  on("POST", "/submissions/:id/camera-ready", "user", async (c) => {
    const p = await own(c);
    if (p.status !== "accepted") bad("Only accepted papers have a final version");
    const f = parse(S.fileSchema, c.body);
    if (p.cameraReadyId) await c.s.delete("files", p.cameraReadyId);
    await c.s.put("submissions", { ...p, cameraReadyId: await saveFile(c.s, f), cameraReadyName: f.name } as S.Submission);
    await log(c, `uploaded the final version of ${num(p)}`);
    return { ok: true };
  });
  on("POST", "/submissions/:id/assign", "papers", async (c) => {
    const { reviewerIds } = parse(z.object({ reviewerIds: z.array(z.string().max(60)).max(20) }), c.body);
    const p = await need<S.Submission>(c.s, "submissions", c.params[0]!, "Submission");
    if (isAuthor(p, c.me)) bad("You are an author of this paper, so another organizer must handle it", 403);
    if (p.status !== "submitted" && p.status !== "under_review") bad("This submission already has a decision");
    const ids = [...new Set(reviewerIds)];
    const reviewers = await Promise.all(ids.map((id) => need<S.User>(c.s, "users", id, "Reviewer")));
    for (const r of reviewers) {
      if (!can(r.role, "review")) bad(`${r.name} is not a reviewer`);
      if (isAuthor(p, r)) bad(`${r.name} is an author of this paper`);
    }
    const done = (await c.s.find<S.Review>("reviews", "submissionId", p.id)).map((r) => r.reviewerId);
    if (done.some((id) => !ids.includes(id))) bad("A reviewer who has already sent a review cannot be removed");
    await c.s.put("submissions", { ...p, reviewerIds: ids, status: ids.length ? "under_review" : "submitted" } as S.Submission);
    await notify(c, reviewers.filter((r) => !p.reviewerIds.includes(r.id)), "New paper to review", `You were assigned ${num(p)}, "${p.title}".`, "/dashboard/reviews");
    await log(c, `assigned ${ids.length} reviewer${ids.length === 1 ? "" : "s"} to ${num(p)}`);
    return { ok: true };
  });
  on("POST", "/submissions/:id/decision", "papers", async (c) => {
    const b = parse(z.object({ decision: z.enum(["accepted", "rejected", "under_review"]), note: z.string().trim().max(4000).default("") }), c.body);
    const p = await need<S.Submission>(c.s, "submissions", c.params[0]!, "Submission");
    if (isAuthor(p, c.me)) bad("You are an author of this paper, so another organizer must handle it", 403);
    if (p.status === "withdrawn") bad("This submission was withdrawn");
    const reopen = b.decision === "under_review";
    await c.s.put("submissions", {
      ...p, status: reopen && !p.reviewerIds.length ? "submitted" : b.decision, decisionNote: reopen ? "" : b.note, decidedAt: reopen ? null : stamp(),
    } as S.Submission);
    await log(c, reopen ? `reopened ${num(p)}` : `${b.decision} ${num(p)}`);
    if (!reopen) event(c, "paper.decided", `Paper ${num(p)} was ${b.decision}: ${p.title}`, `/dashboard/papers?open=${p.id}`, { id: p.id, number: p.number, title: p.title, decision: b.decision });
    const owner = await c.s.get<S.User>("users", p.ownerId);
    if (owner && !reopen)
      await notify(c, [owner], `Decision on paper ${num(p)}`, `"${p.title}" was ${b.decision}. The reviews are in your dashboard.`, "/dashboard/submissions");
    return { ok: true };
  });
  on("POST", "/reviews/:id", "user", async (c) => {
    const b = parse(S.reviewSchema, c.body);
    const p = await need<S.Submission>(c.s, "submissions", c.params[0]!, "Submission");
    if (!p.reviewerIds.includes(c.me.id)) bad("Submission not found", 404);
    if (p.status !== "under_review") bad("Review for this paper is closed");
    await c.s.put("reviews", { ...b, id: `${p.id}-${c.me.id}`, createdAt: stamp(), submissionId: p.id, reviewerId: c.me.id } as S.Review);
    await log(c, `reviewed ${num(p)}`);
    return { ok: true };
  });
  on("GET", "/files/:id", "public", async (c) => {
    const id = c.params[0]!;
    const p = (await c.s.list<S.Submission>("submissions")).find((x) => x.fileId === id || x.cameraReadyId === id);
    const me = c.user, chair = can(me?.role, "papers");
    const published = p?.status === "accepted" && p.cameraReadyId === id && c.settings.papersPublished;
    const allowed = p && (published || (me && (p.ownerId === me.id || chair || (p.reviewerIds.includes(me.id) && p.fileId === id))));
    if (!p || !allowed) return bad("File not found", 404);
    const f = await need<StoredFile>(c.s, "files", id, "File");
    const hide = !published && c.settings.doubleBlind && p.ownerId !== me?.id && !chair;
    return { name: hide ? `submission-${p.number}.pdf` : f.name, data: f.data };
  });

  /* ---------- organizer tools ---------- */

  on("PUT", "/settings", "admin", async (c) => {
    const value = parse(S.settingsSchema, c.body);
    await c.s.put("settings", { id: "main", createdAt: stamp(), value } as Doc<S.Settings>);
    await log(c, "updated the settings");
    return value;
  });
  /** Tickets set prices, so they belong to finance and not to website editors. */
  const contentName = (c: Ctx): S.ContentName => {
    const v = c.params[0] as S.ContentName;
    if (!S.CONTENT_NAMES.includes(v)) bad("Not found", 404);
    if (!can(c.me.role, v === "tickets" ? "registrations" : "content")) bad("Your role does not allow this", 403);
    return v;
  };
  const uniqueSlug = async (c: Ctx, name: S.ContentName, id = "") => {
    const slug = name === "pages" && String((c.body as { slug?: unknown } | null)?.slug).trim().toLowerCase();
    if (slug && (await c.s.find("pages", "slug", slug)).some((p) => p.id !== id)) bad("Another page already has this address");
  };
  on("POST", "/content/:name", "user", async (c) => {
    const name = contentName(c);
    await uniqueSlug(c, name);
    const rec = { ...parse(S.contentSchemas[name], c.body), id: newId(), createdAt: stamp() };
    await c.s.put(name, rec);
    await log(c, `added to ${name}`);
    return rec;
  });
  on("PUT", "/content/:name/:id", "user", async (c) => {
    const name = contentName(c);
    const cur = await need(c.s, name, c.params[1]!, "Item");
    await uniqueSlug(c, name, cur.id);
    const rec = { ...parse(S.contentSchemas[name], c.body), id: cur.id, createdAt: cur.createdAt };
    await c.s.put(name, rec);
    await log(c, `edited ${name}`);
    return rec;
  });
  on("DELETE", "/content/:name/:id", "user", async (c) => {
    const name = contentName(c);
    const id = c.params[1]!;
    if (name === "tickets" && (await c.s.find("registrations", "ticketId", id)).length)
      bad("People have registered with this ticket. Turn off “On sale” instead.");
    if (name === "speakers")
      for (const x of await c.s.list<S.Session>("sessions"))
        if (x.speakerIds.includes(id)) await c.s.put("sessions", { ...x, speakerIds: x.speakerIds.filter((y) => y !== id) } as S.Session);
    await c.s.delete(name, id);
    if (name === "sessions") for (const n of ["feedback", "questions"]) await c.s.deleteWhere(n, "sessionId", id);
    await log(c, `deleted from ${name}`);
    return { ok: true };
  });
  /** Creates an account without a password and returns a link to choose one. */
  on("POST", "/users", "admin", async (c) => {
    const b = parse(S.inviteSchema, c.body);
    const [known] = await c.s.find<S.User>("users", "email", b.email);
    if (known) {
      if (known.admin || (await c.s.get("members", known.id))) bad("This person is already on the list. Change their role instead.");
      await setRole(c.s, known.id, b.role);
      await notify(c, [known], `You joined ${c.settings.name}`, `${c.me.name} added you as ${ROLE_INFO[b.role].label}. Sign in with your existing account.`, "/dashboard");
      await log(c, `added ${known.name} as ${ROLE_INFO[b.role].label}`);
      return { path: null };
    }
    const u: S.User = { ...b, id: newId(), createdAt: stamp(), country: "", bio: "", expertise: [], passwordHash: "invited" };
    await c.s.put("users", u);
    await setRole(c.s, u.id, u.role);
    await log(c, `invited ${u.name} as ${ROLE_INFO[u.role].label}`);
    const path = `${c.base}/reset#${await resetToken(c.s, u.id, 24 * 7)}`;
    if (await c.canMail()) post(c, { to: u.email, replyTo: c.settings.contactEmail, subject: `Your ${c.settings.name} account`, text: `Hello ${u.name},\n\n${c.me.name} invited you to ${c.settings.name} as ${ROLE_INFO[u.role].label}. Choose a password within 7 days:\n${deps.origin}${path}` });
    return { path };
  });
  /** Accounts are shared, so an administrator may only touch people of this conference. */
  const member = (c: Ctx, id: string) => need(c.s, "members", id, "User");
  on("PATCH", "/users/:id", "admin", async (c) => {
    const { role } = parse(z.object({ role: z.enum(S.ROLES) }), c.body);
    const u = await need<S.User>(c.s, "users", c.params[0]!, "User");
    if (u.id === c.me.id) bad("You cannot change your own role");
    await member(c, u.id);
    if (u.admin) bad("Site administrators have every role. Change this under Conferences.");
    await setRole(c.s, u.id, role);
    await log(c, `changed the role of ${u.name} to ${ROLE_INFO[role].label}`);
    return { ok: true };
  });
  on("DELETE", "/users/:id", "admin", async (c) => {
    const u = await need<S.User>(c.s, "users", c.params[0]!, "User");
    if (u.id === c.me.id) bad("You cannot remove yourself");
    if (u.admin) bad("Site administrators cannot be removed here");
    await member(c, u.id);
    await setRole(c.s, u.id, "member"); // an administrator may remove another one
    await leave(c.s, u.id);
    if (!(await joined(c.all, u.id)).length) await deleteAccount(c.all, u.id);
    await log(c, `removed ${u.name}`);
    return { ok: true };
  });
  on("POST", "/users/:id/reset-link", "admin", async (c) => {
    const u = await need<S.User>(c.s, "users", c.params[0]!, "User");
    await member(c, u.id);
    // The link gives access to the whole account, so one conference may not open another.
    if (!c.me.admin && (u.admin || (await joined(c.all, u.id, c.conf.id)).length)) bad("This person also uses other conferences here. Ask a site administrator for the link.", 403);
    await log(c, `created a password reset link for ${u.name}`);
    return { path: `${c.base}/reset#${await resetToken(c.s, u.id, 24)}` };
  });
  on("PATCH", "/messages/:id", "messages", async (c) => {
    const { status } = parse(z.object({ status: z.enum(["new", "done"]) }), c.body);
    await c.s.put("messages", { ...(await need<S.Message>(c.s, "messages", c.params[0]!, "Message")), status } as S.Message);
    return { ok: true };
  });
  on("DELETE", "/messages/:id", "messages", async (c) => {
    await c.s.delete("messages", c.params[0]!);
    return { ok: true };
  });
  on("POST", "/broadcast", "messages", async (c) => {
    const b = parse(S.broadcastSchema, c.body);
    let users = await c.s.list<S.User>("users");
    if (b.audience === "reviewers") users = users.filter((u) => can(u.role, "review"));
    else if (b.audience !== "everyone") {
      const ids = new Set(
        b.audience === "registered"
          ? (await c.s.list<S.Registration>("registrations")).filter((r) => r.status !== "cancelled").map((r) => r.userId)
          : (await c.s.list<S.Submission>("submissions")).filter((p) => p.status !== "withdrawn").map((p) => p.ownerId),
      );
      users = users.filter((u) => ids.has(u.id));
    }
    const texts = await notify(c, users, b.title, b.body, "/dashboard/notifications", b.text);
    await log(c, `messaged ${users.length} ${users.length === 1 ? "person" : "people"}`);
    return { count: users.length, texts };
  });
  /** Settings and public content only, so a file can be shared or reused next year. */
  on("GET", "/export", "admin", async (c) => {
    const content = await loadContent(c.s);
    for (const t of content.tickets) delete t.remaining;
    return { app: "plenary", version: 1, settings: c.settings, content };
  });
  on("POST", "/import", "admin", async (c) => {
    const rec = { id: z.string().regex(/^[\w-]{1,60}$/), createdAt: z.iso.datetime() };
    const raw = c.body as { settings?: object } | null;
    if (raw?.settings) raw.settings = { ...starterSettings(), ...raw.settings }; // files from older versions lack newer settings
    const file = parse(z.object({ app: z.literal("plenary"), version: z.literal(1), settings: S.settingsSchema, content: z.record(z.string(), z.array(z.unknown()).max(3000)) }), c.body);
    const registered = await c.s.list<S.Registration>("registrations");
    for (const name of S.CONTENT_NAMES) {
      const rows = (file.content[name] ?? []).map((row) => ({ ...parse(S.contentSchemas[name], row), ...parse(z.object(rec), row) }));
      if (name === "tickets" && registered.some((r) => !rows.some((t) => t.id === r.ticketId)))
        bad("People have registered with tickets that are missing from this file");
      for (const old of await c.s.list(name)) await c.s.delete(name, old.id);
      await c.s.putMany(name, rows);
    }
    await c.s.put("settings", { id: "main", createdAt: stamp(), value: file.settings } as Doc<S.Settings>);
    await log(c, "imported content");
    return { ok: true };
  });

  /* ---------- integrations ---------- */

  const levels = z.enum(["conference", "server"]);
  function plugin(c: Ctx, level: "conference" | "server") {
    const p = hub.byId.get(c.params[0]!);
    if (!p) return bad("Integration not found", 404);
    if (p.kind === "signin" && level !== "server") bad("Accounts are shared by all conferences, so this can only be set up for the whole server");
    if (level === "server" && !c.me.admin) bad("Only a site administrator can change this for every conference", 403);
    return p;
  }
  on("GET", "/integrations", "admin", async (c): Promise<Integrations> => ({ plugins: hub.info, list: await hub.list(c.all, c.conf.id, Boolean(c.me.admin)), canSave: hub.canSave, origin: deps.origin ?? "" }));
  on("PUT", "/integrations/:id", "admin", async (c) => {
    const b = parse(z.object({ level: levels, on: z.boolean(), values: z.record(z.string(), z.unknown()) }), c.body);
    const p = plugin(c, b.level) as Plugin;
    if (hub.siteOnly(p) && !c.me.admin) bad("Only a site administrator can set this up, because it contacts an address of your choice", 403);
    if (!hub.canSave) bad("Add SECRET_KEY to the server's settings first. It protects the keys you enter here.");
    try {
      await hub.save(c.all, c.conf.id, p.id, b.level, b.on, b.values);
    } catch (e) {
      if (e instanceof FieldError) throw new HttpError(422, e.message, { [e.key]: e.message });
      throw e;
    }
    await log(c, `${b.on ? "set up" : "switched off"} ${p.name}`);
    return { ok: true };
  });
  on("POST", "/integrations/:id/first", "admin", async (c) => {
    const { level } = parse(z.object({ level: levels }), c.body);
    await hub.first(c.all, c.conf.id, (plugin(c, level) as Plugin).id, level);
    return { ok: true };
  });
  on("DELETE", "/integrations/:id/:level", "admin", async (c) => {
    const level = parse(levels, c.params[1]);
    const p = plugin(c, level) as Plugin;
    const recent = new Date(now().getTime() - 864e5).toISOString();
    if (p.kind === "payment" && (await c.all.find<Payment>("payments", "provider", p.id)).some((x) => !x.paid && x.level === level && x.createdAt > recent && (level === "server" || x.conference === c.conf.id)))
      bad("Someone opened this payment page in the last 24 hours and may still pay. Switch it off now and remove it tomorrow.");
    await hub.remove(c.all, c.conf.id, p.id, level);
    await log(c, `removed ${p.name}`);
    return { ok: true };
  });
  /** Tries the saved settings with a real request. */
  on("POST", "/integrations/:id/test", "admin", async (c) => {
    const { level } = parse(z.object({ level: levels }), c.body);
    const p = plugin(c, level) as Plugin;
    if (deps.mode === "demo") bad("The demo does not contact other services");
    await limit(`test:${c.me.id}`, 20, 15);
    const a = await hub.find(c.all, c.conf.id, level, p.id);
    if (!a) return bad("Save the settings first", 404);
    const letter: Email = { to: c.me.email, subject: `Test email from ${c.settings.name}`, text: `This email was sent through ${p.name}. Your setup works.`, replyTo: c.settings.contactEmail };
    const problem = await (p.kind === "email" ? hub.mail(a as Active<EmailPlugin>, [letter]).then((f) => f[0]?.error ?? null) : hub.connect(a, async (x, v, t): Promise<string | null> => {
      if (x.kind === "payment") await x.connect(v, t).check();
      if (x.kind === "alert") await x.connect(v, t).send({ event: "test", text: "This is a test from Plenary. Your setup works.", conference: c.settings.name, link: `${deps.origin ?? ""}${c.base}/dashboard`, at: stamp(), data: {} });
      if (x.kind === "message") {
        if (!c.me.phone) return "Switch it on, add your phone number under Profile, then test again";
        await x.connect(v, t).send({ to: c.me.phone, name: c.me.name, conference: c.settings.name, title: "Test message", text: "This is a test. Your setup works.", link: `${deps.origin ?? ""}${c.base}/dashboard` });
      }
      if (x.kind === "signin") {
        const flow = x.connect(v, t);
        await flow.begin({ state: "test", nonce: "test", challenge: "test", redirectUri: callback });
        await flow.check?.();
      }
      if (x.kind === "captcha" && (await x.connect(v, t).verify("test")).badKeys) return "The secret key is not correct";
      return null;
    })).catch((e: Error) => e.message);
    await hub.note(c.all, c.conf.id, a, problem);
    if (problem) bad(problem, 502);
    return { message: { email: `Test email sent to ${c.me.email}`, message: `Accepted by ${p.name}. Check your phone.`, payment: "The keys work", signin: "The provider knows these details. Sign out and try the button to be sure.", alert: "Test message sent", captcha: "The secret key works. Try the contact form to check the site key.", analytics: "" }[p.kind] };
  }, true);

  /* ---------- the server and its conferences ---------- */

  on("GET", "/conferences", "public", async (c) => {
    const site = await loadSite(c.all);
    const list = await Promise.all((await conferences(c.all)).filter((x) => x.listed).map((x) => summary(c.all, x, site)));
    return { site, conferences: list.sort((a, b) => a.startDate.localeCompare(b.startDate)) };
  });
  /** Title and description for link previews. */
  on("GET", "/meta", "public", async (c) => {
    const site = await loadSite(c.all);
    return { site, title: c.settings.name, description: c.settings.description || c.settings.edition };
  });
  on("GET", "/site", "site", async (c): Promise<S.SiteAdmin> => {
    const site = await loadSite(c.all);
    const [list, users] = await Promise.all([conferences(c.all), c.all.list<S.User>("users")]);
    return {
      site,
      admins: users.filter((u) => u.admin).map(({ id, name, email }) => ({ id, name, email })),
      conferences: await Promise.all(list.map(async (x) => {
        const s = new Scope(c.all, x.id);
        const [sum, people, regs, papers] = await Promise.all([summary(c.all, x, site), s.list("members"), s.list<S.Registration>("registrations"), s.list("submissions")]);
        return { ...sum, slug: x.slug, listed: x.listed, people: people.length, registrations: regs.filter((r) => r.status !== "cancelled").length, papers: papers.length };
      })),
    };
  });
  on("PUT", "/site", "site", async (c) => {
    await c.all.put("site", { id: "main", createdAt: stamp(), value: parse(S.siteSchema, c.body) } as Doc<S.Site>);
    return { ok: true };
  });
  const freeSlug = async (c: Ctx, slug: string, id = "") => {
    if ((await conferences(c.all)).some((x) => x.slug === slug && x.id !== id)) throw new HttpError(409, "Another conference has this address", { slug: "Another conference has this address" });
  };
  on("POST", "/site/conferences", "site", async (c) => {
    const b = parse(S.newConferenceSchema, c.body);
    await freeSlug(c, b.slug);
    const x: S.ConferenceRecord = { id: newId(), createdAt: stamp(), slug: b.slug, listed: b.listed };
    const s = new Scope(c.all, x.id);
    let settings = starterSettings({ timezone: c.settings.timezone, currency: c.settings.currency, contactEmail: c.me.email }, now());
    if (b.copyFrom) {
      const from = (await conferences(c.all)).find((y) => y.id === b.copyFrom) ?? bad("Conference to copy not found", 404);
      const old = new Scope(c.all, (from as S.ConferenceRecord).id);
      const { startDate, endDate, submissionDeadline, submissionsOpen, registrationOpen, schedulePublished, papersPublished } = settings;
      settings = { ...(await loadSettings(old)), startDate, endDate, submissionDeadline, submissionsOpen, registrationOpen, schedulePublished, papersPublished };
      for (const [n, rows] of Object.entries(carryOver(await loadContent(old)))) await s.putMany(n, rows);
    }
    await c.all.put("conferences", x);
    await s.put("settings", { id: "main", createdAt: stamp(), value: { ...settings, name: b.name, invoicePrefix: `${b.slug.slice(0, 18).toUpperCase()}-` } } as Doc<S.Settings>);
    await setRole(s, c.me.id, "organizer");
    await s.put("activity", { id: newId(), createdAt: stamp(), actor: c.me.name, text: "created this conference" } as S.Activity);
    return { path: pathOf(x) };
  });
  on("PATCH", "/site/conferences/:id", "site", async (c) => {
    const b = parse(S.editConferenceSchema, c.body);
    const x = (await conferences(c.all)).find((y) => y.id === c.params[0]);
    if (!x) return bad("Conference not found", 404);
    if (b.slug && b.slug !== x.slug) {
      if (x.id === MAIN.id) bad("The first conference keeps its address");
      await freeSlug(c, b.slug, x.id);
    }
    await c.all.put("conferences", { ...x, slug: b.slug ?? x.slug, listed: b.listed } as S.ConferenceRecord);
    return { ok: true };
  });
  on("POST", "/site/conferences/:id/delete", "site", async (c) => {
    const x = await need<S.ConferenceRecord>(c.all, "conferences", c.params[0]!, "Conference");
    if (x.id === MAIN.id) bad("The first conference cannot be deleted. You can take it off the public list.");
    if ((c.body as { slug?: unknown } | null)?.slug !== x.slug) bad("Type the address of the conference to confirm", 422);
    const s = new Scope(c.all, x.id);
    if ((await s.list<S.Registration>("registrations")).some((r) => r.invoice)) bad("This conference has invoices, which are accounting records. Take it off the public list instead.");
    await c.all.deleteWhere("payments", "conference", x.id);
    await c.all.clear(prefixOf(x.id));
    await c.all.delete("conferences", x.id);
    return { ok: true };
  });
  on("POST", "/site/admins", "site", async (c) => {
    const { email } = parse(S.forgotSchema, c.body);
    const [u] = await c.all.find<S.User>("users", "email", email);
    if (!u) return bad("Nobody has an account with this email", 404);
    await c.all.put("users", { ...u, admin: true } as S.User);
    await log(c, `made ${u.name} a site administrator`);
    return { ok: true };
  });
  on("DELETE", "/site/admins/:id", "site", async (c) => {
    const u = await need<S.User>(c.all, "users", c.params[0]!, "User");
    if (u.id === c.me.id) bad("You cannot remove your own access");
    await c.all.put("users", { ...u, admin: false } as S.User);
    await log(c, `removed ${u.name} as site administrator`);
    return { ok: true };
  });
  /** For someone with access to the server who is locked out. Returns a path to choose a new password. */
  const makeAdmin = (email: string) => deps.store.tx(async (all) => {
    const [u] = await all.find<S.User>("users", "email", email.trim().toLowerCase());
    if (!u) return null;
    await all.put("users", { ...u, admin: true } as S.User);
    return `/reset#${await resetToken(all, u.id, 24)}`;
  });

  /* ---------- dispatch ---------- */

  const confAt = async (all: Store, slug?: string) => (slug && slug !== MAIN.slug ? (await all.find<S.ConferenceRecord>("conferences", "slug", slug))[0] : MAIN);
  /** Asks the spam protection service, if there is one, whether a person filled in the form. */
  async function human(slug: string | undefined, body: unknown) {
    const conf = await confAt(deps.store, slug);
    const [a] = conf ? await hub.active(deps.store, conf.id, "captcha") : [];
    if (!a) return;
    const token = (body as { captcha?: unknown } | null)?.captcha;
    if (typeof token !== "string" || !token || token.length > 5000) return bad("Complete the spam check first", 422);
    const r = await hub.connect(a, (p, v, t) => p.connect(v, t).verify(token)).catch(async (e: Error) => {
      await hub.note(deps.store, conf!.id, a, e.message);
      return bad("The spam check is not working right now. Try again in a moment.", 503);
    });
    if (r.badKeys) await hub.note(deps.store, conf!.id, a, "The secret key is not correct");
    if (!r.ok) bad("The spam check did not pass. Try again.", 422);
  }
  async function deliver(o: Outbox) {
    const all = deps.store;
    for (const conf of new Set([...o.mail, ...o.texts, ...o.alerts].map((x) => x.conf))) {
      for (const account of [true, false]) {
        const emails = o.mail.filter((m) => m.conf === conf && m.account === account).map((m) => ({ ...m.email, subject: m.email.subject.replace(/[\r\n]+/g, " ") }));
        if (emails.length) await hub.sendMail(all, conf, emails, account);
      }
      const texts = o.texts.filter((x) => x.conf === conf).map((x) => x.text);
      if (texts.length) await hub.sendTexts(all, conf, texts);
      const alerts = o.alerts.filter((x) => x.conf === conf).map((x) => x.alert);
      if (alerts.length) await hub.alert(all, conf, alerts);
    }
  }
  async function handle(req: Request): Promise<Response> {
    try {
      // /e/slug/… is the same API for another conference on this server.
      const [, slug, rest] = /^\/e\/([\w-]+)(\/.*)?$/.exec(req.path) ?? [];
      const path = (slug ? rest ?? "/" : req.path).replace(/\/+$/, "") || "/";
      const hits = routes.flatMap((r) => {
        const m = r.re.exec(path);
        return m ? [{ r, params: m.slice(1) }] : [];
      });
      const hit = hits.find((h) => h.r.method === req.method);
      if (!hit) throw new HttpError(hits.length ? 405 : 404, "Not found");
      const ip = req.ip ?? "unknown";
      if (path === "/auth/login") {
        const mail = String((req.body as { email?: unknown } | null)?.email ?? "").trim().toLowerCase().slice(0, 200);
        await limit(`login:${ip}:${mail}`, 10, 15);
        await limit(`login-ip:${ip}`, 100, 15);
      } else if (path === "/auth/signup") await limit(`signup:${ip}`, 30, 60);
      else if (path === "/auth/forgot" || path === "/auth/reset") await limit(`reset:${ip}`, 10, 60);
      else if (path.startsWith("/auth/signin/")) await limit(`signin:${ip}`, 150, 15);
      else if (path === "/setup") await limit(`setup:${ip}`, 10, 15);
      else if (path === "/quote") await limit(`quote:${ip}`, 60, 15);
      else if (path === "/contact") await limit(`contact:${ip}`, 8, 60);

      // Checked before the write lock, because it waits for another service.
      if (req.method === "POST" && ["/auth/signup", "/auth/forgot", "/contact"].includes(path)) await human(slug, req.body);
      const outbox: Outbox = { mail: [], texts: [], alerts: [] };
      // Login only adds a session, and hashing is slow, so it does not hold the write lock.
      const unlocked = req.method === "GET" || hit.r.slow || (path === "/auth/login" && deps.mode === "live");
      const run = async (all: Store): Promise<Response> => {
        const conf = await confAt(all, slug);
        if (!conf) throw new HttpError(404, "There is no conference at this address");
        const s = new Scope(all, conf.id);
        const tokenId = req.token ? await sha256(req.token) : null;
        const session = tokenId ? await s.get<Session>("sessions_auth", tokenId) : null;
        const user = session && session.expiresAt > stamp() ? await s.get<S.User>("users", session.userId) : null;
        if (hit.r.access !== "public" && !user) throw new HttpError(401, "Sign in to continue");
        const { access } = hit.r;
        if (access === "site" ? !user!.admin : access !== "public" && access !== "user" && !can(user!.role, access)) throw new HttpError(403, "Your role does not allow this");
        // Acting in a conference makes someone part of it.
        if (user && !unlocked && !/^\/(auth|me|site|notifications)\b/.test(path) && !(await s.get("members", user.id))) await setRole(s, user.id, "member");
        const c: Ctx = { s, all, conf, base: pathOf(conf), body: req.body, params: hit.params, user, me: user!, settings: await loadSettings(s), tokenId, outbox, ...checks(all, conf.id) };
        const body = await hit.r.run(c);
        return { status: 200, body, setToken: c.setToken };
      };
      const res = await (unlocked ? run(deps.store) : deps.store.tx(run));
      // The change is already saved, so a mail outage must not report it as failed.
      const sending = deliver(outbox).catch((e) => console.error("Sending failed:", e));
      if (!deps.background) await sending;
      return res;
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, body: { error: e.message, fields: e.fields } };
      console.error(e);
      return { status: 500, body: { error: "Something went wrong on the server. Try again." } };
    }
  }
  return { handle, makeAdmin };
}
export type App = ReturnType<typeof createApp>;
