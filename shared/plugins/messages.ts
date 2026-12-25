import { basic, fill, json, str, type MessagePlugin, type PluginField, type TextMessage } from "./types.js";

const secret = (key: string, label: string, hint?: string): PluginField => ({ key, label, type: "password", secret: true, required: true, hint });
const phone = (key: string, label: string, hint: string): PluginField => ({ key, label, required: true, hint, pattern: "\\+[1-9]\\d{6,14}", message: "Use the full number with + and country code, without spaces" });
const digits = (to: string) => to.replace(/\D/g, "");
const flat = (t: string, max: number) => t.replace(/\s+/g, " ").trim().slice(0, max) || "-";
/** One SMS part holds 70 to 160 characters, so long updates are cut. The link has the rest. */
export const sms = (m: TextMessage) => `${m.conference}: ${flat(m.text, Math.max(40, 420 - m.conference.length - m.link.length))}${m.link && ` ${m.link}`}`;
/** The four blanks of a WhatsApp template. */
const blanks = (m: TextMessage) => [flat(m.name, 60), flat(m.conference, 100), flat(m.text, 600), flat(m.link, 300)];
const template = "Create an approved template with four blanks: Hello {{1}}, news from {{2}}: {{3}} Open {{4}} for details.";

export const messagePlugins: MessagePlugin[] = [
  {
    id: "whatsapp", kind: "message", name: "WhatsApp (Meta)", about: "Directly from Meta, with a WhatsApp Business number.", help: "https://developers.facebook.com/docs/whatsapp/cloud-api/get-started",
    fields: [
      { key: "id", label: "Phone number ID", required: true, pattern: "\\d+", message: "This is a long number from the API setup page, not the phone number itself" },
      secret("token", "Access token", "Use a permanent token from a system user. The one on the setup page ends after a day."),
      { key: "template", label: "Template name", required: true, hint: template, pattern: "[a-z0-9_]+", message: "Use the name exactly as in WhatsApp Manager" },
      { key: "language", label: "Template language", required: true, half: true, default: "en", hint: "Such as en, en_US or hi", pattern: "[a-z]{2,3}(_[A-Z]{2})?", message: "Use a code such as en or en_US" },
      { key: "version", label: "API version", required: true, half: true, default: "v25.0", pattern: "v\\d+\\.\\d", message: "Such as v25.0" },
    ],
    connect(v, t) {
      const base = `https://graph.facebook.com/${str(v, "version")}/${str(v, "id")}`, headers = { Authorization: `Bearer ${str(v, "token")}` };
      return {
        send: (m) => t.request(`${base}/messages`, json({
          messaging_product: "whatsapp", to: digits(m.to), type: "template",
          template: { name: str(v, "template"), language: { code: str(v, "language") }, components: [{ type: "body", parameters: blanks(m).map((text) => ({ type: "text", text })) }] },
        }, headers)),
      };
    },
  },
  {
    id: "twilio-whatsapp", kind: "message", name: "WhatsApp (Twilio)", about: "Through a Twilio account.", help: "https://www.twilio.com/docs/whatsapp",
    fields: [{ key: "sid", label: "Account SID", required: true, pattern: "AC\\w{32}", message: "It starts with AC" }, secret("token", "Auth token"), phone("from", "WhatsApp sender", "Such as +14155238886"), { key: "content", label: "Content template SID", required: true, pattern: "HX\\w{32}", message: "It starts with HX", hint: template }],
    connect: (v, t) => ({ send: (m) => twilio(v, t, { To: `whatsapp:${m.to}`, From: `whatsapp:${str(v, "from")}`, ContentSid: str(v, "content"), ContentVariables: JSON.stringify(Object.fromEntries(blanks(m).map((x, i) => [i + 1, x]))) }) }),
  },
  {
    id: "gupshup", kind: "message", name: "WhatsApp (Gupshup)", about: "Used by many organizations in India.", help: "https://docs.gupshup.io/docs/template-messages",
    fields: [secret("key", "API key"), { key: "app", label: "App name", required: true }, phone("from", "WhatsApp number of the app", "Such as +919876543210"), { key: "template", label: "Template ID", required: true, hint: template }],
    connect: (v, t) => ({
      async send(m) {
        const r = await t.request("https://api.gupshup.io/wa/api/v1/template/msg", {
          method: "POST", headers: { apikey: str(v, "key") },
          body: new URLSearchParams({ channel: "whatsapp", source: digits(str(v, "from")), destination: digits(m.to), "src.name": str(v, "app"), template: JSON.stringify({ id: str(v, "template"), params: blanks(m) }) }),
        });
        if (r.status && r.status !== "submitted") throw new Error(`Gupshup answered: ${JSON.stringify(r).slice(0, 200)}`);
      },
    }),
  },
  {
    id: "msg91", kind: "message", name: "SMS (MSG91)", about: "SMS in India, with templates approved under the DLT rules.", help: "https://control.msg91.com",
    fields: [secret("key", "Auth key"), { key: "template", label: "Template ID", required: true, hint: "Create a template with ##var1## for the name, ##var2## for the conference, ##var3## for the news and, if you like, ##var4## for the link. DLT allows about 30 characters for each." }],
    connect: (v, t) => ({
      async send(m) {
        const r = await t.request("https://control.msg91.com/api/v5/flow", json({ template_id: str(v, "template"), short_url: "0", recipients: [{ mobiles: digits(m.to), var1: flat(m.name, 30), var2: flat(m.conference, 30), var3: flat(m.title, 30), var4: m.link }] }, { authkey: str(v, "key") }));
        if (r.type === "error") throw new Error(`MSG91 answered: ${String(r.message)}`);
      },
    }),
  },
  {
    id: "twilio", kind: "message", name: "SMS (Twilio)", about: "SMS in most countries.", help: "https://console.twilio.com",
    fields: [{ key: "sid", label: "Account SID", required: true, pattern: "AC\\w{32}", message: "It starts with AC" }, secret("token", "Auth token"), { key: "from", label: "Sender", required: true, hint: "A number such as +14155550100, a sender name, or a messaging service SID that starts with MG", pattern: "\\+[1-9]\\d{6,14}|MG\\w{32}|[A-Za-z0-9 ]{1,11}", message: "Use a number with +, a name of up to 11 letters, or an MG… SID" }],
    connect: (v, t) => ({ send: (m) => twilio(v, t, { To: m.to, [/^MG\w{32}$/.test(str(v, "from")) ? "MessagingServiceSid" : "From"]: str(v, "from"), Body: sms(m) }) }),
  },
  {
    id: "vonage", kind: "message", name: "SMS (Vonage)", about: "SMS in most countries, formerly Nexmo.", help: "https://dashboard.nexmo.com",
    fields: [{ key: "key", label: "API key", required: true }, secret("secret", "API secret"), { key: "from", label: "Sender", required: true, hint: "A number, or a name of up to 11 letters", pattern: "\\+?\\d{6,15}|[A-Za-z0-9 ]{1,11}", message: "Use a number or a name of up to 11 letters" }],
    connect: (v, t) => ({
      async send(m) {
        const text = sms(m);
        const r = (await t.request("https://rest.nexmo.com/sms/json", { method: "POST", body: new URLSearchParams({ api_key: str(v, "key"), api_secret: str(v, "secret"), to: digits(m.to), from: str(v, "from").replace(/^\+/, ""), text, type: /[^\x20-\x7e\n]/.test(text) ? "unicode" : "text" }) })) as { messages?: { status: string; "error-text"?: string }[] };
        const bad = r.messages?.find((x) => x.status !== "0");
        if (bad || !r.messages?.length) throw new Error(`Vonage answered: ${bad?.["error-text"] ?? "nothing"}`);
      },
    }),
  },
  {
    id: "plivo", kind: "message", name: "SMS (Plivo)", about: "SMS in most countries.", help: "https://console.plivo.com",
    fields: [{ key: "id", label: "Auth ID", required: true, pattern: "\\w+", message: "Copy it from the console" }, secret("token", "Auth token"), { key: "from", label: "Sender", required: true, hint: "A Plivo number with country code, or a registered sender name" }],
    connect: (v, t) => ({ send: (m) => t.request(`https://api.plivo.com/v1/Account/${str(v, "id")}/Message/`, json({ src: str(v, "from").replace(/^\+/, ""), dst: digits(m.to), text: sms(m) }, { Authorization: basic(str(v, "id"), str(v, "token")) })) }),
  },
  {
    id: "message-api", kind: "message", name: "Any message API", about: "For an SMS or WhatsApp service that is not in this list.",
    fields: [
      { key: "url", label: "Address", type: "url", required: true, target: true, hint: "Plenary sends a POST request here" },
      { key: "header", label: "Name of the key header", default: "Authorization", required: true, half: true, pattern: "[A-Za-z0-9-]+", message: "Use letters, numbers and hyphens" }, { ...secret("key", "Value of the key header"), half: true },
      { key: "body", label: "Request body (JSON)", type: "area", required: true, default: '{\n  "to": "{{to}}",\n  "message": "{{message}}"\n}', hint: "Plenary fills in {{to}} as +919876543210, {{number}} without the +, {{message}}, and the parts {{name}}, {{conference}}, {{title}}, {{text}} and {{link}}" },
    ],
    connect: (v, t) => ({ send: async (m) => t.request(str(v, "url"), json(fill(str(v, "body"), { ...m, number: digits(m.to), message: sms(m) }), { [str(v, "header")]: str(v, "key") })) }),
  },
];
const twilio = (v: Parameters<MessagePlugin["connect"]>[0], t: Parameters<MessagePlugin["connect"]>[1], body: Record<string, string>) =>
  t.request(`https://api.twilio.com/2010-04-01/Accounts/${str(v, "sid")}/Messages.json`, { method: "POST", headers: { Authorization: basic(str(v, "sid"), str(v, "token")) }, body: new URLSearchParams(body) });
