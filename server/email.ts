import type { Email } from "../shared/app.js";

export function mailerFromEnv(env: NodeJS.ProcessEnv) {
  if (!env.EMAIL_FROM) return undefined;
  if (env.SMTP_URL) return smtpMailer(env.SMTP_URL, env.EMAIL_FROM);
  return env.RESEND_API_KEY ? resendMailer(env.RESEND_API_KEY, env.EMAIL_FROM) : undefined;
}

/** Sends through any mail server, a few messages at a time. */
export function smtpMailer(url: string, from: string) {
  return async (emails: Email[]) => {
    const { createTransport } = await import("nodemailer");
    const mail = createTransport({ url, pool: true, maxConnections: 4, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000 } as never);
    try {
      const sent = await Promise.allSettled(emails.map((e) => mail.sendMail({ from, to: { name: "", address: e.to }, subject: e.subject, text: e.text })));
      const failed = sent.filter((x) => x.status === "rejected");
      if (failed.length) throw new Error(`${failed.length} of ${emails.length} emails failed: ${String((failed[0] as PromiseRejectedResult).reason)}`);
    } finally {
      mail.close();
    }
  };
}

/** Sends through Resend (https://resend.com) in batches of 100. */
export function resendMailer(apiKey: string, from: string, request: typeof fetch = fetch) {
  return async (emails: Email[]) => {
    for (let i = 0; i < emails.length; i += 100) {
      const res = await request("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(emails.slice(i, i + 100).map((e) => ({ from, to: [e.to], subject: e.subject.replace(/[\r\n]+/g, " "), text: e.text }))),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
  };
}
