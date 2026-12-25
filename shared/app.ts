import { z } from "zod";
import { conferenceConfig } from "../conference.config.js";
import { hashPassword, newId, randomToken, safeEqual, sha256, ticketCode, verifyPassword } from "./crypto.js";
import { quote, saleState, toMinor } from "./pricing.js";
import { can, isStaff, ROLE_INFO, type Cap } from "./roles.js";
import * as S from "./schema.js";
import { sampleContent } from "./seed.js";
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

export interface Email {
  to: string;
  subject: string;
  text: string;
}
export interface PaymentProvider {
  id: string;
  label: string;
  create(o: { amount: number; currency: string; description: string; reference: string; name: string; email: string; returnUrl: string }): Promise<{ id: string; url: string }>;
  status(id: string): Promise<{ paid: boolean; minor: number; currency: string }>;
  /** Finds our payment id in a webhook. The status is then fetched, never trusted. */
  webhookId(body: unknown): unknown;
}
export interface Deps {
  payments?: PaymentProvider[];
  store: Store;
  mode: "live" | "demo";
  /** Secret that authorizes creating the first organizer. */
  setupToken?: string;
  /** Trusted public address of the site, used in links. */
  origin?: string;
  sendEmails?: (emails: Email[]) => Promise<void>;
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
  provider: string;
  registrationId: string;
  minor: number;
  currency: string;
  url: string;
  paid: boolean;
}
interface StoredFile extends S.Rec {
  name: string;
  data: string;
}
interface Ctx {
  s: Store;
  body: unknown;
  params: string[];
  user: S.User | null;
  me: S.User;
  settings: S.Settings;
  tokenId: string | null;
  mail: Email[];
  setToken?: string | null;
}
type Access = "public" | "user" | Cap;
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
  const emailEnabled = Boolean(deps.sendEmails && deps.origin);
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
  const strip = ({ passwordHash: _hash, ...u }: S.User): S.PublicUser => u;
  const loadSettings = async (s: Store): Promise<S.Settings> => ({
    ...conferenceConfig,
    ...(await s.get<Doc<Partial<S.Settings>>>("settings", "main"))?.value,
  });
  const log = (c: Ctx, text: string, actor = c.user?.name ?? "Visitor") =>
    c.s.put("activity", { id: newId(), createdAt: stamp(), actor, text } as S.Activity);

  async function notify(c: Ctx, users: S.User[], title: string, body: string, link: string) {
    await c.s.putMany(
      "notifications",
      users.map((u) => ({ id: newId(), createdAt: stamp(), userId: u.id, title, body, link, read: false }) as S.Notification),
    );
    if (emailEnabled)
      for (const u of users)
        c.mail.push({
          to: u.email,
          subject: `${title} · ${c.settings.name}`,
          text: `Hello ${u.name},\n\n${body}\n\n${deps.origin}${link}\n\n${c.settings.name}`,
        });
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
    const [content, installed] = await Promise.all([loadContent(c.s), c.s.get("settings", "installed")]);
    const scheduleHidden = !c.settings.schedulePublished && !can(c.user?.role, "content");
    if (scheduleHidden) content.sessions = [];
    const papers = c.settings.papersPublished
      ? (await c.s.list<S.Submission>("submissions")).filter((p) => p.status === "accepted").sort((a, b) => a.number - b.number).map((p): S.PublicPaper => ({
          id: p.id, number: p.number, title: p.title, abstract: p.abstract, topic: p.topic, type: p.type, keywords: p.keywords,
          authors: p.authors.map(({ name, affiliation }) => ({ name, affiliation })), fileId: p.cameraReadyId,
        }))
      : [];
    return {
      settings: c.settings, content, papers, me: c.user && strip(c.user), needsSetup: !installed, emailEnabled, scheduleHidden,
      payments: deps.origin ? (deps.payments ?? []).map(({ id, label }) => ({ id, label })) : [],
    };
  });

  on("POST", "/setup", "public", async (c) => {
    const b = parse(S.setupSchema, c.body);
    if (!deps.setupToken) bad("Set the SETUP_TOKEN environment variable, then redeploy", 403);
    if (!safeEqual(await sha256(b.token), await sha256(deps.setupToken!))) bad("That setup token is not correct", 403);
    if (await c.s.get("settings", "installed")) bad("This site is already set up");
    const user = await createUser(c, b, "organizer");
    await c.s.put("settings", { id: "installed", createdAt: stamp(), value: true } as Doc<boolean>);
    await c.s.put("settings", { id: "main", createdAt: stamp(), value: conferenceConfig } as Doc<S.Settings>);
    if (b.sample) for (const [n, rows] of Object.entries(sampleContent())) await c.s.putMany(n, rows);
    await startSession(c, user.id);
    return { ok: true };
  });

  on("POST", "/contact", "public", async (c) => {
    const b = parse(S.contactSchema, c.body);
    await c.s.put("messages", { ...b, id: newId(), createdAt: stamp(), status: "new" } as S.Message);
    if (emailEnabled)
      c.mail.push({ to: c.settings.contactEmail, subject: `Contact form: ${b.subject}`, text: `${b.name} <${b.email}>\n\n${b.body}` });
    return { ok: true };
  });

  on("GET", "/verify/:code", "public", async (c) => {
    const [r] = await c.s.find<S.Registration>("registrations", "code", c.params[0]!.toUpperCase());
    if (!r || r.status !== "confirmed") return { valid: false };
    const papers = r.checkedInAt ? (await c.s.find<S.Submission>("submissions", "ownerId", r.userId)).filter((p) => p.status === "accepted").map((p) => p.title) : [];
    return { valid: true, name: r.badgeName, affiliation: r.affiliation, attended: Boolean(r.checkedInAt), papers };
  });

  /* ---------- accounts ---------- */

  async function createUser(c: Ctx, b: z.infer<typeof S.signupSchema>, role: S.Role) {
    if ((await c.s.find("users", "email", b.email)).length) bad("An account with this email already exists. Sign in instead.");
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
      passwordHash: await hashPassword(b.password),
    };
    await c.s.put("users", user);
    return user;
  }
  on("POST", "/auth/signup", "public", async (c) => {
    if (!(await c.s.get("settings", "installed"))) bad("This site is not set up yet", 403);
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
    if (!emailEnabled) bad("Password emails are not set up on this site. Contact the organizers for a reset link.");
    const [user] = await c.s.find<S.User>("users", "email", parse(S.forgotSchema, c.body).email);
    if (user)
      c.mail.push({
        to: user.email,
        subject: `Reset your ${c.settings.name} password`,
        text: `Hello ${user.name},\n\nUse this link within 2 hours to choose a new password:\n${deps.origin}/reset#${await resetToken(c.s, user.id, 2)}\n\nIf you did not ask for this, ignore this email.`,
      });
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
    await startSession(c, user.id);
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
    const of = <T extends S.Rec>(n: string) => c.s.find<T>(n, "userId", c.me.id);
    const [registrations, notifications, feedback, questions, submissions, bookmarks] = await Promise.all([
      of("registrations"), of("notifications"), of("feedback"), of("questions"), c.s.find<S.Submission>("submissions", "ownerId", c.me.id), c.s.get("bookmarks", c.me.id),
    ]);
    return { account: strip(c.me), registrations, submissions: submissions.map(({ reviewerIds: _r, ...p }) => p), feedback, questions, notifications, bookmarks };
  });
  on("POST", "/me/delete", "user", async (c) => {
    const { password } = parse(z.object({ password: z.string().max(200).default("") }), c.body);
    if (c.me.passwordHash && !(await verifyPassword(password, c.me.passwordHash))) bad("The password is not correct", 403);
    if (c.me.role === "organizer") bad("Ask another administrator to change your role first");
    if (await activeReg(c.s, c.me.id)) bad("Cancel your registration first");
    await removeUser(c.s, c.me);
    c.setToken = null;
    return { ok: true };
  });
  /** Invoices are accounting records, so cancelled paid registrations stay. */
  async function removeUser(s: Store, u: S.User) {
    const subs = await s.list<S.Submission>("submissions");
    if (subs.some((p) => p.ownerId === u.id || p.reviewerIds.includes(u.id))) bad("Accounts with papers or review assignments cannot be deleted");
    for (const r of await s.find<S.Registration>("registrations", "userId", u.id)) if (!r.invoice) await s.delete("registrations", r.id);
    for (const n of ["sessions_auth", "resets", "notifications", "feedback", "questions"]) await s.deleteWhere(n, "userId", u.id);
    await s.delete("bookmarks", u.id);
    await s.delete("users", u.id);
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
    return {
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
    const b = parse(S.registrationSchema, c.body);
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
    await log(c, `registered for ${ticket.name}`);
    await notify(
      c, [c.me], free ? "Your place is confirmed" : "Registration received",
      free ? `Your ${ticket.name} ticket is ready.` : `Your code is ${reg.code}. ${c.settings.paymentInstructions}`, "/dashboard/ticket",
    );
    return reg;
  });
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

  const provider = (id: string) => (deps.origin && deps.payments?.find((p) => p.id === id)) || bad("This payment method is not available", 404);
  on("POST", "/payments/:provider", "user", async (c) => {
    const p = provider(c.params[0]!) as PaymentProvider;
    const r = await activeReg(c.s, c.me.id);
    if (r?.status !== "pending") return bad("There is no payment due");
    const currency = r.quote.currency, minor = toMinor(r.price, currency);
    const old = (await c.s.find<Payment>("payments", "registrationId", r.id)).find((x) => x.provider === p.id && x.minor === minor && !x.paid && now().getTime() - Date.parse(x.createdAt) < 20 * 60_000);
    if (old) return { url: old.url };
    const made = await p.create({ amount: r.price, currency, description: `${c.settings.name}: ${r.ticketName}`, reference: newId(), name: r.badgeName, email: r.email, returnUrl: `${deps.origin}/dashboard/ticket?paid=1` }).catch((e) => {
      console.error("Payment:", e);
      return bad("The payment page could not open. Try again or choose another way to pay.", 502);
    });
    await deps.store.tx((s) => s.put("payments", { id: made.id, createdAt: stamp(), provider: p.id, registrationId: r.id, minor, currency, url: made.url, paid: false } as Payment));
    return { url: made.url };
  }, true);
  async function settle(c: Ctx, id: string) {
    const open = await deps.store.get<Payment>("payments", id);
    if (!open || open.paid) return;
    const st = await (provider(open.provider) as PaymentProvider).status(id);
    if (!st.paid || st.minor !== open.minor || st.currency !== open.currency) return;
    await deps.store.tx(async (s) => {
      const pay = await s.get<Payment>("payments", id);
      const r = pay && (await s.get<S.Registration>("registrations", pay.registrationId));
      if (!pay || pay.paid) return;
      await s.put("payments", { ...pay, paid: true } as Payment);
      const inner: Ctx = { ...c, s };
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
    return { status: (await activeReg(deps.store, c.me.id))?.status ?? null };
  }, true);
  on("POST", "/webhooks/:provider", "public", async (c) => {
    const id = (provider(c.params[0]!) as PaymentProvider).webhookId(c.body);
    if (typeof id === "string") await settle(c, id);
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
    if ((await c.s.find("users", "email", b.email)).length) bad("An account with this email already exists. Change its role instead.");
    const u: S.User = { ...b, id: newId(), createdAt: stamp(), country: "", bio: "", expertise: [], passwordHash: "invited" };
    await c.s.put("users", u);
    await log(c, `invited ${u.name} as ${ROLE_INFO[u.role].label}`);
    const path = `/reset#${await resetToken(c.s, u.id, 24 * 7)}`;
    if (emailEnabled) c.mail.push({ to: u.email, subject: `Your ${c.settings.name} account`, text: `Hello ${u.name},\n\n${c.me.name} invited you to ${c.settings.name} as ${ROLE_INFO[u.role].label}. Choose a password within 7 days:\n${deps.origin}${path}` });
    return { path };
  });
  on("PATCH", "/users/:id", "admin", async (c) => {
    const { role } = parse(z.object({ role: z.enum(S.ROLES) }), c.body);
    const u = await need<S.User>(c.s, "users", c.params[0]!, "User");
    if (u.id === c.me.id) bad("You cannot change your own role");
    await c.s.put("users", { ...u, role } as S.User);
    await log(c, `changed the role of ${u.name} to ${ROLE_INFO[role].label}`);
    return { ok: true };
  });
  on("DELETE", "/users/:id", "admin", async (c) => {
    const u = await need<S.User>(c.s, "users", c.params[0]!, "User");
    if (u.id === c.me.id) bad("You cannot delete your own account");
    if (await activeReg(c.s, u.id)) bad("Cancel this person's registration first");
    await removeUser(c.s, u);
    await log(c, `deleted ${u.name}'s account`);
    return { ok: true };
  });
  on("POST", "/users/:id/reset-link", "admin", async (c) => {
    const u = await need<S.User>(c.s, "users", c.params[0]!, "User");
    await log(c, `created a password reset link for ${u.name}`);
    return { path: `/reset#${await resetToken(c.s, u.id, 24)}` };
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
    await notify(c, users, b.title, b.body, "/dashboard/notifications");
    await log(c, `messaged ${users.length} ${users.length === 1 ? "person" : "people"}`);
    return { count: users.length };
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
    if (raw?.settings) raw.settings = { ...conferenceConfig, ...raw.settings }; // files from older versions lack newer settings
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

  /* ---------- dispatch ---------- */

  async function handle(req: Request): Promise<Response> {
    try {
      const path = req.path.replace(/\/+$/, "") || "/";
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
      else if (path === "/setup") await limit(`setup:${ip}`, 10, 15);
      else if (path === "/quote") await limit(`quote:${ip}`, 60, 15);
      else if (path === "/contact") await limit(`contact:${ip}`, 8, 60);

      const mail: Email[] = [];
      const run = async (s: Store): Promise<Response> => {
        const tokenId = req.token ? await sha256(req.token) : null;
        const session = tokenId ? await s.get<Session>("sessions_auth", tokenId) : null;
        const user = session && session.expiresAt > stamp() ? await s.get<S.User>("users", session.userId) : null;
        if (hit.r.access !== "public" && !user) throw new HttpError(401, "Sign in to continue");
        if (hit.r.access !== "public" && hit.r.access !== "user" && !can(user!.role, hit.r.access)) throw new HttpError(403, "Your role does not allow this");
        const c: Ctx = { s, body: req.body, params: hit.params, user, me: user!, settings: await loadSettings(s), tokenId, mail };
        const body = await hit.r.run(c);
        return { status: 200, body, setToken: c.setToken };
      };
      // Login only adds a session, and hashing is slow, so it does not hold the write lock.
      const unlocked = req.method === "GET" || hit.r.slow || (path === "/auth/login" && deps.mode === "live");
      const res = await (unlocked ? run(deps.store) : deps.store.tx(run));
      // The change is already saved, so a mail outage must not report it as failed.
      if (mail.length && deps.sendEmails) {
        const sending = deps.sendEmails(mail).catch((e) => console.error("Email failed:", e));
        if (!deps.background) await sending;
      }
      return res;
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, body: { error: e.message, fields: e.fields } };
      console.error(e);
      return { status: 500, body: { error: "Something went wrong on the server. Try again." } };
    }
  }
  return { handle };
}
export type App = ReturnType<typeof createApp>;
