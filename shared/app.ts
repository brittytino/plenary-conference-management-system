import { z } from "zod";
import { conferenceConfig } from "../conference.config.js";
import { hashPassword, newId, randomToken, safeEqual, sha256, ticketCode, verifyPassword } from "./crypto.js";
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
export interface Deps {
  store: Store;
  mode: "live" | "demo";
  /** Secret that authorizes creating the first organizer. */
  setupToken?: string;
  /** Trusted public address of the site, used in links. */
  origin?: string;
  sendEmails?: (emails: Email[]) => Promise<void>;
  now?: () => Date;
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
type Access = "public" | "user" | "organizer";
interface Route {
  method: string;
  re: RegExp;
  access: Access;
  run: (c: Ctx) => Promise<unknown>;
}

const SESSION_DAYS = 14;

export function createApp(deps: Deps) {
  const now = deps.now ?? (() => new Date());
  const stamp = () => now().toISOString();
  const emailEnabled = Boolean(deps.sendEmails && deps.origin);
  const routes: Route[] = [];
  const on = (method: string, path: string, access: Access, run: Route["run"]) =>
    routes.push({ method, access, run, re: new RegExp(`^${path.replace(/:\w+/g, "([\\w-]+)")}$`) });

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
    for (const n of ["speakers", "tickets", "sponsors", "committee", "faqs"] as const) (content[n] as S.Speaker[]).sort(byOrder);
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
    const scheduleHidden = !c.settings.schedulePublished && c.user?.role !== "organizer";
    if (scheduleHidden) content.sessions = [];
    return { settings: c.settings, content, me: c.user && strip(c.user), needsSetup: !installed, emailEnabled, scheduleHidden };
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
    return { valid: true, name: r.badgeName, affiliation: r.affiliation, attended: Boolean(r.checkedInAt) };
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

  /* ---------- workspace ---------- */

  on("GET", "/workspace", "user", async (c): Promise<S.Workspace> => {
    const { s, me } = c;
    const organizer = me.role === "organizer";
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
    if (organizer) {
      const [users, registrations, messages, activity] = await Promise.all([
        s.list<S.User>("users"),
        s.list<S.Registration>("registrations"),
        s.list<S.Message>("messages"),
        s.list<S.Activity>("activity"),
      ]);
      org = {
        users: newest(users).map(strip),
        registrations: newest(registrations),
        // Organizers who are authors must not see who reviews their own paper.
        submissions: submissions.map((p) => (mine.has(p.id) ? { ...p, reviewerIds: [] } : p)),
        reviews: reviews.filter((r) => !mine.has(r.submissionId)),
        messages: newest(messages),
        activity: newest(activity).slice(0, 60),
        feedback: newest(feedback),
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

  /* ---------- registration ---------- */

  on("POST", "/registrations", "user", async (c) => {
    const b = parse(S.registrationSchema, c.body);
    if (!c.settings.registrationOpen) bad("Registration is closed");
    const ticket = await need<S.Ticket>(c.s, "tickets", b.ticketId, "Ticket");
    if (!ticket.active) bad("This ticket is no longer on sale");
    if ((await c.s.find<S.Registration>("registrations", "userId", c.me.id)).some((r) => r.status !== "cancelled"))
      bad("You are already registered");
    if (ticket.quantity > 0) {
      const sold = (await c.s.find<S.Registration>("registrations", "ticketId", ticket.id)).filter((r) => r.status !== "cancelled");
      if (sold.length >= ticket.quantity) bad("This ticket is sold out");
    }
    const free = ticket.price === 0;
    const reg: S.Registration = {
      ...b, id: newId(), createdAt: stamp(), userId: c.me.id, email: c.me.email, ticketName: ticket.name, price: ticket.price,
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
  on("POST", "/registrations/cancel", "user", async (c) => {
    const r = (await c.s.find<S.Registration>("registrations", "userId", c.me.id)).find((x) => x.status !== "cancelled");
    if (!r) return bad("You are not registered", 404);
    if (r.checkedInAt) bad("You have already checked in");
    await c.s.put("registrations", { ...r, status: "cancelled" } as S.Registration);
    await log(c, "cancelled their registration");
    return { ok: true };
  });
  on("PATCH", "/registrations/:id", "organizer", async (c) => {
    const { status } = parse(z.object({ status: z.enum(["pending", "confirmed", "cancelled"]) }), c.body);
    const r = await need<S.Registration>(c.s, "registrations", c.params[0]!, "Registration");
    if (r.status === status) return r;
    if (r.status === "cancelled") {
      const others = await c.s.find<S.Registration>("registrations", "userId", r.userId);
      if (others.some((o) => o.id !== r.id && o.status !== "cancelled")) bad("This person has a newer registration");
      const ticket = await c.s.get<S.Ticket>("tickets", r.ticketId);
      const sold = (await c.s.find<S.Registration>("registrations", "ticketId", r.ticketId)).filter((o) => o.status !== "cancelled");
      if (ticket && ticket.quantity > 0 && sold.length >= ticket.quantity) bad("This ticket is sold out");
    }
    const next: S.Registration = { ...r, status, checkedInAt: status === "confirmed" ? r.checkedInAt : null };
    await c.s.put("registrations", next);
    await log(c, `marked ${r.badgeName}'s registration as ${status}`);
    const user = await c.s.get<S.User>("users", r.userId);
    if (user && status !== "pending")
      await notify(
        c, [user], status === "confirmed" ? "Your place is confirmed" : "Your registration was cancelled",
        status === "confirmed" ? `Your ${r.ticketName} ticket is ready.` : "Contact the organizers if this is a mistake.", "/dashboard/ticket",
      );
    return next;
  });
  on("POST", "/checkin", "organizer", async (c) => {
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
  on("POST", "/submissions/:id/assign", "organizer", async (c) => {
    const { reviewerIds } = parse(z.object({ reviewerIds: z.array(z.string().max(60)).max(20) }), c.body);
    const p = await need<S.Submission>(c.s, "submissions", c.params[0]!, "Submission");
    if (isAuthor(p, c.me)) bad("You are an author of this paper, so another organizer must handle it", 403);
    if (p.status !== "submitted" && p.status !== "under_review") bad("This submission already has a decision");
    const ids = [...new Set(reviewerIds)];
    const reviewers = await Promise.all(ids.map((id) => need<S.User>(c.s, "users", id, "Reviewer")));
    for (const r of reviewers) {
      if (r.role === "member") bad(`${r.name} is not a reviewer`);
      if (isAuthor(p, r)) bad(`${r.name} is an author of this paper`);
    }
    const done = (await c.s.find<S.Review>("reviews", "submissionId", p.id)).map((r) => r.reviewerId);
    if (done.some((id) => !ids.includes(id))) bad("A reviewer who has already sent a review cannot be removed");
    await c.s.put("submissions", { ...p, reviewerIds: ids, status: ids.length ? "under_review" : "submitted" } as S.Submission);
    await notify(c, reviewers.filter((r) => !p.reviewerIds.includes(r.id)), "New paper to review", `You were assigned ${num(p)}, "${p.title}".`, "/dashboard/reviews");
    await log(c, `assigned ${ids.length} reviewer${ids.length === 1 ? "" : "s"} to ${num(p)}`);
    return { ok: true };
  });
  on("POST", "/submissions/:id/decision", "organizer", async (c) => {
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
  on("GET", "/files/:id", "user", async (c) => {
    const id = c.params[0]!;
    const p = (await c.s.list<S.Submission>("submissions")).find((x) => x.fileId === id || x.cameraReadyId === id);
    const allowed = p && (p.ownerId === c.me.id || c.me.role === "organizer" || (p.reviewerIds.includes(c.me.id) && p.fileId === id));
    if (!p || !allowed) return bad("File not found", 404);
    const f = await need<StoredFile>(c.s, "files", id, "File");
    const hide = c.settings.doubleBlind && p.ownerId !== c.me.id && c.me.role !== "organizer";
    return { name: hide ? `submission-${p.number}.pdf` : f.name, data: f.data };
  });

  /* ---------- organizer tools ---------- */

  on("PUT", "/settings", "organizer", async (c) => {
    const value = parse(S.settingsSchema, c.body);
    await c.s.put("settings", { id: "main", createdAt: stamp(), value } as Doc<S.Settings>);
    await log(c, "updated the settings");
    return value;
  });
  const contentName = (v: string) => (S.CONTENT_NAMES.includes(v as S.ContentName) ? (v as S.ContentName) : bad("Not found", 404));
  on("POST", "/content/:name", "organizer", async (c) => {
    const name = contentName(c.params[0]!);
    const rec = { ...parse(S.contentSchemas[name], c.body), id: newId(), createdAt: stamp() };
    await c.s.put(name, rec);
    await log(c, `added to ${name}`);
    return rec;
  });
  on("PUT", "/content/:name/:id", "organizer", async (c) => {
    const name = contentName(c.params[0]!);
    const cur = await need(c.s, name, c.params[1]!, "Item");
    const rec = { ...parse(S.contentSchemas[name], c.body), id: cur.id, createdAt: cur.createdAt };
    await c.s.put(name, rec);
    await log(c, `edited ${name}`);
    return rec;
  });
  on("DELETE", "/content/:name/:id", "organizer", async (c) => {
    const name = contentName(c.params[0]!);
    const id = c.params[1]!;
    if (name === "tickets" && (await c.s.find("registrations", "ticketId", id)).length)
      bad("People have registered with this ticket. Turn off “On sale” instead.");
    if (name === "speakers")
      for (const x of await c.s.list<S.Session>("sessions"))
        if (x.speakerIds.includes(id)) await c.s.put("sessions", { ...x, speakerIds: x.speakerIds.filter((y) => y !== id) } as S.Session);
    await c.s.delete(name, id);
    if (name === "sessions") await c.s.deleteWhere("feedback", "sessionId", id);
    await log(c, `deleted from ${name}`);
    return { ok: true };
  });
  on("PATCH", "/users/:id", "organizer", async (c) => {
    const { role } = parse(z.object({ role: z.enum(S.ROLES) }), c.body);
    const u = await need<S.User>(c.s, "users", c.params[0]!, "User");
    if (u.id === c.me.id) bad("You cannot change your own role");
    await c.s.put("users", { ...u, role } as S.User);
    await log(c, `made ${u.name} ${role === "organizer" ? "an" : "a"} ${role}`);
    return { ok: true };
  });
  on("DELETE", "/users/:id", "organizer", async (c) => {
    const u = await need<S.User>(c.s, "users", c.params[0]!, "User");
    if (u.id === c.me.id) bad("You cannot delete your own account");
    const subs = await c.s.list<S.Submission>("submissions");
    if (subs.some((p) => p.ownerId === u.id || p.reviewerIds.includes(u.id))) bad("This person has submissions or review assignments");
    for (const n of ["sessions_auth", "resets", "registrations", "notifications", "feedback"]) await c.s.deleteWhere(n, "userId", u.id);
    await c.s.delete("bookmarks", u.id);
    await c.s.delete("users", u.id);
    await log(c, `deleted ${u.name}'s account`);
    return { ok: true };
  });
  on("POST", "/users/:id/reset-link", "organizer", async (c) => {
    const u = await need<S.User>(c.s, "users", c.params[0]!, "User");
    await log(c, `created a password reset link for ${u.name}`);
    return { path: `/reset#${await resetToken(c.s, u.id, 24)}` };
  });
  on("PATCH", "/messages/:id", "organizer", async (c) => {
    const { status } = parse(z.object({ status: z.enum(["new", "done"]) }), c.body);
    await c.s.put("messages", { ...(await need<S.Message>(c.s, "messages", c.params[0]!, "Message")), status } as S.Message);
    return { ok: true };
  });
  on("DELETE", "/messages/:id", "organizer", async (c) => {
    await c.s.delete("messages", c.params[0]!);
    return { ok: true };
  });
  on("POST", "/broadcast", "organizer", async (c) => {
    const b = parse(S.broadcastSchema, c.body);
    let users = await c.s.list<S.User>("users");
    if (b.audience === "reviewers") users = users.filter((u) => u.role === "reviewer");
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
  on("GET", "/export", "organizer", async (c) => {
    const content = await loadContent(c.s);
    for (const t of content.tickets) delete t.remaining;
    return { app: "plenary", version: 1, settings: c.settings, content };
  });
  on("POST", "/import", "organizer", async (c) => {
    const rec = { id: z.string().regex(/^[\w-]{1,60}$/), createdAt: z.iso.datetime() };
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
      else if (path === "/contact") await limit(`contact:${ip}`, 8, 60);

      const mail: Email[] = [];
      const run = async (s: Store): Promise<Response> => {
        const tokenId = req.token ? await sha256(req.token) : null;
        const session = tokenId ? await s.get<Session>("sessions_auth", tokenId) : null;
        const user = session && session.expiresAt > stamp() ? await s.get<S.User>("users", session.userId) : null;
        if (hit.r.access !== "public" && !user) throw new HttpError(401, "Sign in to continue");
        if (hit.r.access === "organizer" && user!.role !== "organizer") throw new HttpError(403, "Only organizers can do this");
        const c: Ctx = { s, body: req.body, params: hit.params, user, me: user!, settings: await loadSettings(s), tokenId, mail };
        const body = await hit.r.run(c);
        return { status: 200, body, setToken: c.setToken };
      };
      // Login only adds a session, and hashing is slow, so it does not hold the write lock.
      const unlocked = req.method === "GET" || (path === "/auth/login" && deps.mode === "live");
      const res = await (unlocked ? run(deps.store) : deps.store.tx(run));
      // The change is already saved, so a mail outage must not report it as failed.
      if (mail.length && deps.sendEmails) await deps.sendEmails(mail).catch((e) => console.error("Email failed:", e));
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
