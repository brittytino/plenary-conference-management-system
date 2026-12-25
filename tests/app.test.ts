import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { resendMailer } from "../server/email.js";
import { connect, postgresStore } from "../server/postgres.js";
import { razorpay, stripe } from "../server/payments.js";
import { createApp, type Email, type PaymentProvider } from "../shared/app.js";
import { conferenceConfig } from "../conference.config.js";
import { quote, toMinor } from "../shared/pricing.js";
import type { Bootstrap, PublicQuestion, Registration, Role, SiteAdmin, Submission, Workspace } from "../shared/schema.js";
import { settingsSchema } from "../shared/schema.js";
import { starterSettings } from "../shared/starter.js";
import { MemoryStore, type Store } from "../shared/store.js";

const PDF = Buffer.from("%PDF-1.4 test").toString("base64");
const password = "correct horse battery";

const backends: Record<string, () => Promise<Store>> = {
  memory: async () => new MemoryStore(),
  // Uses a real server when TEST_DATABASE_URL is set, otherwise embedded Postgres.
  postgres: async () => postgresStore(await connect(process.env.TEST_DATABASE_URL ?? "pglite:memory")),
};

for (const [name, open] of Object.entries(backends))
  describe(name, async () => {
    const mails: Email[] = [];
    let clock = new Date("2027-03-01T12:00:00Z");
    const paid = new Map<string, { paid: boolean; minor: number; currency: string }>();
    const bank: PaymentProvider = {
      id: "bank", label: "Test bank",
      create: async (o) => { const id = `pay_${paid.size + 1}`; paid.set(id, { paid: false, minor: toMinor(o.amount, o.currency), currency: o.currency }); return { id, url: `https://bank.test/${id}` }; },
      status: async (id) => paid.get(id)!,
      webhookId: (b) => (b as { id?: unknown })?.id,
    };
    const store = await open();
    const app = createApp({ store, mode: "live", setupToken: "let-me-in", origin: "https://conf.test", sendEmails: async (m) => void mails.push(...m), payments: [bank], now: () => clock });
    const as = (token?: string | null) => async (method: string, path: string, body?: unknown) =>
      (await app.handle({ method, path, body, token, ip: "1.1.1.1" })) as { status: number; body: never; setToken?: string | null };
    const visitor = as();
    const signup = async (n: string) => {
      const r = await visitor("POST", "/auth/signup", { name: n, email: `${n}@test.org`, password });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return as(r.setToken);
    };
    const boot = async (who = visitor) => (await who("GET", "/bootstrap")).body as Bootstrap;
    const work = async (who: typeof visitor) => (await who("GET", "/workspace")).body as Workspace;
    let chair: typeof visitor, author: typeof visitor, reviewer: typeof visitor, other: typeof visitor;
    const paper = { title: "A paper", abstract: "x".repeat(60), keywords: [], topic: "Methods and theory", type: "Poster", authors: [{ name: "author", email: "author@test.org", affiliation: "" }] };

    test("setup needs the token and works once", async () => {
      assert.equal((await boot()).needsSetup, true);
      const body = { name: "chair", email: "chair@test.org", password, sample: true };
      assert.equal((await visitor("POST", "/auth/signup", body)).status, 403);
      assert.equal((await visitor("POST", "/setup", { ...body, token: "wrong" })).status, 403);
      const ok = await visitor("POST", "/setup", { ...body, token: "let-me-in" });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      chair = as(ok.setToken);
      assert.equal((await visitor("POST", "/setup", { ...body, token: "let-me-in" })).status, 409);
      const b = await boot(chair);
      assert.equal(b.me?.role, "organizer");
      assert.ok(!("passwordHash" in b.me!));
      assert.ok(b.content.sessions.length > 10);
    });

    test("accounts: unique email, login, logout, role checks", async () => {
      [author, reviewer, other] = [await signup("author"), await signup("reviewer"), await signup("other")];
      assert.equal((await visitor("POST", "/auth/signup", { name: "a", email: "AUTHOR@test.org", password })).status, 409);
      assert.equal((await visitor("POST", "/auth/login", { email: "author@test.org", password: "nope" })).status, 401);
      const login = await visitor("POST", "/auth/login", { email: "author@test.org", password });
      assert.equal(login.status, 200);
      await as(login.setToken)("POST", "/auth/logout");
      assert.equal((await as(login.setToken)("GET", "/workspace")).status, 401);
      assert.equal((await author("PUT", "/settings", {})).status, 403);
      assert.equal((await visitor("GET", "/workspace")).status, 401);
      assert.equal((await author("GET", "/export")).status, 403);
      assert.equal((await visitor("POST", "/auth/demo/organizer")).status, 404);
      assert.equal((await work(author)).organizer, null);
    });

    test("registration: capacity, payment, check-in, certificate code", async () => {
      const t = (await chair("POST", "/content/tickets", { name: "One seat", price: 10, quantity: 1 })).body as { id: string };
      const both = await Promise.all([author, other].map((u) => u("POST", "/registrations", { ticketId: t.id, badgeName: "Someone" })));
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], "only one person gets the last seat");
      const reg = both.find((r) => r.status === 200)!.body as { id: string; code: string; status: string };
      assert.equal(reg.status, "pending");
      assert.equal((await chair("POST", "/checkin", { code: reg.code })).status, 409);
      assert.equal(((await visitor("GET", `/verify/${reg.code}`)).body as { valid: boolean }).valid, false);
      await chair("PATCH", `/registrations/${reg.id}`, { status: "confirmed" });
      assert.equal(((await chair("POST", "/checkin", { code: reg.code.toLowerCase() })).body as { already: boolean }).already, false);
      assert.equal(((await chair("POST", "/checkin", { code: reg.code })).body as { already: boolean }).already, true);
      assert.equal(((await visitor("GET", `/verify/${reg.code}`)).body as { attended: boolean }).attended, true);
      assert.equal((await chair("DELETE", `/content/tickets/${t.id}`)).status, 409);
      assert.equal((await boot()).content.tickets.find((x) => x.id === t.id)?.remaining, 0);
    });

    test("roles: each one reaches only its own area", async () => {
      const invited = await chair("POST", "/users", { name: "team", email: "team@test.org", role: "volunteer" });
      const token = (invited.body as { path: string }).path.split("#")[1];
      assert.equal((await visitor("POST", "/auth/login", { email: "team@test.org", password: "invited" })).status, 401);
      const team = as((await visitor("POST", "/auth/reset", { token, password })).setToken);
      const { id } = (await boot(team)).me!;
      const page = { title: "P", slug: "p", body: "b" };
      const tries: Record<string, [string, string, unknown]> = {
        checkin: ["POST", "/checkin", { code: "NOPE" }], price: ["POST", "/content/tickets", { name: "T", price: 1 }], coupon: ["POST", "/coupons", { code: "A" }],
        page: ["POST", "/content/faqs", { question: "Q", answer: "A" }], update: ["POST", "/broadcast", { title: "" }], decide: ["POST", "/submissions/none/decision", { decision: "accepted" }], settings: ["PUT", "/settings", {}], invite: ["POST", "/users", {}],
      };
      const allowed: Partial<Record<Role, string[]>> = { member: [], reviewer: [], volunteer: ["checkin"], finance: ["checkin", "price", "coupon"], editor: ["page", "update"], chair: ["decide"] };
      for (const [role, can] of Object.entries(allowed)) {
        assert.equal((await chair("PATCH", `/users/${id}`, { role })).status, 200);
        for (const [what, [m, path, body]] of Object.entries(tries)) assert.equal((await team(m, path, body)).status !== 403, can.includes(what), `${role} / ${what}`);
        const o = (await work(team)).organizer;
        assert.equal(Boolean(o?.users.length), role === "chair", `${role} sees people`);
        assert.equal(Boolean(o?.messages.length), false);
        if (role === "volunteer") assert.ok(o!.registrations.length && o!.registrations.every((r) => !r.invoice && !r.price && !r.billingAddress));
      }
      await chair("POST", "/content/pages", page);
      assert.equal((await chair("POST", "/content/pages", page)).status, 409, "page addresses are unique");
    });

    test("discounts, tax invoice, reference and refund", async () => {
      const buyer = await signup("buyer");
      const t = (await chair("POST", "/content/tickets", { name: "Taxed", price: 1000 })).body as { id: string };
      const soon = (await chair("POST", "/content/tickets", { name: "Later", price: 5, from: "2027-04-01" })).body as { id: string };
      await chair("POST", "/coupons", { code: "half", percent: 50, limit: 1 });
      assert.equal((await buyer("POST", "/registrations", { ticketId: soon.id, badgeName: "b" })).status, 409);
      assert.equal((await buyer("POST", "/registrations", { ticketId: t.id, badgeName: "b", coupon: "WRONG" })).status, 422);
      const r = (await buyer("POST", "/registrations", { ticketId: t.id, badgeName: "b", coupon: "half", billingTaxId: "X1" })).body as Registration;
      assert.equal(r.price, 500);
      assert.deepEqual(r.quote.taxes.map((x) => x.amount), [38.14, 38.14]);
      const late = await signup("late");
      assert.equal((await late("POST", "/quote", { ticketId: t.id, coupon: "HALF" })).status, 422, "the code is used up");
      assert.equal((await buyer("POST", "/registrations/reference", { reference: "UTR 12345" })).status, 200);
      assert.equal((await chair("PATCH", `/registrations/${r.id}`, { status: "confirmed" })).status, 200);
      const done = (await work(buyer)).registration!;
      assert.match(done.invoice!.number, /^MER27-\d{4}$/);
      assert.equal(done.paidVia, "reference UTR 12345");
      assert.equal((await chair("PATCH", `/registrations/${r.id}`, { status: "confirmed", refunded: true })).status, 409);
      await chair("PATCH", `/registrations/${r.id}`, { status: "cancelled" });
      assert.equal((await chair("PATCH", `/registrations/${r.id}`, { status: "cancelled", refunded: true })).status, 200);
    });

    test("online payment counts only when the provider says so", async () => {
      const buyer = await signup("onliner");
      const t = (await chair("POST", "/content/tickets", { name: "Dollar", price: 250, currency: "USD" })).body as { id: string };
      const r = (await buyer("POST", "/registrations", { ticketId: t.id, badgeName: "b" })).body as Registration;
      const first = (await buyer("POST", "/payments/bank")).body as { url: string };
      assert.deepEqual((await buyer("POST", "/payments/bank")).body, first, "a second click reuses the payment");
      const id = first.url.split("/").pop()!;
      const status = async () => ((await buyer("POST", "/payments")).body as { status: string }).status;
      await visitor("POST", "/webhooks/bank", { id });
      assert.equal(await status(), "pending", "a forged webhook changes nothing");
      paid.set(id, { paid: true, minor: 100, currency: "USD" });
      assert.equal(await status(), "pending", "the amount must match");
      paid.set(id, { paid: true, minor: 25000, currency: "USD" });
      await Promise.all([visitor("POST", "/webhooks/bank", { id }), visitor("POST", "/webhooks/bank", { id }), status()]);
      assert.equal(await status(), "confirmed");
      const numbers = (await work(chair)).organizer!.registrations.flatMap((x) => (x.invoice ? [x.invoice.number] : []));
      assert.equal(new Set(numbers).size, numbers.length);
      assert.equal((await work(buyer)).registration!.id, r.id);
      assert.equal((await visitor("POST", "/webhooks/none", { id })).status, 404);
    });

    test("session questions", async () => {
      const sid = (await boot()).content.sessions[0]!.id;
      await author("POST", `/questions/${sid}`, { text: "Why?" });
      const list = async (u = other) => (await u("GET", `/questions/${sid}`)).body as PublicQuestion[];
      const [q] = await list();
      assert.ok(!("userId" in q!));
      await other("POST", `/questions/${q!.id}/vote`);
      assert.deepEqual([(await list())[0]!.votes, (await list())[0]!.voted], [1, true]);
      assert.equal((await other("POST", `/questions/${q!.id}/delete`)).status, 404);
      assert.equal((await author("POST", `/questions/${q!.id}/delete`)).status, 200);
    });

    test("your data: download and delete", async () => {
      const u = await signup("leaver");
      const data = JSON.stringify((await u("GET", "/me/export")).body);
      assert.ok(data.includes("leaver@test.org") && !data.includes("pbkdf2"));
      assert.equal((await u("POST", "/me/delete", { password: "wrong" })).status, 403);
      assert.equal((await u("POST", "/me/delete", { password })).status, 200);
      assert.equal((await u("GET", "/workspace")).status, 401);
    });

    test("several conferences: shared accounts, separate everything else", async () => {
      const at = (who: typeof visitor, slug: string): typeof visitor => (m, p, b) => who(m, `/e/${slug}${p}`, b);
      const local = await signup("local");
      assert.equal((await local("POST", "/site/conferences", { name: "X", slug: "x1" })).status, 403);
      assert.equal((await local("GET", "/site")).status, 403);
      assert.equal((await chair("POST", "/site/conferences", { name: "Second", slug: "Second 2028" })).status, 422);
      const made = await chair("POST", "/site/conferences", { name: "Second", slug: "second", copyFrom: "main" });
      assert.deepEqual(made.body, { path: "/e/second" });
      assert.equal((await chair("POST", "/site/conferences", { name: "Again", slug: "second" })).status, 409);
      const chair2 = at(chair, "second"), local2 = at(local, "second"), out2 = at(visitor, "second");
      const b = await boot(out2);
      assert.equal(b.settings.name, "Second");
      assert.equal(b.settings.registrationOpen, false, "a copy starts closed");
      assert.ok(b.content.tickets.length && b.content.pages.length && !b.content.sessions.length && !b.content.speakers.length);
      assert.equal((await visitor("GET", "/e/nothing/bootstrap")).status, 404);

      // A role in one conference gives nothing in the other.
      const { id } = (await boot(local)).me!;
      assert.equal((await chair2("PATCH", `/users/${id}`, { role: "organizer" })).status, 404, "not a member there yet");
      assert.deepEqual((await chair2("POST", "/users", { name: "l", email: "local@test.org", role: "organizer" })).body, { path: null });
      assert.equal((await boot(local2)).me!.role, "organizer");
      assert.equal((await boot(local)).me!.role, "member");
      assert.equal((await local2("PUT", "/settings", { ...b.settings, registrationOpen: true, name: "Second!" })).status, 200);
      assert.notEqual((await boot()).settings.name, "Second!");
      for (const [m, p, body] of [["GET", "/export"], ["PUT", "/settings", b.settings], ["POST", "/users", {}]] as const) assert.equal((await local(m, p, body)).status, 403);
      // Saving a profile there must not carry the role over.
      await local2("PATCH", "/me", { name: "local", affiliation: "", country: "", bio: "", expertise: [] });
      assert.equal((await boot(local)).me!.role, "member");

      // Its administrators see only its people, and cannot take over accounts used elsewhere.
      const people = (await work(local2)).organizer!.users;
      assert.deepEqual(people.map((u) => u.name).sort(), ["chair", "local"]);
      const authorId = (await boot(author)).me!.id, chairId = (await boot(chair)).me!.id;
      for (const uid of [authorId, chairId]) {
        assert.notEqual((await local2("POST", `/users/${uid}/reset-link`)).status, 200);
        assert.notEqual((await local2("DELETE", `/users/${uid}`)).status, 200);
        assert.notEqual((await local2("PATCH", `/users/${uid}`, { role: "member" })).status, 200);
      }
      const author2 = at(author, "second");
      const free = b.content.tickets.find((t) => t.price === 0)!;
      const reg = (await author2("POST", "/registrations", { ticketId: free.id, badgeName: "a" })).body as Registration;
      assert.equal(reg.status, "confirmed");
      assert.ok(mails.some((m) => m.text.includes("https://conf.test/e/second/dashboard/ticket")));
      assert.equal((await local2("POST", `/users/${authorId}/reset-link`)).status, 403, "the account is used elsewhere too");
      assert.notEqual((await work(author)).registration?.id, reg.id);
      assert.equal(((await visitor("GET", `/verify/${reg.code}`)).body as { valid: boolean }).valid, false);
      assert.equal(((await out2("GET", `/verify/${reg.code}`)).body as { valid: boolean }).valid, true);

      // Paying: the webhook has no conference in it.
      const buyer = await signup("elsewhere"), buyer2 = at(buyer, "second");
      const t = (await chair2("POST", "/content/tickets", { name: "Paid", price: 10, currency: "USD" })).body as { id: string };
      await buyer2("POST", "/registrations", { ticketId: t.id, badgeName: "e" });
      const pay = (await buyer2("POST", "/payments/bank")).body as { url: string };
      const pid = pay.url.split("/").pop()!;
      paid.set(pid, { paid: true, minor: 1000, currency: "USD" });
      await visitor("POST", "/webhooks/bank", { id: pid });
      const done = (await work(buyer2)).registration!;
      assert.equal(done.status, "confirmed");
      assert.equal(done.invoice!.number, "SECOND-0001", "its own invoice numbers");
      const mine = (await buyer("GET", "/me/export")).body as { conferences: { conference: string }[] };
      assert.deepEqual(mine.conferences.map((x) => x.conference).sort(), [(await boot()).settings.name, "Second!"].sort());
      assert.equal((await buyer("POST", "/me/delete", { password })).status, 409, "registered in the other conference");

      // Removing someone from one conference keeps their account.
      await author2("POST", "/registrations/cancel");
      assert.equal((await local2("DELETE", `/users/${authorId}`)).status, 200);
      assert.ok((await boot(author)).me);

      const site = (await chair("GET", "/site")).body as SiteAdmin;
      const sid = site.conferences.find((x) => x.slug === "second")!.id;
      const list = async () => ((await visitor("GET", "/conferences")).body as { conferences: unknown[] }).conferences.length;
      assert.equal(await list(), 1);
      await chair("PATCH", `/site/conferences/${sid}`, { slug: "renamed", listed: true });
      assert.equal(await list(), 2);
      assert.equal((await out2("GET", "/bootstrap")).status, 404);
      assert.equal((await chair("POST", `/site/conferences/${sid}/delete`, { slug: "renamed" })).status, 409, "invoices are kept");
      assert.equal((await chair("POST", "/site/conferences/main/delete", { slug: "main" })).status, 409);

      const third = (await chair("POST", "/site/conferences", { name: "Third", slug: "third" })).body as { path: string };
      const t3 = (await boot((m, p, x) => visitor(m, third.path + p, x))).settings;
      assert.ok(!t3.upiId && !t3.taxId && !t3.taxLines.length, "nothing from the sample conference");
      const id3 = ((await chair("GET", "/site")).body as SiteAdmin).conferences.find((x) => x.slug === "third")!.id;
      assert.equal((await chair("POST", `/site/conferences/${id3}/delete`, { slug: "wrong" })).status, 422);
      assert.equal((await chair("POST", `/site/conferences/${id3}/delete`, { slug: "third" })).status, 200);
      assert.equal((await visitor("GET", "/e/third/bootstrap")).status, 404);
      assert.ok((await boot()).content.tickets.length, "the others are untouched");
    });

    test("site administrators and recovery from the command line", async () => {
      const second = await signup("second-admin");
      assert.equal((await chair("POST", "/site/admins", { email: "second-admin@test.org" })).status, 200);
      const me = (await boot(second)).me!;
      assert.deepEqual([me.role, me.admin], ["organizer", true]);
      assert.equal((await second("DELETE", `/site/admins/${me.id}`)).status, 409);
      assert.equal((await chair("DELETE", `/site/admins/${me.id}`)).status, 200);
      assert.equal((await boot(second)).me!.role, "member");
      assert.equal(await app.makeAdmin("nobody@test.org"), null);
      const token = (await app.makeAdmin("Second-Admin@test.org"))!.split("#")[1];
      const back = as((await visitor("POST", "/auth/reset", { token, password: "a new long password" })).setToken);
      assert.equal((await boot(back)).me!.admin, true);
      await chair("DELETE", `/site/admins/${me.id}`);
    });

    test("submission, blind review and decision", async () => {
      assert.equal((await author("POST", "/submissions", { ...paper, file: { name: "x.pdf", data: "bm90IGEgcGRm" } })).status, 422);
      const made = await author("POST", "/submissions", { ...paper, file: { name: "author-name.pdf", data: PDF } });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      const { id } = made.body as { id: string };
      const users = (await work(chair)).organizer!.users;
      const uid = (n: string) => users.find((u) => u.name === n)!.id;
      assert.equal((await chair("POST", `/submissions/${id}/assign`, { reviewerIds: [uid("reviewer")] })).status, 409);
      await chair("PATCH", `/users/${uid("reviewer")}`, { role: "reviewer" });
      await chair("PATCH", `/users/${uid("author")}`, { role: "reviewer" });
      assert.equal((await chair("POST", `/submissions/${id}/assign`, { reviewerIds: [uid("author")] })).status, 409, "authors cannot review their own paper");
      assert.equal((await chair("POST", `/submissions/${id}/assign`, { reviewerIds: [uid("reviewer")] })).status, 200);
      assert.equal((await author("PATCH", `/submissions/${id}`, paper)).status, 409);

      const [a] = (await work(reviewer)).assignments;
      assert.equal(a!.authors, null);
      assert.ok(!a!.fileName.includes("author"));
      const file = await reviewer("GET", `/files/${a!.fileId}`);
      assert.equal((file.body as { data: string }).data, PDF);
      assert.ok(!(file.body as { name: string }).name.includes("author"));
      assert.equal((await other("GET", `/files/${a!.fileId}`)).status, 404);

      const review = { originality: 4, quality: 4, clarity: 4, relevance: 4, recommendation: "accept", confidence: 3, comments: "Good work, well argued.", confidential: "SECRET" };
      assert.equal((await other("POST", `/reviews/${id}`, review)).status, 404);
      assert.equal((await reviewer("POST", `/reviews/${id}`, review)).status, 200);
      assert.equal((await work(author)).submissions[0]!.reviews.length, 0, "hidden until a decision");
      assert.equal((await author("POST", `/submissions/${id}/camera-ready`, { name: "f.pdf", data: PDF })).status, 409);
      await chair("POST", `/submissions/${id}/decision`, { decision: "accepted", note: "Well done" });
      const seen = JSON.stringify((await work(author)).submissions[0]);
      assert.ok(seen.includes("Good work") && !seen.includes("SECRET") && !seen.includes("reviewerId"));
      assert.equal((await author("POST", `/submissions/${id}/camera-ready`, { name: "f.pdf", data: PDF })).status, 200);
      const mineNow = (await work(author)).submissions[0]!;
      assert.equal((await visitor("GET", `/files/${mineNow.cameraReadyId}`)).status, 200, "the final version is public");
      assert.equal((await visitor("GET", `/files/${mineNow.fileId}`)).status, 404, "the reviewed version is not");
      assert.ok(!JSON.stringify((await boot()).papers).includes("@"), "no emails on the public list");
      const st = (await boot()).settings;
      await chair("PUT", "/settings", { ...st, papersPublished: false });
      assert.equal((await visitor("GET", `/files/${mineNow.cameraReadyId}`)).status, 404);
      await chair("PUT", "/settings", st);
      assert.ok(mails.some((m) => m.to === "author@test.org" && m.subject.startsWith("Decision on paper")));
    });

    test("an organizer who is an author is kept away from the paper", async () => {
      const { id } = (await chair("POST", "/submissions", { ...paper, title: "Chair paper", authors: [{ name: "chair", email: "chair@test.org", affiliation: "" }] })).body as { id: string };
      assert.equal((await chair("POST", `/submissions/${id}/decision`, { decision: "accepted" })).status, 403);
      await store.tx(async (s) => s.put("submissions", { ...(await s.get<Submission>("submissions", id))!, reviewerIds: ["someone"] } as Submission));
      assert.deepEqual((await work(chair)).organizer!.submissions.find((p) => p.id === id)!.reviewerIds, []);
    });

    test("deadline follows the conference time zone", async () => {
      const before = clock;
      clock = new Date("2027-05-14T18:00:00Z"); // 23:30 in Bengaluru
      const login = async () => as((await visitor("POST", "/auth/login", { email: "other@test.org", password })).setToken);
      assert.equal((await (await login())("POST", "/submissions", paper)).status, 200);
      clock = new Date("2027-05-14T19:00:00Z"); // 00:30 the next day
      assert.equal((await (await login())("POST", "/submissions", paper)).status, 409);
      clock = before;
    });

    test("schedule can be hidden, links are checked", async () => {
      const { settings } = await boot();
      assert.equal((await chair("PUT", "/settings", { ...settings, website: "javascript:alert(1)" })).status, 422);
      assert.equal((await chair("PUT", "/settings", { ...settings, schedulePublished: false })).status, 200);
      assert.equal((await boot()).content.sessions.length, 0);
      assert.ok((await boot(chair)).content.sessions.length > 0);
      await chair("PUT", "/settings", settings);
    });

    test("export can be imported again", async () => {
      const file = JSON.parse(JSON.stringify((await chair("GET", "/export")).body)) as { content: { speakers: unknown[] } };
      assert.equal((await chair("POST", "/import", file)).status, 200);
      assert.deepEqual(JSON.parse(JSON.stringify((await chair("GET", "/export")).body)), file);
      const broken = structuredClone(file);
      broken.content.speakers.push({ id: "x", createdAt: "nope" });
      assert.equal((await chair("POST", "/import", broken)).status, 422);
      assert.equal((await boot()).content.speakers.length, file.content.speakers.length, "a bad file changes nothing");
    });

    test("password reset by email", async () => {
      mails.length = 0;
      await visitor("POST", "/auth/forgot", { email: "nobody@test.org" });
      assert.equal(mails.length, 0);
      await visitor("POST", "/auth/forgot", { email: "other@test.org" });
      const token = /reset#(\w+)/.exec(mails[0]!.text)![1];
      assert.equal((await visitor("POST", "/auth/reset", { token, password: "a brand new one" })).status, 200);
      assert.equal((await visitor("POST", "/auth/reset", { token, password: "a brand new one" })).status, 400);
      assert.equal((await other("GET", "/workspace")).status, 401, "old sessions end");
    });

    test("login attempts are limited", async () => {
      const codes = [];
      for (let i = 0; i < 11; i++) codes.push((await visitor("POST", "/auth/login", { email: "x@test.org", password: "x" })).status);
      assert.equal(codes.at(-1), 429);
    });
  });

test("email batches and errors", async () => {
  const sizes: number[] = [];
  const send = resendMailer("k", "a@b.c", (async (_u: unknown, o: RequestInit) => {
    sizes.push(JSON.parse(o.body as string).length);
    return new Response("{}", { status: sizes.length > 2 ? 500 : 200 });
  }) as typeof fetch);
  const mail = { to: "x@y.z", subject: "s", text: "t" };
  await send(Array(130).fill(mail));
  assert.deepEqual(sizes, [100, 30]);
  await assert.rejects(send([mail]));
});

test("tax is right with prices before and after tax", () => {
  const t = { price: 1000, currency: "INR" };
  const after = quote(t, null, conferenceConfig);
  assert.equal(after.total, 1000);
  assert.equal(Math.round((after.net + after.taxes[0]!.amount + after.taxes[1]!.amount) * 100), 100000);
  assert.equal(quote(t, null, { ...conferenceConfig, pricesIncludeTax: false }).total, 1180);
  assert.equal(quote({ price: 999, currency: "JPY" }, { percent: 33 }, conferenceConfig).total, 669);
  assert.equal(quote(t, { percent: 100 }, conferenceConfig).total, 0);
});

test("payment providers send the right requests", async () => {
  const calls: { url: string; body: string; auth: string }[] = [];
  const reply = (json: unknown) => (async (url: string, o: RequestInit) => {
    calls.push({ url, body: String(o.body ?? ""), auth: (o.headers as Record<string, string>).Authorization! });
    return new Response(JSON.stringify(json));
  }) as unknown as typeof fetch;
  const order = { amount: 250.5, currency: "INR", description: "d", reference: "r", name: "n", email: "e@e.org", returnUrl: "https://x.org" };
  assert.deepEqual(await razorpay("k", "s", reply({ id: "plink_1", short_url: "https://rzp.io/1" })).create(order), { id: "plink_1", url: "https://rzp.io/1" });
  assert.equal(JSON.parse(calls[0]!.body).amount, 25050);
  assert.equal(calls[0]!.auth, `Basic ${btoa("k:s")}`);
  assert.deepEqual(await razorpay("k", "s", reply({ status: "paid", amount: 25050, currency: "INR" })).status("plink_1"), { paid: true, minor: 25050, currency: "INR" });
  await stripe("sk", reply({ id: "cs_1", url: "https://stripe" })).create({ ...order, currency: "JPY", amount: 900 });
  assert.equal(new URLSearchParams(calls[2]!.body).get("line_items[0][price_data][unit_amount]"), "900");
  assert.equal((await stripe("sk", reply({ payment_status: "unpaid", amount_total: 900, currency: "jpy" })).status("cs_1")).paid, false);
});

test("a new install starts empty and closed", async () => {
  const app = createApp({ store: new MemoryStore(), mode: "live", setupToken: "t" });
  const r = await app.handle({ method: "POST", path: "/setup", body: { name: "A", email: "a@test.org", password, token: "t", conference: "Real Conf", timezone: "Asia/Kolkata", currency: "inr" } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { settings: s, content } = (await app.handle({ method: "GET", path: "/bootstrap" })).body as Bootstrap;
  assert.deepEqual([s.name, s.timezone, s.currency, s.contactEmail], ["Real Conf", "Asia/Kolkata", "INR", "a@test.org"]);
  assert.ok(!s.upiId && !s.taxId && !s.legalName && !s.registrationOpen && !s.submissionsOpen);
  assert.ok(Object.values(content).every((l) => l.length === 0));
  assert.ok(settingsSchema.safeParse(starterSettings({ contactEmail: "a@test.org" })).success);
});
