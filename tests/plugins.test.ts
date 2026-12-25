import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadPlugins, presetsFromEnv } from "../server/plugins.js";
import { createTools } from "../server/tools.js";
import { createApp } from "../shared/app.js";
import type { Integrations } from "../shared/integrations.js";
import { builtin, type EmailPlugin, type MessagePlugin, type PaymentPlugin, type Plugin, type SigninPlugin, type Values } from "../shared/plugins/index.js";
import type { Bootstrap } from "../shared/schema.js";
import { MemoryStore, type Store } from "../shared/store.js";

interface Call { url: string; method: string; headers: Headers; body: string }
/** Stands in for the internet: answers each request with what `answer` returns. */
function internet(answer: (c: Call) => unknown) {
  const calls: Call[] = [];
  const request = (async (url: string, o: RequestInit = {}) => {
    const c = { url: String(url), method: o.method ?? "GET", headers: new Headers(o.headers), body: String(o.body ?? "") };
    calls.push(c);
    const a = answer(c);
    return a instanceof Response ? a : new Response(JSON.stringify(a ?? {}));
  }) as unknown as typeof fetch;
  return { calls, tools: createTools(request) };
}
const get = <P extends Plugin>(id: string) => builtin.find((p) => p.id === id) as P;
const from = "Meridian <hello@conf.org>";
const mail = { to: "x@y.org", subject: "S", text: "T \"quoted\"", replyTo: "r@conf.org" };

test("every plugin has a unique id and complete fields", () => {
  assert.equal(new Set(builtin.map((p) => p.id)).size, builtin.length);
  for (const p of builtin) {
    assert.match(p.id, /^[a-z][a-z0-9-]+$/);
    for (const f of p.fields) {
      if (f.type === "password") assert.ok(f.secret, `${p.id}.${f.key} is stored encrypted`);
      if (f.pattern) new RegExp(`^(?:${f.pattern})$`);
    }
  }
});

test("email providers get the request they expect", async () => {
  const values: Record<string, Values> = {
    brevo: { key: "K" }, resend: { key: "K" }, sendgrid: { key: "K", region: "api" }, mailgun: { key: "K", domain: "mg.conf.org", region: "api.eu" }, postmark: { key: "K" },
    mailjet: { user: "U", key: "K" }, zeptomail: { key: "Zoho-enczapikey K", region: "in" }, "email-api": { url: "https://mail.test/send", header: "X-Key", key: "K", body: '{"to":["{{to}}"],"m":{"s":"{{subject}}","t":"{{text}}"}}' },
  };
  const expected: Record<string, [string, string, string]> = {
    brevo: ["https://api.brevo.com/v3/smtp/email", "api-key", "K"], resend: ["https://api.resend.com/emails/batch", "authorization", "Bearer K"], sendgrid: ["https://api.sendgrid.com/v3/mail/send", "authorization", "Bearer K"],
    mailgun: ["https://api.eu.mailgun.net/v3/mg.conf.org/messages", "authorization", `Basic ${btoa("api:K")}`], postmark: ["https://api.postmarkapp.com/email/batch", "x-postmark-server-token", "K"],
    mailjet: ["https://api.mailjet.com/v3.1/send", "authorization", `Basic ${btoa("U:K")}`], zeptomail: ["https://api.zeptomail.in/v1.1/email", "authorization", "Zoho-enczapikey K"], "email-api": ["https://mail.test/send", "x-key", "K"],
  };
  for (const [id, v] of Object.entries(values)) {
    const net = internet(() => (id === "postmark" ? [{ ErrorCode: 0 }] : id === "mailjet" ? { Messages: [{ Status: "success" }] } : {}));
    const failed = await get<EmailPlugin>(id).connect({ ...v, from }, net.tools).send([mail]);
    assert.deepEqual(failed ?? [], [], id);
    const [url, header, value] = expected[id]!, c = net.calls[0]!;
    assert.deepEqual([c.url, c.headers.get(header)], [url, value]);
    const body = id === "mailgun" ? JSON.stringify(Object.fromEntries(new URLSearchParams(c.body))) : c.body;
    JSON.parse(body);
    assert.ok(body.includes("x@y.org") && body.includes('T \\"quoted\\"'), id);
    if (id !== "email-api") assert.ok(body.includes("hello@conf.org") && body.includes("r@conf.org"), `${id} has sender and reply address`);
  }
  // Large mailings go out in parts, and only the failed part is reported.
  const net = internet(() => (net.calls.length > 1 ? new Response("no", { status: 500 }) : {}));
  const failed = await get<EmailPlugin>("resend").connect({ key: "K", from }, net.tools).send(Array(130).fill(mail));
  assert.deepEqual([net.calls.length, failed!.length], [2, 30]);
});

test("mail servers: Gmail, SES and SMTP", async () => {
  const seen: unknown[] = [];
  const tools = { ...createTools(), smtp: async (server: unknown, sender: string) => { seen.push(server, sender); return []; } };
  await get<EmailPlugin>("gmail").connect({ user: "me@gmail.com", password: "abcd efgh", name: "Conf" }, tools).send([mail]);
  assert.deepEqual(seen, [{ host: "smtp.gmail.com", port: 465, security: "tls", user: "me@gmail.com", password: "abcdefgh" }, '"Conf" <me@gmail.com>']);
  await get<EmailPlugin>("ses").connect({ region: "ap-south-1", user: "u", password: "p", from }, tools).send([mail]);
  assert.equal((seen[2] as { host: string }).host, "email-smtp.ap-south-1.amazonaws.com");

  // A real conversation with a small mail server that refuses one address.
  const got: string[] = [];
  const server = createServer((s) => {
    let data = false, text = "";
    s.write("220 test\r\n");
    s.on("data", (b) => {
      for (const line of b.toString().split("\r\n").slice(0, -1)) {
        if (data) { text += `${line}\n`; if (line === ".") { data = false; got.push(text); text = ""; s.write("250 ok\r\n"); } }
        else if (/^DATA/i.test(line)) { data = true; s.write("354 go\r\n"); }
        else if (/^QUIT/i.test(line)) s.end("221 bye\r\n");
        else s.write(/RCPT TO:<bad@/i.test(line) ? "550 no such person\r\n" : "250 ok\r\n");
      }
    }).on("error", () => undefined);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const failed = await get<EmailPlugin>("smtp").connect({ host: "127.0.0.1", port, security: "none", from }, createTools()).send([mail, { ...mail, to: "bad@y.org" }]);
  server.close();
  assert.deepEqual(failed!.map((f) => f.email.to), ["bad@y.org"]);
  assert.match(failed![0]!.error, /no such person/);
  assert.equal(got.length, 1);
  assert.match(got[0]!, /From: Meridian <hello@conf\.org>[\s\S]*Reply-To: r@conf\.org/);
});

const order = { amount: 250.5, minor: 25050, currency: "INR", description: "d", reference: "ref1", name: "n", email: "e@e.org", returnUrl: "https://x.org/back", webhookUrl: "https://x.org/hook" };
const providers: Record<string, { v: Values; currency?: string; made: unknown; id: string; url: string; paid: unknown; open: unknown; hook: unknown; sent: string }> = {
  razorpay: { v: { id: "k", secret: "s" }, made: { id: "plink_1", short_url: "https://rzp.io/1" }, id: "plink_1", url: "https://rzp.io/1", paid: { status: "paid", amount: 25050, currency: "INR" }, open: { status: "created", amount: 25050, currency: "INR" }, hook: { payload: { payment_link: { entity: { id: "plink_1" } } } }, sent: '"amount":25050' },
  stripe: { v: { key: "k" }, made: { id: "cs_1", url: "https://stripe.test" }, id: "cs_1", url: "https://stripe.test", paid: { payment_status: "paid", amount_total: 25050, currency: "inr" }, open: { payment_status: "unpaid", amount_total: 25050, currency: "inr" }, hook: { data: { object: { id: "cs_1" } } }, sent: "25050" },
  phonepe: { v: { id: "k", version: "1", secret: "s", mode: "test" }, made: { redirectUrl: "https://phonepe.test" }, id: "ref1", url: "https://phonepe.test", paid: { state: "COMPLETED", amount: 25050 }, open: { state: "PENDING", amount: 25050 }, hook: { payload: { merchantOrderId: "ref1" } }, sent: '"amount":25050' },
  paypal: { v: { id: "k", secret: "s", mode: "test" }, currency: "USD", made: { id: "PP1", links: [{ rel: "self", href: "x" }, { rel: "payer-action", href: "https://paypal.test" }] }, id: "PP1", url: "https://paypal.test", paid: { status: "COMPLETED", purchase_units: [{ payments: { captures: [{ status: "COMPLETED", amount: { value: "250.50", currency_code: "USD" } }] } }] }, open: { status: "CREATED" }, hook: { resource: { id: "PP1" } }, sent: '"value":"250.50"' },
  mollie: { v: { key: "k" }, currency: "EUR", made: { id: "tr_1", _links: { checkout: { href: "https://mollie.test" } } }, id: "tr_1", url: "https://mollie.test", paid: { status: "paid", amount: { value: "250.50", currency: "EUR" } }, open: { status: "open", amount: { value: "250.50", currency: "EUR" } }, hook: { id: "tr_1" }, sent: '"value":"250.50"' },
  paystack: { v: { key: "k" }, currency: "NGN", made: { data: { authorization_url: "https://paystack.test" } }, id: "ref1", url: "https://paystack.test", paid: { data: { status: "success", amount: 25050, currency: "NGN" } }, open: { data: { status: "abandoned", amount: 25050, currency: "NGN" } }, hook: { data: { reference: "ref1" } }, sent: '"amount":25050' },
  cashfree: { v: { id: "k", secret: "s", phone: "9999999999", mode: "test" }, made: { link_url: "https://cashfree.test" }, id: "ref1", url: "https://cashfree.test", paid: { link_status: "PAID", link_amount_paid: 250.5, link_currency: "INR" }, open: { link_status: "ACTIVE", link_amount_paid: 0, link_currency: "INR" }, hook: { data: { link_id: "ref1" } }, sent: '"link_amount":250.5' },
};
test("payment providers: create, check and recognise a webhook", async () => {
  assert.deepEqual(Object.keys(providers).sort(), builtin.filter((p) => p.kind === "payment").map((p) => p.id).sort(), "all of them are tested");
  for (const [id, x] of Object.entries(providers)) {
    const p = get<PaymentPlugin>(id), currency = x.currency ?? "INR";
    let answer = x.made;
    const net = internet((c) => (/token$/.test(c.url) ? { access_token: "T" } : answer));
    const g = p.connect(x.v, net.tools);
    assert.deepEqual(await g.create({ ...order, currency }), { id: x.id, url: x.url }, id);
    assert.ok(net.calls.at(-1)!.body.includes(x.sent), `${id}: ${net.calls.at(-1)!.body}`);
    if (id === "phonepe") assert.equal(net.calls.at(-1)!.headers.get("authorization"), "O-Bearer T");
    answer = x.paid;
    assert.deepEqual(await g.status(x.id), { paid: true, minor: 25050, currency }, id);
    answer = x.open;
    assert.equal((await g.status(x.id)).paid, false, id);
    assert.equal(p.webhookId!(x.hook), x.id, id);
    assert.equal(p.webhookId!(null), undefined, id);
    await assert.rejects(p.connect(x.v, internet(() => new Response("bad key", { status: 401 })).tools).check(), /401/, id);
  }
  // PayPal takes the money only when asked.
  let captured = false;
  const net = internet((c) => (/token$/.test(c.url) ? { access_token: "T" } : c.url.endsWith("/capture") ? ((captured = true), providers.paypal!.paid) : { status: "APPROVED" }));
  assert.equal((await get<PaymentPlugin>("paypal").connect(providers.paypal!.v, net.tools).status("PP1")).paid, true);
  assert.ok(captured);
  // Stripe counts the Icelandic króna in hundredths.
  const isk = internet(() => ({ id: "cs", url: "https://s", payment_status: "paid", amount_total: 100000, currency: "isk" }));
  const s = get<PaymentPlugin>("stripe").connect({ key: "k" }, isk.tools);
  await s.create({ ...order, amount: 1000, minor: 1000, currency: "ISK" });
  assert.equal(new URLSearchParams(isk.calls[0]!.body).get("line_items[0][price_data][unit_amount]"), "100000");
  assert.equal((await s.status("cs")).minor, 1000);
});

const password = "correct horse battery";
async function setup(answer: (c: Call) => unknown, store: Store = new MemoryStore(), secretKey: string | undefined = "server-secret") {
  const net = internet(answer);
  const app = createApp({ store, mode: "live", setupToken: "t", origin: "https://conf.test", plugins: builtin, tools: net.tools, secretKey });
  const as = (token?: string | null, at = "") => async (method: string, path: string, body?: unknown) => (await app.handle({ method, path: at + path, body, token, ip: "1.1.1.1" })) as { status: number; body: never; setToken?: string | null };
  const token = (await as()("POST", "/setup", { name: "boss", email: "boss@test.org", password, token: "t", sample: true })).setToken;
  return { net, app, as, store, boss: as(token), token };
}
const save = (values: object, level = "server", on = true) => ({ level, on, values });

test("keys are encrypted, hidden and kept until replaced", async () => {
  const { boss, store, net, as } = await setup(() => ({}));
  assert.equal((await boss("PUT", "/integrations/brevo", save({ key: "super-secret-key" }))).status, 422, "the sender is missing");
  assert.equal((await boss("PUT", "/integrations/brevo", save({ key: "super-secret-key", from }))).status, 200);
  const raw = JSON.stringify((store as MemoryStore).data);
  assert.ok(!raw.includes("super-secret-key"), "not readable in the database");
  const shown = (await boss("GET", "/integrations")).body as Integrations;
  assert.ok(!JSON.stringify(shown).includes("super-secret-key"));
  assert.deepEqual(shown.list[0]!.has, ["key"]);
  await boss("PUT", "/integrations/brevo", save({ key: "", from: "new@conf.org" }));
  assert.equal((await boss("POST", "/integrations/brevo/test", { level: "server" })).status, 200);
  assert.equal(net.calls.at(-1)!.headers.get("api-key"), "super-secret-key");
  assert.match(net.calls.at(-1)!.body, /new@conf\.org/);
  // Pointing a saved password at another server needs the password again.
  await boss("PUT", "/integrations/smtp", save({ host: "a.org", port: 465, security: "tls", user: "u", password: "pw12345", from }));
  assert.equal((await boss("PUT", "/integrations/smtp", save({ host: "evil.org", port: 465, security: "tls", user: "u", password: "", from }))).status, 422);
  assert.equal((await as()("GET", "/integrations")).status, 401);
  assert.ok(!JSON.stringify((await as()("GET", "/bootstrap")).body).includes("super-secret"));

  // Another SECRET_KEY cannot read them, and none at all means nothing can be saved.
  const other = createApp({ store, mode: "live", origin: "https://conf.test", plugins: builtin, tools: net.tools, secretKey: "changed" });
  const { setToken } = await other.handle({ method: "POST", path: "/auth/login", body: { email: "boss@test.org", password } });
  const r = await other.handle({ method: "POST", path: "/integrations/brevo/test", token: setToken, body: { level: "server" } });
  assert.match((r.body as { error: string }).error, /Enter them again/);
  const bare = await setup(() => ({}), new MemoryStore(), "");
  assert.equal((await bare.boss("PUT", "/integrations/brevo", save({ key: "k", from }))).status, 409);
});

test("email moves on to the next provider and shows the problem", async () => {
  const { boss, net, as } = await setup((c) => (c.url.includes("brevo") ? new Response('{"message":"key my-brevo-key is wrong"}', { status: 401 }) : {}));
  await boss("PUT", "/integrations/brevo", save({ key: "my-brevo-key", from }));
  await boss("PUT", "/integrations/resend", save({ key: "k2222", from }));
  net.calls.length = 0;
  await as()("POST", "/contact", { name: "V", email: "v@v.org", subject: "Hi", body: "Hello there" });
  assert.deepEqual(net.calls.map((c) => new URL(c.url).host), ["api.brevo.com", "api.resend.com"]);
  assert.match(net.calls[1]!.body, /v@v\.org/, "a reply goes to the visitor");
  const brevo = ((await boss("GET", "/integrations")).body as Integrations).list.find((x) => x.plugin === "brevo")!;
  assert.match(brevo.problem!.text, /401/);
  assert.ok(!brevo.problem!.text.includes("my-brevo-key"));
  await boss("POST", "/integrations/resend/first", { level: "server" });
  net.calls.length = 0;
  await as()("POST", "/contact", { name: "V", email: "v@v.org", subject: "Hi", body: "Hello there" });
  assert.deepEqual(net.calls.map((c) => new URL(c.url).host), ["api.resend.com"]);
});

test("a conference has its own providers, and cannot reach beyond itself", async () => {
  const { boss, net, as, token } = await setup((c) => (c.url.includes("razorpay") ? { id: "plink_9", short_url: "https://rzp.io/9", status: "paid", amount: 50000, currency: "INR", items: [] } : {}));
  await boss("POST", "/site/conferences", { name: "Second", slug: "second" });
  await boss("PUT", "/integrations/resend", save({ key: "server-key", from }));
  await as(token, "/e/second")("POST", "/users", { name: "local", email: "local@test.org", role: "organizer" });
  const invite = /reset#(\w+)/.exec(net.calls.at(-1)!.body)![1];
  const localToken = (await as(null, "/e/second")("POST", "/auth/reset", { token: invite, password })).setToken;
  const local = as(localToken, "/e/second");
  assert.equal((await as(localToken)("GET", "/integrations")).status, 403, "not an administrator of the first conference");
  assert.equal((await local("PUT", "/integrations/brevo", save({ key: "k", from }, "server"))).status, 403);
  for (const [id, v] of Object.entries({ smtp: { host: "db", port: 5432, security: "none", from }, webhook: { url: "http://169.254.169.254/" }, "email-api": { url: "http://db" }, umami: { src: "https://evil.test/x.js", id: "x" } }))
    assert.equal((await local("PUT", `/integrations/${id}`, save(v, "conference"))).status, 403, `${id} takes any address`);
  assert.equal((await local("PUT", "/integrations/slack", save({ url: "https://evil.test/services/x" }, "conference"))).status, 422);
  const seen = ((await local("GET", "/integrations")).body as Integrations).list.find((x) => x.plugin === "resend")!;
  assert.deepEqual([seen.values, seen.has], [{}, []], "the server's settings are not shown");

  // A password link for someone of another conference must not pass through this conference's email account.
  assert.equal((await local("PUT", "/integrations/brevo", save({ key: "local-key", from }, "conference"))).status, 200);
  net.calls.length = 0;
  await as(null, "/e/second")("POST", "/auth/forgot", { email: "boss@test.org" });
  assert.deepEqual(net.calls.map((c) => new URL(c.url).host), ["api.resend.com"]);
  net.calls.length = 0;
  await as(null, "/e/second")("POST", "/auth/forgot", { email: "local@test.org" });
  assert.deepEqual(net.calls.map((c) => new URL(c.url).host), ["api.brevo.com"]);

  // Its own payment account replaces the server's, and only there.
  await boss("PUT", "/integrations/stripe", save({ key: "sk_test_1" }));
  await local("PUT", "/integrations/razorpay", save({ id: "rzp_test_1", secret: "s12345" }, "conference"));
  const methods = async (at: string) => ((await as(null, at)("GET", "/bootstrap")).body as Bootstrap).payments.map((p) => p.id);
  assert.deepEqual([await methods(""), await methods("/e/second")], [["stripe"], ["razorpay"]]);
  await as(token, "/e/second")("PUT", "/settings", { ...((await as(null, "/e/second")("GET", "/bootstrap")).body as Bootstrap).settings, registrationOpen: true });
  const t = (await local("POST", "/content/tickets", { name: "T", price: 500, currency: "INR" })).body as { id: string };
  await local("POST", "/registrations", { ticketId: t.id, badgeName: "L" });
  assert.equal(((await local("POST", "/payments/razorpay")).body as { url: string }).url, "https://rzp.io/9");
  assert.match(net.calls.at(-1)!.headers.get("authorization")!, new RegExp(btoa("rzp_test_1:s12345")));
  assert.equal((await local("DELETE", "/integrations/razorpay/conference")).status, 409, "someone may still pay");
  await local("PUT", "/integrations/razorpay", save({ id: "rzp_test_1", secret: "" }, "conference", false));
  assert.equal((await local("POST", "/payments/razorpay")).status, 404, "switched off");
  assert.deepEqual((await local("POST", "/payments")).body, { status: "confirmed" }, "but a payment that had begun still counts");
});

test("alerts reach the chosen tools, signed", async () => {
  const { boss, net, as } = await setup(() => new Response("ok"));
  await boss("PUT", "/integrations/webhook", save({ url: "https://hook.test/in", secret: "sign-me", events: ["message.received"] }));
  await boss("PUT", "/integrations/slack", save({ url: "https://hooks.slack.com/services/x", events: ["paper.submitted"] }));
  await as()("POST", "/contact", { name: "<!channel>", email: "v@v.org", subject: "Hi", body: "Hello there" });
  assert.deepEqual(net.calls.map((c) => c.url), ["https://hook.test/in"]);
  const { createHmac } = await import("node:crypto");
  const c = net.calls[0]!;
  assert.equal(c.headers.get("x-plenary-signature"), `sha256=${createHmac("sha256", "sign-me").update(c.body).digest("hex")}`);
  assert.equal((JSON.parse(c.body) as { event: string }).event, "message.received");
  await boss("PUT", "/integrations/slack", save({ url: "", events: ["message.received"] }));
  await as()("POST", "/contact", { name: "<!channel>", email: "v@v.org", subject: "Hi", body: "Hello there" });
  assert.ok(net.calls.find((x) => x.url.includes("slack"))!.body.includes("&lt;!channel&gt;"), "a visitor cannot ping the whole channel");
});

test("spam check guards public forms but never signing in", async () => {
  let ok = false;
  const { boss, as } = await setup(() => ({ success: ok, "error-codes": ok ? [] : ["invalid-input-response"] }));
  await boss("PUT", "/integrations/turnstile", save({ siteKey: "site", secret: "secret-1" }));
  const boot = (await as()("GET", "/bootstrap")).body as Bootstrap;
  assert.equal(boot.captcha!.siteKey, "site");
  const m = { name: "V", email: "v@v.org", subject: "Hi", body: "Hello there" };
  assert.equal((await as()("POST", "/contact", m)).status, 422);
  assert.equal((await as()("POST", "/contact", { ...m, captcha: "robot" })).status, 422);
  ok = true;
  assert.equal((await as()("POST", "/contact", { ...m, captcha: "human" })).status, 200);
  assert.equal((await as()("POST", "/auth/login", { email: "boss@test.org", password })).status, 200);
});

test("own plugin files are loaded, broken ones are skipped", async () => {
  const dir = mkdtempSync(join(tmpdir(), "plugins-"));
  writeFileSync(join(dir, "good.mjs"), 'export default { id: "mine", kind: "email", name: "Mine", about: "", fields: [], connect: () => ({ send: async () => {} }) }');
  writeFileSync(join(dir, "taken.mjs"), 'export default { id: "resend", kind: "email", name: "X", about: "", fields: [], connect: () => ({}) }');
  writeFileSync(join(dir, "broken.mjs"), "export default {");
  writeFileSync(join(dir, "note.txt"), "x");
  const quiet = console.error;
  const said: string[] = [];
  console.error = (m: string) => void said.push(m);
  const list = await loadPlugins(dir);
  console.error = quiet;
  assert.equal(list.length, builtin.length + 1);
  assert.equal(said.length, 2);
  assert.equal((await loadPlugins(join(dir, "none"))).length, builtin.length);
  assert.deepEqual(presetsFromEnv({ EMAIL_FROM: "a@b.c", SMTP_URL: "smtp://x", STRIPE_SECRET_KEY: "k" }).map((p) => p.plugin), ["smtp", "stripe"]);
});

const text = { to: "+919876543210", name: "Asha", conference: "Meridian", title: "Your place is confirmed", text: 'Ticket "A"\nis ready', link: "https://conf.test/d" };
test("message providers get the request they expect", async () => {
  const sid = `AC${"a".repeat(32)}`, hx = `HX${"b".repeat(32)}`;
  const cases: Record<string, { v: Values; url: string; auth: [string, string]; has: string[]; ok?: unknown }> = {
    whatsapp: { v: { id: "123", token: "T", template: "news", language: "en", version: "v25.0" }, url: "https://graph.facebook.com/v25.0/123/messages", auth: ["authorization", "Bearer T"], has: ['"to":"919876543210"', '"name":"news"', '"Ticket \\"A\\" is ready"'] },
    "twilio-whatsapp": { v: { sid, token: "T", from: "+14155238886", content: hx }, url: `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, auth: ["authorization", `Basic ${btoa(`${sid}:T`)}`], has: ['"To":"whatsapp:+919876543210"', '"From":"whatsapp:+14155238886"', hx] },
    gupshup: { v: { key: "K", app: "conf", from: "+911234567890", template: "tid" }, url: "https://api.gupshup.io/wa/api/v1/template/msg", auth: ["apikey", "K"], has: ['"destination":"919876543210"', '"src.name":"conf"'], ok: { status: "submitted" } },
    msg91: { v: { key: "K", template: "tid" }, url: "https://control.msg91.com/api/v5/flow", auth: ["authkey", "K"], has: ['"mobiles":"919876543210"', '"var1":"Asha"', '"template_id":"tid"'], ok: { type: "success" } },
    twilio: { v: { sid, token: "T", from: `MG${"c".repeat(32)}` }, url: `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, auth: ["authorization", `Basic ${btoa(`${sid}:T`)}`], has: ['"MessagingServiceSid"', '"To":"+919876543210"', "https://conf.test/d"] },
    vonage: { v: { key: "K", secret: "S", from: "+441234567890" }, url: "https://rest.nexmo.com/sms/json", auth: ["none", ""], has: ['"api_secret":"S"', '"to":"919876543210"', '"type":"text"'], ok: { messages: [{ status: "0" }] } },
    plivo: { v: { id: "MA1", token: "T", from: "+14155550100" }, url: "https://api.plivo.com/v1/Account/MA1/Message/", auth: ["authorization", `Basic ${btoa("MA1:T")}`], has: ['"dst":"919876543210"', '"src":"14155550100"'] },
    "message-api": { v: { url: "https://sms.test/x", header: "X-Key", key: "K", body: '{"n":"{{number}}","m":"{{message}}"}' }, url: "https://sms.test/x", auth: ["x-key", "K"], has: ['"n":"919876543210"', 'Meridian: Ticket \\"A\\" is ready https://conf.test/d'] },
  };
  assert.deepEqual(Object.keys(cases).sort(), builtin.filter((p) => p.kind === "message").map((p) => p.id).sort(), "all of them are tested");
  for (const [id, x] of Object.entries(cases)) {
    const net = internet(() => x.ok ?? {});
    await get<MessagePlugin>(id).connect(x.v, net.tools).send(text);
    const c = net.calls[0]!;
    assert.equal(c.url, x.url);
    assert.equal(c.headers.get(x.auth[0]) ?? "", x.auth[1], id);
    const body = c.body.startsWith("{") ? c.body : JSON.stringify(Object.fromEntries(new URLSearchParams(c.body)));
    for (const h of x.has) assert.ok(body.includes(h), `${id}: ${h} in ${body}`);
    await assert.rejects(get<MessagePlugin>(id).connect(x.v, internet(() => new Response("no", { status: 401 })).tools).send(text), /401/, id);
  }
  // These answer 200 even when they refuse a message.
  await assert.rejects(get<MessagePlugin>("msg91").connect(cases.msg91!.v, internet(() => ({ type: "error", message: "bad template" })).tools).send(text), /bad template/);
  await assert.rejects(get<MessagePlugin>("vonage").connect(cases.vonage!.v, internet(() => ({ messages: [{ status: "4", "error-text": "Bad Credentials" }] })).tools).send(text), /Bad Credentials/);
});

test("messages go only to people who agreed, and move on to the next provider", async () => {
  const { boss, net, as } = await setup((c) => (c.url.includes("plivo") ? new Response("down", { status: 500 }) : { messages: [{ status: "0" }] }));
  const boot = async (who = as()) => (await who("GET", "/bootstrap")).body as Bootstrap;
  assert.equal((await boot()).texting, false);
  await boss("PUT", "/integrations/plivo", save({ id: "MA1", token: "tok-1", from: "CONF" }));
  await boss("PUT", "/integrations/vonage", save({ key: "K", secret: "sec-1", from: "CONF" }));
  assert.equal((await boot()).texting, true);
  assert.match(((await boss("POST", "/integrations/vonage/test", { level: "server" })).body as { error: string }).error, /phone number/);

  const ticket = (await boot()).content.tickets.find((t) => t.price > 0 && !t.until)!;
  const people = await Promise.all(["asha", "ben"].map(async (n) => as((await as()("POST", "/auth/signup", { name: n, email: `${n}@test.org`, password })).setToken)));
  const reg = (extra: object) => ({ ticketId: ticket.id, badgeName: "x", ...extra });
  assert.equal((await people[0]!("POST", "/registrations", reg({ textOk: true, phone: "" }))).status, 422, "a number is needed");
  assert.equal((await people[0]!("POST", "/registrations", reg({ textOk: true, phone: "98765 43210" }))).status, 422, "with a country code");
  net.calls.length = 0;
  assert.equal((await people[0]!("POST", "/registrations", reg({ textOk: true, phone: "+91 98765-43210" }))).status, 200);
  assert.deepEqual(net.calls.map((c) => new URL(c.url).host), ["api.plivo.com", "rest.nexmo.com"]);
  assert.equal(new URLSearchParams(net.calls[1]!.body).get("to"), "919876543210");
  net.calls.length = 0;
  assert.equal((await people[1]!("POST", "/registrations", reg({ textOk: false, phone: "+919999999999" }))).status, 200);
  assert.equal(net.calls.length, 0, "a number without consent is not used");

  const send = async (extra: object) => (await boss("POST", "/broadcast", { title: "Room change", body: "Now in room B", audience: "registered", ...extra })).body as { count: number; texts: number };
  assert.deepEqual(await send({}), { count: 2, texts: 0 });
  assert.equal(net.calls.length, 0);
  assert.deepEqual(await send({ text: true }), { count: 2, texts: 1 });
  assert.ok(!JSON.stringify((await boss("GET", "/workspace")).body).includes("9876543210"), "organizers do not see numbers");
  assert.equal((await boot(people[0]!)).me!.phone, "+919876543210");
});

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
type Who = { sub: string; name?: string; email?: string; email_verified?: boolean };
async function signinSite() {
  let who: Who = { sub: "1" }, nonce = "", broken = {};
  const site = await setup((c) => {
    if (c.url.includes("orcid")) return { orcid: "0000-0002-1825-0097", name: "Josiah" };
    return { id_token: jwt({ iss: "https://accounts.google.com", aud: "cid", exp: Date.now() / 1000 + 60, nonce, ...who, ...broken }) };
  });
  await site.boss("PUT", "/integrations/google", save({ id: "cid", secret: "google-secret" }));
  await site.boss("PUT", "/integrations/orcid", save({ id: "APP-1", secret: "orcid-secret", mode: "live" }));
  const begin = async (as = site.as(), id = "google", body: object = {}) => {
    const r = await as("POST", `/auth/signin/${id}`, body);
    if (r.status !== 200) return { r, state: "", key: "", url: new URL("https://none.test") };
    const { url, key } = r.body as { url: string; key: string }, u = new URL(url);
    nonce = u.searchParams.get("nonce") ?? "";
    return { r, state: u.searchParams.get("state")!, key, url: u };
  };
  const enter = async (w: Who, as = site.as(), id = "google", body: object = {}) => {
    who = w;
    const b = await begin(as, id, body);
    return b.r.status === 200 ? as("POST", "/auth/signin/finish", { state: b.state, key: b.key, code: "c" }) : b.r;
  };
  const me = async (token?: string | null, at = "") => ((await site.as(token, at)("GET", "/bootstrap")).body as Bootstrap).me;
  return { ...site, begin, enter, me, tamper: (x: object) => (broken = x) };
}
const asha: Who = { sub: "g1", name: "Asha Rao", email: "Asha@Test.org", email_verified: true };

test("sign in with Google: new account, then the same one again", async () => {
  const { as, boss, begin, enter, me, net, tamper, token } = await signinSite();
  assert.deepEqual(((await as()("GET", "/bootstrap")).body as Bootstrap).signin, [{ id: "google", label: "Google" }, { id: "orcid", label: "ORCID iD" }]);
  const b = await begin(as(), "google", { next: "/register?ticket=t1" });
  assert.deepEqual([b.url.origin, b.url.searchParams.get("redirect_uri"), b.url.searchParams.get("code_challenge_method")], ["https://accounts.google.com", "https://conf.test/signin/callback", "S256"]);
  // The secret and the matching verifier only travel from server to server.
  const { createHash } = await import("node:crypto");
  const r = await enter(asha, as(), "google", { next: "/register?ticket=t1" });
  assert.deepEqual([r.status, r.body], [200, { path: "/register?ticket=t1" }]);
  const sent = new URLSearchParams(net.calls.at(-1)!.body);
  assert.equal(sent.get("client_secret"), "google-secret");
  assert.equal(sent.get("code_verifier")!.length >= 43, true);
  assert.notEqual(createHash("sha256").update(sent.get("code_verifier")!).digest("base64url"), b.url.searchParams.get("code_challenge"), "a new one each time");
  const first = (await me(r.setToken))!;
  assert.deepEqual([first.name, first.email, first.hasPassword, first.role], ["Asha Rao", "asha@test.org", false, "member"]);
  const again = await enter({ ...asha, name: "Changed", email: "other@test.org" });
  assert.equal((await me(again.setToken))!.id, first.id, "known by Google's id, not by the email");

  // Links that leave the site are ignored, and so are answers meant for another browser or used twice.
  assert.deepEqual((await enter(asha, as(), "google", { next: "//evil.test" })).body, { path: "/dashboard" });
  const c = await begin();
  assert.equal((await as()("POST", "/auth/signin/finish", { state: c.state, key: "someone else", code: "c" })).status, 400);
  assert.equal((await as()("POST", "/auth/signin/finish", { state: c.state, key: c.key, code: "c" })).status, 200);
  assert.equal((await as()("POST", "/auth/signin/finish", { state: c.state, key: c.key, code: "c" })).status, 400);
  for (const x of [{ aud: "another-app" }, { nonce: "old" }, { iss: "https://evil.test" }, { exp: 1 }]) {
    tamper(x);
    const no = await enter(asha);
    assert.deepEqual([no.status, no.setToken], [502, undefined], JSON.stringify(x));
  }
  tamper({});
  // Accounts belong to the server, so one conference cannot set this up for itself.
  assert.equal((await boss("PUT", "/integrations/google", save({ id: "x", secret: "y" }, "conference"))).status, 409);
  await boss("POST", "/site/conferences", { name: "Second", slug: "second" });
  const there = await enter({ ...asha, sub: "g9", email: "new@test.org" }, as(null, "/e/second"));
  assert.deepEqual(there.body, { path: "/e/second/dashboard" });
  const people = async (at: string) => ((await as(token, at)("GET", "/workspace")).body as { organizer: { users: { email: string }[] } }).organizer.users.map((u) => u.email);
  assert.ok((await people("/e/second")).includes("new@test.org"));
  assert.ok(!(await people("")).includes("new@test.org"));
});

test("an account is never opened just because the email matches", async () => {
  const { as, boss, enter, me, store } = await signinSite();
  // Someone signs up with an address that is not theirs. The real owner must not end up in that account.
  const squatter = as((await as()("POST", "/auth/signup", { name: "x", email: "asha@test.org", password })).setToken);
  assert.equal((await enter(asha)).status, 409);
  // The same through a provider that does not confirm emails.
  const orcid = await enter({ sub: "" }, as(), "orcid");
  assert.deepEqual(orcid.body, { need: { name: "Josiah", email: "" } });

  // Connecting needs the password, and then works.
  assert.equal((await enter(asha, squatter, "google", { link: true, password: "wrong" })).status, 403);
  assert.equal((await enter(asha, as(), "google", { link: true })).status, 401);
  assert.equal((await enter(asha, squatter, "google", { link: true, password })).status, 200);
  const list = (await squatter("GET", "/me/signins")).body as { id: string; name: string; label: string }[];
  assert.deepEqual([list[0]!.name, list[0]!.label], ["Google", "asha@test.org"]);
  assert.equal((await me((await enter(asha)).setToken))!.name, "x");
  assert.equal((await enter(asha, boss, "google", { link: true, password })).status, 409, "belongs to someone else");

  // Unconfirmed addresses never match an account.
  assert.deepEqual((await enter({ sub: "g5", name: "N", email: "boss@test.org", email_verified: false })).body, { need: { name: "N", email: "boss@test.org" } });
  assert.equal((await squatter("DELETE", `/me/signins/${list[0]!.id}`)).status, 200);
  assert.equal(((await store.list("identities"))).length, 0);

  // An invited person has no password yet, so nobody else can be in the account. The old invitation stops working.
  const { path } = (await boss("POST", "/users", { name: "Rev", email: "rev@test.org", role: "reviewer" })).body as { path: string };
  const rev = await enter({ sub: "g7", name: "Rev", email: "rev@test.org", email_verified: true });
  assert.deepEqual([(await me(rev.setToken))!.role, (await me(rev.setToken))!.hasPassword], ["reviewer", false]);
  assert.equal((await as()("POST", "/auth/reset", { token: path.split("#")[1], password })).status, 400);
  const mine = (await as(rev.setToken)("GET", "/me/signins")).body as { id: string }[];
  assert.equal((await as(rev.setToken)("DELETE", `/me/signins/${mine[0]!.id}`)).status, 409, "the only way in");
  assert.equal((await as(rev.setToken)("POST", "/me/password", { current: "", password })).status, 200, "a first password");
});

test("ORCID shares no email, so the person enters one", async () => {
  const { as, boss, begin, me, enter } = await signinSite();
  const visit = async (email: string) => {
    const b = await begin(as(), "orcid"), t = { state: b.state, key: b.key };
    const r = await as()("POST", "/auth/signin/finish", { ...t, code: "c" });
    if (!(r.body as { need?: object }).need) return r;
    assert.equal(r.setToken, undefined);
    assert.equal((await as()("POST", "/auth/signin/complete", { ...t, key: "stolen", name: "J", email })).status, 400);
    assert.equal((await as()("POST", "/auth/signin/complete", { ...t, name: "J", email: "boss@test.org" })).status, 409);
    return as()("POST", "/auth/signin/complete", { ...t, name: "J", email });
  };
  const r = await visit("asha@test.org");
  const j = (await me(r.setToken))!;
  assert.equal(j.email, "asha@test.org");
  assert.equal((await me((await visit("")).setToken))!.id, j.id, "straight in the second time");
  // The address was typed, not confirmed, so its real owner is not let into this account.
  assert.equal((await enter(asha)).status, 409);
  // A password link proves who owns it, and disconnects the ORCID of whoever made the account.
  const { path } = (await boss("POST", `/users/${j.id}/reset-link`)).body as { path: string };
  const owner = (await as()("POST", "/auth/reset", { token: path.split("#")[1], password })).setToken;
  assert.deepEqual((await as(owner)("GET", "/me/signins")).body, []);
  assert.equal((await me(r.setToken)), null, "and signs them out");
  // Deleting the account leaves nothing behind.
  assert.equal((await as(owner)("POST", "/me/delete", { password })).status, 200);
});

test("sign-in providers: Microsoft, GitHub, OpenID Connect and the key check", async () => {
  const o = { code: "c", verifier: "v", nonce: "n", redirectUri: "https://conf.test/signin/callback" }, exp = Date.now() / 1000 + 60;
  const tenant = "11111111-2222-3333-4444-555555555555", base = `https://login.microsoftonline.com/${tenant}`;
  const ms = async (upn: string) => get<SigninPlugin>("microsoft").connect({ id: "a", secret: "s", tenant }, internet(() => ({ id_token: jwt({ iss: `${base}/v2.0`, aud: "a", exp, nonce: "n", sub: "m1", name: "M", preferred_username: upn, email: "boss@test.org" }) })).tools).finish(o);
  assert.deepEqual(await ms("m@uni.edu"), { id: `${base}/v2.0|m1`, name: "M", email: "m@uni.edu", verified: true });
  assert.equal((await ms("boss_test.org#EXT#@uni.onmicrosoft.com")).verified, false, "guests can carry any address");

  const gh = internet((c) => (c.url.endsWith("/access_token") ? { access_token: "T" } : c.url.endsWith("/emails") ? [{ email: "old@x.org", verified: false, primary: false }, { email: "g@x.org", verified: true, primary: true }] : { id: 7, login: "gee", name: null }));
  assert.deepEqual(await get<SigninPlugin>("github").connect({ id: "a", secret: "s" }, gh.tools).finish(o), { id: "7", name: "gee", email: "g@x.org", verified: true });

  const issuer = "https://login.uni.edu/realms/staff";
  const doc = { issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, userinfo_endpoint: `${issuer}/me` };
  const kc = internet((c) => (c.url.includes("well-known") ? doc : c.url.endsWith("/me") ? { sub: "k1", email: "k@uni.edu", email_verified: true, name: "K" } : { access_token: "T", id_token: jwt({ iss: issuer, aud: ["a"], exp, nonce: "n", sub: "k1" }) }));
  assert.deepEqual(await get<SigninPlugin>("openid").connect({ issuer: `${issuer}/`, id: "a", secret: "s" }, kc.tools).finish(o), { id: `${issuer}|k1`, name: "K", email: "k@uni.edu", verified: true });
  await assert.rejects(get<SigninPlugin>("openid").connect({ issuer: "https://other.edu", id: "a", secret: "s" }, kc.tools).begin({ ...o, state: "s", challenge: "c" }), /OpenID Connect/);

  const check = (id: string, status: number, body: object) => get<SigninPlugin>(id).connect({ id: "a", secret: "s", tenant }, internet(() => new Response(JSON.stringify(body), { status })).tools).check!();
  await check("google", 400, { error: "invalid_grant" }); // the made-up code is refused, so the client is known
  await assert.rejects(check("google", 401, { error: "invalid_client" }));
  await assert.rejects(check("github", 200, { error: "incorrect_client_credentials" }));
  await assert.rejects(check("microsoft", 400, { error_description: "AADSTS700016: Application not found" }));
});
