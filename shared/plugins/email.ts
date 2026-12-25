import { address, basic, batches, each, json, str, type EmailPlugin, type PluginField } from "./types.js";

const from: PluginField = {
  key: "from", label: "Send from", required: true, hint: "Such as Meridian 2027 <hello@example.org>. The provider must allow this address.",
  pattern: "(?:[^<>\\r\\n]+<)?[^\\s@<>]+@[^\\s@<>]+\\.[^\\s@<>]+>?", message: "Use the form Name <name@example.org>",
};
const key = (label = "API key", hint?: string): PluginField => ({ key: "key", label, type: "password", secret: true, required: true, hint });
const region = (label: string, options: { value: string; label: string }[]): PluginField => ({ key: "region", label, type: "select", options, default: options[0]!.value, required: true, target: true });

export const emailPlugins: EmailPlugin[] = [
  {
    id: "gmail", kind: "email", name: "Gmail", about: "A Gmail or Google Workspace account. Google limits how many emails it sends a day, so it suits small events.",
    help: "https://support.google.com/accounts/answer/185833",
    fields: [
      { key: "user", label: "Gmail address", type: "email", required: true },
      { key: "password", label: "App password", type: "password", secret: true, required: true, hint: "16 letters from your Google account, not your normal password. It needs 2-step verification." },
      { key: "name", label: "Sender name", hint: "Such as Meridian 2027", pattern: "[^<>\"\\r\\n]*", message: "Leave out < > and quotes" },
    ],
    connect: (v, t) => ({
      send: (emails) => t.smtp({ host: "smtp.gmail.com", port: 465, security: "tls", user: str(v, "user"), password: str(v, "password").replace(/\s/g, "") }, str(v, "name") ? `"${str(v, "name")}" <${str(v, "user")}>` : str(v, "user"), emails),
    }),
  },
  {
    id: "brevo", kind: "email", name: "Brevo", about: "Formerly Sendinblue.", help: "https://app.brevo.com/settings/keys/api",
    fields: [key(), from],
    connect: (v, t) => ({
      send: (emails) => each(emails, (e) => {
        const a = address(str(v, "from"));
        return t.request("https://api.brevo.com/v3/smtp/email", json({ sender: a.name ? a : { email: a.email }, to: [{ email: e.to }], subject: e.subject, textContent: e.text, ...(e.replyTo && { replyTo: { email: e.replyTo } }) }, { "api-key": str(v, "key") }));
      }),
    }),
  },
  {
    id: "resend", kind: "email", name: "Resend", about: "Email service for developers.", help: "https://resend.com/api-keys",
    fields: [key(), from],
    connect: (v, t) => ({
      send: (emails) => batches(emails, 100, async (part) => {
        await t.request("https://api.resend.com/emails/batch", json(part.map((e) => ({ from: str(v, "from"), to: [e.to], subject: e.subject, text: e.text, ...(e.replyTo && { reply_to: e.replyTo }) })), { Authorization: `Bearer ${str(v, "key")}` }));
      }),
    }),
  },
  {
    id: "sendgrid", kind: "email", name: "SendGrid", about: "Email service by Twilio.", help: "https://app.sendgrid.com/settings/api_keys",
    fields: [key(), from, region("Region", [{ value: "api", label: "Global" }, { value: "api.eu", label: "European Union" }])],
    connect: (v, t) => ({
      send: (emails) => each(emails, (e) => {
        const a = address(str(v, "from"));
        return t.request(`https://${str(v, "region")}.sendgrid.com/v3/mail/send`, json({ personalizations: [{ to: [{ email: e.to }] }], from: a.name ? a : { email: a.email }, subject: e.subject, content: [{ type: "text/plain", value: e.text }], ...(e.replyTo && { reply_to: { email: e.replyTo } }) }, { Authorization: `Bearer ${str(v, "key")}` }));
      }),
    }),
  },
  {
    id: "mailgun", kind: "email", name: "Mailgun", about: "Email service by Sinch.", help: "https://app.mailgun.com/settings/api_security",
    fields: [key(), { key: "domain", label: "Sending domain", required: true, hint: "Such as mg.example.org", pattern: "[A-Za-z0-9.-]+", message: "Enter only the domain" }, from, region("Region", [{ value: "api", label: "United States" }, { value: "api.eu", label: "European Union" }])],
    connect: (v, t) => ({
      send: (emails) => each(emails, (e) => t.request(`https://${str(v, "region")}.mailgun.net/v3/${str(v, "domain")}/messages`, {
        method: "POST", headers: { Authorization: basic("api", str(v, "key")) },
        body: new URLSearchParams({ from: str(v, "from"), to: e.to, subject: e.subject, text: e.text, ...(e.replyTo && { "h:Reply-To": e.replyTo }) }),
      })),
    }),
  },
  {
    id: "postmark", kind: "email", name: "Postmark", about: "Email service for transactional messages.", help: "https://account.postmarkapp.com/servers",
    fields: [key("Server API token"), from],
    connect: (v, t) => ({
      send: (emails) => batches(emails, 500, async (part) => {
        const out = (await t.request("https://api.postmarkapp.com/email/batch", json(part.map((e) => ({ From: str(v, "from"), To: e.to, Subject: e.subject, TextBody: e.text, ...(e.replyTo && { ReplyTo: e.replyTo }) })), { "X-Postmark-Server-Token": str(v, "key") }))) as unknown as { ErrorCode: number; Message: string }[];
        return part.flatMap((email, i) => (out[i]?.ErrorCode === 0 ? [] : [{ email, error: out[i]?.Message ?? "No answer for this email" }]));
      }),
    }),
  },
  {
    id: "mailjet", kind: "email", name: "Mailjet", about: "Email service with servers in the European Union.", help: "https://app.mailjet.com/account/apikeys",
    fields: [{ key: "user", label: "API key", required: true }, key("Secret key"), from],
    connect: (v, t) => ({
      send: (emails) => batches(emails, 50, async (part) => {
        const a = address(str(v, "from"));
        const out = (await t.request("https://api.mailjet.com/v3.1/send", json({ Messages: part.map((e) => ({ From: { Email: a.email, Name: a.name }, To: [{ Email: e.to }], Subject: e.subject, TextPart: e.text, ...(e.replyTo && { ReplyTo: { Email: e.replyTo } }) })) }, { Authorization: basic(str(v, "user"), str(v, "key")) }))) as { Messages?: { Status?: string; Errors?: { ErrorMessage?: string }[] }[] };
        return part.flatMap((email, i) => (out.Messages?.[i]?.Status === "success" ? [] : [{ email, error: out.Messages?.[i]?.Errors?.[0]?.ErrorMessage ?? "Mailjet did not accept this email" }]));
      }),
    }),
  },
  {
    id: "zeptomail", kind: "email", name: "Zoho ZeptoMail", about: "Transactional email by Zoho, with servers in India.", help: "https://www.zoho.com/zeptomail/help/api-home.html",
    fields: [key("Send mail token", "With or without the words Zoho-enczapikey in front"), from, region("Data centre", [{ value: "in", label: "India" }, { value: "com", label: "United States" }, { value: "eu", label: "Europe" }])],
    connect: (v, t) => ({
      send: (emails) => each(emails, (e) => {
        const a = address(str(v, "from"));
        return t.request(`https://api.zeptomail.${str(v, "region")}/v1.1/email`, json({ from: { address: a.email, name: a.name }, to: [{ email_address: { address: e.to } }], subject: e.subject, textbody: e.text, ...(e.replyTo && { reply_to: [{ address: e.replyTo }] }) }, { Authorization: `Zoho-enczapikey ${str(v, "key").replace(/^Zoho-enczapikey\s+/i, "")}` }));
      }),
    }),
  },
  {
    id: "ses", kind: "email", name: "Amazon SES", about: "Email service by AWS, for large numbers of emails at a low price.", help: "https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html",
    fields: [
      { key: "region", label: "AWS region", required: true, default: "ap-south-1", hint: "Such as ap-south-1 for Mumbai", pattern: "[a-z]{2}(-[a-z]+)+-\\d", message: "Use a region code such as ap-south-1", target: true },
      { key: "user", label: "SMTP user name", required: true, hint: "Create SMTP credentials in SES. Normal access keys do not work." },
      { key: "password", label: "SMTP password", type: "password", secret: true, required: true }, from,
    ],
    connect: (v, t) => ({ send: (emails) => t.smtp({ host: `email-smtp.${str(v, "region")}.amazonaws.com`, port: 465, security: "tls", user: str(v, "user"), password: str(v, "password") }, str(v, "from"), emails) }),
  },
  {
    id: "smtp", kind: "email", name: "Any mail server (SMTP)", about: "Your institution's mail server, Zoho Mail, or any other service with SMTP.", siteOnly: true,
    fields: [
      { key: "host", label: "Server", required: true, half: true, hint: "Such as smtp.example.org", pattern: "[A-Za-z0-9.:-]+", message: "Enter only the server name", target: true },
      { key: "port", label: "Port", type: "number", required: true, half: true, default: 465, target: true },
      { key: "security", label: "Security", type: "select", required: true, default: "tls", target: true, options: [{ value: "tls", label: "TLS, usually port 465" }, { value: "starttls", label: "STARTTLS, usually port 587" }, { value: "none", label: "None, only inside your own network" }] },
      { key: "user", label: "User name", half: true }, { key: "password", label: "Password", type: "password", secret: true, half: true }, from,
    ],
    connect: (v, t) => ({ send: (emails) => t.smtp(v.url ? { url: str(v, "url") } : { host: str(v, "host"), port: Number(v.port), security: str(v, "security"), user: str(v, "user"), password: str(v, "password") }, str(v, "from"), emails) }),
  },
  {
    id: "email-api", kind: "email", name: "Any email API", about: "For a service that is not in this list. You describe the request, and Plenary sends it once for each email.",
    fields: [
      { key: "url", label: "Address", type: "url", required: true, target: true, hint: "Plenary sends a POST request here" },
      { key: "header", label: "Name of the key header", default: "Authorization", required: true, half: true, pattern: "[A-Za-z0-9-]+", message: "Use letters, numbers and hyphens" },
      { key: "key", label: "Value of the key header", type: "password", secret: true, required: true, half: true, hint: "Such as Bearer abc123" },
      { key: "body", label: "Request body (JSON)", type: "area", required: true, default: '{\n  "from": "{{from}}",\n  "to": "{{to}}",\n  "subject": "{{subject}}",\n  "text": "{{text}}",\n  "reply_to": "{{replyTo}}"\n}', hint: "Plenary fills in {{from}}, {{to}}, {{subject}}, {{text}} and {{replyTo}}" }, from,
    ],
    connect: (v, t) => {
      let shape: unknown;
      try {
        shape = JSON.parse(str(v, "body"));
      } catch {
        throw new Error("The request body is not valid JSON");
      }
      // Values go into the parsed text, so quotes in a message cannot break the request.
      const fill = (x: unknown, m: Record<string, string>): unknown =>
        typeof x === "string" ? x.replace(/\{\{(\w+)\}\}/g, (_, k: string) => m[k] ?? "") : Array.isArray(x) ? x.map((y) => fill(y, m)) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, fill(y, m)])) : x;
      return { send: (emails) => each(emails, (e) => t.request(str(v, "url"), json(fill(shape, { from: str(v, "from"), replyTo: "", ...e }), { [str(v, "header")]: str(v, "key") }))) };
    },
  },
];
