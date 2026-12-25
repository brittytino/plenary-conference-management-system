/*
 * A plugin connects Plenary to one outside service. The ones in this folder are
 * built in. Organizations add their own as files, see docs/plugins.md.
 */

export type Values = Record<string, string | number | boolean | string[]>;

/** One box in the settings form. */
export interface PluginField {
  key: string;
  label: string;
  type?: "text" | "email" | "password" | "url" | "number" | "select" | "check" | "checks" | "area";
  options?: (string | { value: string; label: string })[];
  hint?: string;
  required?: boolean;
  half?: boolean;
  /** Stored encrypted and never shown again. */
  secret?: boolean;
  default?: string | number | boolean | string[];
  /** A regular expression that the whole value must match, and what to say if it does not. */
  pattern?: string;
  message?: string;
  /** For links: the only host names allowed. */
  hosts?: string[];
  /** Decides where the secrets are sent, so changing it asks for them again. */
  target?: boolean;
}

export interface Tools {
  fetch: typeof fetch;
  /** Sends a request and returns the JSON answer. Throws when the service reports an error. */
  request(url: string, init?: RequestInit): Promise<Record<string, unknown>>;
  smtp(server: SmtpServer, from: string, emails: Email[]): Promise<Failure[]>;
}
export type SmtpServer = { url: string } | { host: string; port: number; security: string; user?: string; password?: string };

export interface Email {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
}
/** An email that was not sent. The next provider in the list tries it again. */
export interface Failure {
  email: Email;
  error: string;
}
export interface Mailer {
  /** Returns the emails that failed. Throwing means that none were sent. */
  send(emails: Email[]): Promise<Failure[] | void>;
}

export interface Order {
  /** In normal units, such as 250.5 rupees. `minor` is the same in the smallest unit. */
  amount: number;
  minor: number;
  currency: string;
  description: string;
  reference: string;
  name: string;
  email: string;
  returnUrl: string;
  webhookUrl: string;
}
export interface Gateway {
  /** Creates a payment page. */
  create(o: Order): Promise<{ id: string; url: string }>;
  /** Asks the provider whether the money arrived. Nothing else confirms a payment. */
  status(id: string): Promise<{ paid: boolean; minor: number; currency: string }>;
  /** A harmless request that fails when the keys are wrong. */
  check(): Promise<unknown>;
}

export interface Alert {
  event: string;
  text: string;
  conference: string;
  link: string;
  at: string;
  data: Record<string, unknown>;
}

interface Base {
  /** Lower-case letters, numbers and hyphens. Do not change it later. */
  id: string;
  name: string;
  about: string;
  /** Where to find the keys. */
  help?: string;
  fields: PluginField[];
  /** Only site administrators may set it up. Always so when a field takes any address. */
  siteOnly?: boolean;
}
export interface EmailPlugin extends Base {
  kind: "email";
  connect(v: Values, t: Tools): Mailer;
}
export interface PaymentPlugin extends Base {
  kind: "payment";
  /** What the button says after "Pay with". */
  label?: string;
  /** Leave out when any currency may work. */
  currencies?: string[];
  /** The event to choose when adding the webhook at the provider. */
  webhookEvent?: string;
  /** Finds our payment id in a webhook. The status is then fetched, never trusted. */
  webhookId?(body: unknown): unknown;
  connect(v: Values, t: Tools): Gateway;
}
export interface AlertPlugin extends Base {
  kind: "alert";
  connect(v: Values, t: Tools): { send(a: Alert): Promise<unknown> };
}
/** The browser widget must offer `window[global].render(element, { sitekey, callback })`. */
export interface CaptchaPlugin extends Base {
  kind: "captcha";
  widget: { script: string; global: string };
  connect(v: Values, t: Tools): { verify(token: string): Promise<{ ok: boolean; badKeys?: boolean }> };
}
export interface AnalyticsPlugin extends Base {
  kind: "analytics";
  /** Sent to the browser. `src` is loaded on public pages, and each visit fires a "plenary:page" event there. */
  script(v: Values): { src?: string; attributes?: Record<string, string>; endpoint?: string; key?: string };
}
export type Plugin = EmailPlugin | PaymentPlugin | AlertPlugin | CaptchaPlugin | AnalyticsPlugin;
export type Kind = Plugin["kind"];
export const KINDS: Kind[] = ["email", "payment", "alert", "captcha", "analytics"];

/* ---------- small helpers for the built-in plugins ---------- */

export const str = (v: Values, key: string) => String(v[key] ?? "").trim();
export const basic = (user: string, password: string) => `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`)))}`;
export const json = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", ...headers }, body: JSON.stringify(body) });
/** Splits "Meridian <hello@example.org>". */
export function address(from: string) {
  const m = /^(.*?)\s*<([^<>]+)>$/.exec(from.trim());
  return m ? { name: m[1]!.replace(/^"|"$/g, "").trim(), email: m[2]!.trim() } : { name: "", email: from.trim() };
}
/** Runs `send` for each email, a few at a time, and collects the ones that failed. */
export async function each(emails: Email[], send: (e: Email) => Promise<unknown>, atOnce = 5): Promise<Failure[]> {
  const failed: Failure[] = [];
  const queue = [...emails];
  const work = async () => {
    for (let e = queue.shift(); e; e = queue.shift())
      try {
        await send(e);
      } catch (x) {
        failed.push({ email: e, error: (x as Error).message });
      }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, emails.length) }, work));
  return failed;
}
/** The same for services that take several emails per request. */
export async function batches(emails: Email[], size: number, send: (e: Email[]) => Promise<Failure[] | void>): Promise<Failure[]> {
  const failed: Failure[] = [];
  for (let i = 0; i < emails.length; i += size) {
    const part = emails.slice(i, i + size);
    try {
      failed.push(...((await send(part)) ?? []));
    } catch (x) {
      failed.push(...part.map((email) => ({ email, error: (x as Error).message })));
    }
  }
  return failed;
}
