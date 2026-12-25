import type { Failure, SmtpServer, Tools } from "../shared/plugins/index.js";

const quiet = (url: string) => new URL(url).host; // paths can hold tokens, so errors name only the host

/** How plugins reach other services from the server. */
export const createTools = (request: typeof fetch = fetch): Tools => ({
  fetch: request,
  async request(url, init) {
    let res: Response;
    try {
      res = await request(url, { ...init, signal: AbortSignal.timeout(15_000) });
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code;
      throw new Error(`${quiet(url)} did not answer${cause ? ` (${cause})` : ""}`);
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`${quiet(url)} answered ${res.status}: ${text.slice(0, 300)}`);
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return {}; // some services answer "ok" or nothing
    }
  },
  /** Sends through a mail server, a few messages at a time. */
  async smtp(server: SmtpServer, from, emails) {
    const { createTransport } = await import("nodemailer");
    const target = "url" in server ? { url: server.url } : {
      host: server.host, port: server.port, secure: server.security === "tls", requireTLS: server.security === "starttls",
      ...(server.user && { auth: { user: server.user, pass: server.password } }),
    };
    const mail = createTransport({ ...target, pool: true, maxConnections: 4, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 } as never);
    try {
      const sent = await Promise.allSettled(emails.map((e) => mail.sendMail({ from, to: { name: "", address: e.to }, replyTo: e.replyTo, subject: e.subject, text: e.text })));
      return sent.flatMap((x, i): Failure[] => (x.status === "rejected" ? [{ email: emails[i]!, error: String((x.reason as Error)?.message ?? x.reason) }] : []));
    } finally {
      mail.close();
    }
  },
});
