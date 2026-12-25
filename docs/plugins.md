# Integrations and plugins

Everything that connects Plenary to an outside service is a plugin. Administrators set them up under **Dashboard → Integrations** with their own accounts. You can also add your own.

## What is built in

| Purpose | Providers |
| :-- | :-- |
| Email | Gmail, Brevo, Resend, SendGrid, Mailgun, Postmark, Mailjet, Zoho ZeptoMail, Amazon SES, any mail server (SMTP), any email API |
| Online payments | Razorpay, Stripe, PhonePe, Cashfree, PayPal, Mollie, Paystack |
| Alerts and automation | Slack, Discord, Google Chat, Telegram, webhook (also for Zapier, Make and n8n) |
| Spam protection | Cloudflare Turnstile, hCaptcha, Google reCAPTCHA v2 |
| Visitor statistics | Plausible, Umami, Google Analytics |

UPI QR codes and bank transfer are part of Plenary and need no provider.

## How they work together

- **Every conference or one.** Site administrators choose whether a provider is for every conference on the server or only this one. Administrators of a single conference can add providers for their own.
- **Email** goes through the first provider in the list. If it fails, the next one takes over. A conference's own providers come first, then the server's.
- **Payments:** attendees see all providers that are on and take the currency of their ticket. A conference with its own payment provider does not use the server's.
- **Alerts** go to all of them, for the events you choose.
- **Password links** for people who belong to several conferences, and for site administrators, only go through a provider for every conference. Otherwise the owner of one conference's email account could open other people's accounts.
- Plugins that contact any address you type, such as SMTP or a webhook, can only be set up by a site administrator.

Use **Test** after saving. If a provider stops working, its card shows the last problem.

## Keys

Keys are encrypted with `SECRET_KEY` from the server's `.env` file before they are saved, and are never shown again. `docker/setup.sh` creates `SECRET_KEY`. On an older install, add it yourself:

```bash
echo "SECRET_KEY=$(openssl rand -hex 32)" >> .env && docker compose up -d
```

Keep a copy with your backups. Without it, the saved keys cannot be read and must be entered again.

## Webhook

The webhook plugin sends a POST request for each event:

```json
{
  "event": "registration.confirmed",
  "text": "Asha Rao's place is confirmed, invoice MER27-0042",
  "conference": "Meridian 2027",
  "link": "https://conference.example.org/dashboard/registrations",
  "at": "2027-03-01T12:00:00.000Z",
  "data": { "id": "…", "name": "Asha Rao", "email": "asha@example.org", "ticket": "Delegate, India", "total": 7500, "currency": "INR" }
}
```

Events: `registration.created`, `registration.confirmed`, `registration.cancelled`, `paper.submitted`, `paper.decided`, `message.received`. The payload contains personal data, so use an `https` address that you control.

If you set a signing secret, the header `X-Plenary-Signature` holds `sha256=` and the HMAC-SHA256 of the request body. An event is sent once and not repeated if your system is down.

## Write your own

Put a file that ends in `.mjs` in the `plugins` folder next to `docker-compose.yml`, then run `docker compose restart app`. The log says whether it was loaded. `plugins/example.mjs.txt` is a working example. This does not work on Vercel, where a plugin must be added to `shared/plugins` instead.

**A plugin runs with full access to your server and data. Only add files you trust.**

```js
export default {
  id: "my-mail",                 // never change it later
  kind: "email",                 // email, payment, alert, captcha or analytics
  name: "My mail service",
  about: "One line for the card.",
  help: "https://example.org/keys",
  fields: [
    { key: "token", label: "API token", type: "password", secret: true, required: true },
    { key: "from", label: "Send from", required: true },
  ],
  connect: (values, tools) => ({
    async send(emails) {         // [{ to, subject, text, replyTo }]
      const failed = [];
      for (const email of emails)
        try {
          await tools.request("https://api.example.org/send", {
            method: "POST",
            headers: { Authorization: `Bearer ${values.token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ from: values.from, ...email }),
          });
        } catch (e) {
          failed.push({ email, error: e.message });
        }
      return failed;             // the next provider tries these
    },
  }),
};
```

What each kind provides:

| Kind | Provides |
| :-- | :-- |
| `email` | `connect()` returns `send(emails)`, which returns the emails that failed |
| `payment` | `connect()` returns `create(order)` → `{ id, url }`, `status(id)` → `{ paid, minor, currency }` and `check()`. Optional: `currencies`, `webhookId(body)`, `webhookEvent` |
| `alert` | `connect()` returns `send(alert)`. The choice of events is added for you |
| `captcha` | `widget: { script, global }`, a `siteKey` field, and `connect()` returns `verify(token)` → `{ ok }` |
| `analytics` | `script(values)` → `{ src, attributes }`. Each visit fires a `plenary:page` event on `window` |

`tools.request(url, options)` returns the JSON answer and throws when the service reports an error or does not answer within 15 seconds. `tools.fetch` is plain `fetch`, and `tools.smtp(server, from, emails)` uses a mail server. For payments, `minor` is the amount in the smallest unit, such as paise. Plenary confirms a place only when `status()` returns the exact amount and currency.

Fields can have `type` (`text`, `email`, `password`, `url`, `number`, `select`, `check`, `checks`, `area`), `options`, `hint`, `required`, `default`, `pattern` with `message`, and `half`. Mark keys with `secret: true`. Mark fields that decide where keys are sent with `target: true`, and list the allowed host names of a link in `hosts`. The full types are in [`shared/plugins/types.ts`](../shared/plugins/types.ts).

To offer your plugin to everyone, add it to `shared/plugins` with a test in `tests/plugins.test.ts` and open a pull request.
