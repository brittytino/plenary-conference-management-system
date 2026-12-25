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
import { builtin, type EmailPlugin, type PaymentPlugin, type Plugin, type Values } from "../shared/plugins/index.js";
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
