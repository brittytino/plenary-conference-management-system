# Integrations and plugins

Everything that connects Plenary to an outside service is a plugin. Administrators set them up under **Dashboard → Integrations** with their own accounts. You can also add your own.

## What is built in

| Purpose | Providers |
| :-- | :-- |
| Email | Gmail, Brevo, Resend, SendGrid, Mailgun, Postmark, Mailjet, Zoho ZeptoMail, Amazon SES, any mail server (SMTP), any email API |
| SMS and WhatsApp | WhatsApp through Meta, Twilio or Gupshup, SMS through MSG91, Twilio, Vonage or Plivo, any message API |
| Sign in with | Google, Microsoft, ORCID, GitHub, your institution (OpenID Connect) |
| Online payments | Razorpay, Stripe, PhonePe, Cashfree, PayPal, Mollie, Paystack |
| Alerts and automation | Slack, Discord, Google Chat, Telegram, webhook (also for Zapier, Make and n8n) |
| Spam protection | Cloudflare Turnstile, hCaptcha, Google reCAPTCHA v2 |
| Visitor statistics | Plausible, Umami, Google Analytics |

UPI QR codes and bank transfer are part of Plenary and need no provider.

## How they work together

- **Every conference or one.** Site administrators choose whether a provider is for every conference on the server or only this one. Administrators of a single conference can add providers for their own.
- **Email** goes through the first provider in the list. If it fails, the next one takes over. A conference's own providers come first, then the server's.
- **SMS and WhatsApp** work the same way. Only people who enter their number and tick the box get them.
- **Sign-in** is always for the whole server, because people keep one account for all its conferences.
- **Payments:** attendees see all providers that are on and take the currency of their ticket. A conference with its own payment provider does not use the server's.
- **Alerts** go to all of them, for the events you choose.
- **Password links** for people who belong to several conferences, and for site administrators, only go through a provider for every conference. Otherwise the owner of one conference's email account could open other people's accounts.
- Plugins that contact any address you type, such as SMTP or a webhook, can only be set up by a site administrator.

Use **Test** after saving. If a provider stops working, its card shows the last problem.

## SMS and WhatsApp

Once a provider is on, the registration form and the profile ask for an optional mobile number. People who agree get short versions of their personal notifications, such as a confirmed place or a decision on a paper. For updates that you send to a group, tick **Also send by SMS or WhatsApp**. Every message costs money at your provider.

**WhatsApp** only lets organizations start a conversation with a template it has approved. Create one in the category *Utility* with four blanks, in this order, and enter its name in Plenary:

```
Hello {{1}}, news from {{2}}: {{3}} Open {{4}} for details.
```

The blanks are the person's name, the conference, the news and a link.

**SMS in India** needs a sender and a template registered under the DLT rules. With MSG91, create a template that uses `##var1##` for the name, `##var2##` for the conference, `##var3##` for the title and `##var4##` for the link. DLT also requires links to be approved, so leave `##var4##` out if yours is not. Other countries have their own rules for sender names.

## Signing in with Google and others

1. Create an OAuth client at the provider: [Google](https://console.cloud.google.com/apis/credentials) (type *Web application*), [Microsoft Entra](https://entra.microsoft.com), [ORCID](https://orcid.org/developer-tools) or [GitHub](https://github.com/settings/developers).
2. Add the redirect address that Plenary shows, such as `https://conference.example.org/signin/callback`. One address serves all conferences on the server.
3. Enter the client ID and secret under **Dashboard → Integrations** and press **Test**.

For Google, also publish the app on the consent screen, or only your test users can sign in.

- New people get an account straight away. ORCID does not share email addresses, so they are asked for one.
- Someone who already has an account with a password signs in with it once and connects the other account under **Profile**. Plenary does not join accounts by email alone, because someone else could have signed up with that address first.
- If you remove a provider, people who only used that one can choose a password through **Forgot password?**.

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
  kind: "email",                 // email, message, payment, signin, alert, captcha or analytics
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
| `message` | `connect()` returns `send({ to, name, conference, title, text, link })`, which throws when the message was not accepted |
| `signin` | `connect()` returns `begin({ state, nonce, challenge, redirectUri })` → the address of the sign-in page, `finish({ code, verifier, nonce, redirectUri })` → `{ id, name, email, verified }`, and optionally `check()`. Set `verified` only if the provider has checked the email, and check the nonce if you use an ID token |
| `payment` | `connect()` returns `create(order)` → `{ id, url }`, `status(id)` → `{ paid, minor, currency }` and `check()`. Optional: `currencies`, `webhookId(body)`, `webhookEvent` |
| `alert` | `connect()` returns `send(alert)`. The choice of events is added for you |
| `captcha` | `widget: { script, global }`, a `siteKey` field, and `connect()` returns `verify(token)` → `{ ok }` |
| `analytics` | `script(values)` → `{ src, attributes }`. Each visit fires a `plenary:page` event on `window` |

`tools.request(url, options)` returns the JSON answer and throws when the service reports an error or does not answer within 15 seconds. `tools.fetch` is plain `fetch`, and `tools.smtp(server, from, emails)` uses a mail server. For payments, `minor` is the amount in the smallest unit, such as paise. Plenary confirms a place only when `status()` returns the exact amount and currency.

Fields can have `type` (`text`, `email`, `password`, `url`, `number`, `select`, `check`, `checks`, `area`), `options`, `hint`, `required`, `default`, `pattern` with `message`, and `half`. Mark keys with `secret: true`. Mark fields that decide where keys are sent with `target: true`, and list the allowed host names of a link in `hosts`. The full types are in [`shared/plugins/types.ts`](../shared/plugins/types.ts).

To offer your plugin to everyone, add it to `shared/plugins` with a test in `tests/plugins.test.ts` and open a pull request.
