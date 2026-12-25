import type { Email } from "../shared/app.js";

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
