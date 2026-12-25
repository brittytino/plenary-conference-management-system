import { basic, json, str, type PaymentPlugin, type PluginField, type Tools, type Values } from "./types.js";

/*
 * Every provider hosts its own payment page, so no card details reach this server.
 * A payment only counts after we ask the provider for its status ourselves.
 */

const secret = (key: string, label: string, hint?: string): PluginField => ({ key, label, type: "password", secret: true, required: true, hint });
const mode: PluginField = { key: "mode", label: "Mode", type: "select", required: true, default: "test", target: true, options: [{ value: "test", label: "Test, with made-up money" }, { value: "live", label: "Live, with real payments" }] };
const path = (id: string) => encodeURIComponent(id);
const at = (b: unknown, ...keys: string[]) => keys.reduce<unknown>((x, k) => (x as Record<string, unknown> | undefined)?.[k], b);
const PAYPAL_WHOLE = ["HUF", "JPY", "TWD"];

export const paymentPlugins: PaymentPlugin[] = [
  {
    id: "razorpay", kind: "payment", name: "Razorpay", about: "UPI, cards, net banking and wallets in India, and cards from abroad if your account allows them.", help: "https://dashboard.razorpay.com/app/website-app-settings/api-keys",
    webhookEvent: "payment_link.paid",
    webhookId: (b) => at(b, "payload", "payment_link", "entity", "id"),
    fields: [{ key: "id", label: "Key ID", required: true, hint: "Keys that start with rzp_test_ use made-up money", pattern: "rzp_(test|live)_\\w+", message: "It starts with rzp_test_ or rzp_live_" }, secret("secret", "Key secret")],
    connect(v, t) {
      const headers = { Authorization: basic(str(v, "id"), str(v, "secret")) }, base = "https://api.razorpay.com/v1/payment_links";
      return {
        async create(o) {
          const r = await t.request(base, json({ amount: o.minor, currency: o.currency, description: o.description.slice(0, 200), reference_id: o.reference, customer: { name: o.name, email: o.email }, notify: { email: false, sms: false }, callback_url: o.returnUrl, callback_method: "get" }, headers));
          return { id: String(r.id), url: String(r.short_url) };
        },
        async status(id) {
          const r = await t.request(`${base}/${path(id)}`, { headers });
          return { paid: r.status === "paid", minor: Number(r.amount), currency: String(r.currency).toUpperCase() };
        },
        check: () => t.request("https://api.razorpay.com/v1/payments?count=1", { headers }),
      };
    },
  },
  {
    id: "stripe", kind: "payment", name: "Stripe", label: "card (Stripe)", about: "Cards and wallets in many countries and currencies.", help: "https://dashboard.stripe.com/apikeys",
    webhookEvent: "checkout.session.completed",
    webhookId: (b) => at(b, "data", "object", "id"),
    fields: [{ ...secret("key", "Secret key", "Keys that start with sk_test_ use made-up money"), pattern: "[sr]k_(test|live)_\\w+", message: "It starts with sk_test_ or sk_live_" }],
    connect(v, t) {
      const headers = { Authorization: `Bearer ${str(v, "key")}` }, base = "https://api.stripe.com/v1/checkout/sessions";
      const scale = (currency: string) => (["ISK", "UGX"].includes(currency) ? 100 : 1); // Stripe counts these in hundredths
      return {
        async create(o) {
          const body = new URLSearchParams({
            mode: "payment", success_url: o.returnUrl, cancel_url: o.returnUrl, customer_email: o.email, client_reference_id: o.reference,
            "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": o.currency.toLowerCase(), "line_items[0][price_data][unit_amount]": String(o.minor * scale(o.currency)), "line_items[0][price_data][product_data][name]": o.description.slice(0, 200),
          });
          const r = await t.request(base, { method: "POST", headers, body });
          return { id: String(r.id), url: String(r.url) };
        },
        async status(id) {
          const r = await t.request(`${base}/${path(id)}`, { headers }), currency = String(r.currency).toUpperCase();
          return { paid: r.payment_status === "paid", minor: Number(r.amount_total) / scale(currency), currency };
        },
        check: () => t.request(`${base}?limit=1`, { headers }),
      };
    },
  },
  {
    id: "phonepe", kind: "payment", name: "PhonePe", about: "UPI, cards and net banking in India, in rupees.", help: "https://business.phonepe.com", currencies: ["INR"],
    webhookEvent: "checkout.order.completed",
    webhookId: (b) => at(b, "payload", "merchantOrderId"),
    fields: [{ key: "id", label: "Client ID", required: true }, { key: "version", label: "Client version", required: true, default: "1", pattern: "\\d+", message: "Enter a number" }, secret("secret", "Client secret"), mode],
    connect(v, t) {
      const live = v.mode === "live", base = `https://${live ? "api.phonepe.com/apis/pg" : "api-preprod.phonepe.com/apis/pg-sandbox"}/checkout/v2`;
      const token = async () => {
        const r = await t.request(live ? "https://api.phonepe.com/apis/identity-manager/v1/oauth/token" : "https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token", {
          method: "POST", body: new URLSearchParams({ client_id: str(v, "id"), client_version: str(v, "version"), client_secret: str(v, "secret"), grant_type: "client_credentials" }),
        });
        return { Authorization: `O-Bearer ${String(r.access_token)}` };
      };
      return {
        async create(o) {
          const r = await t.request(`${base}/pay`, json({ merchantOrderId: o.reference, amount: o.minor, paymentFlow: { type: "PG_CHECKOUT", merchantUrls: { redirectUrl: o.returnUrl } } }, await token()));
          return { id: o.reference, url: String(r.redirectUrl) };
        },
        async status(id) {
          const r = await t.request(`${base}/order/${path(id)}/status`, { headers: await token() });
          return { paid: r.state === "COMPLETED", minor: Number(r.amount), currency: "INR" };
        },
        check: token,
      };
    },
  },
  {
    id: "paypal", kind: "payment", name: "PayPal", about: "PayPal balance and cards, for guests from abroad. It does not take rupees.", help: "https://developer.paypal.com/dashboard/applications",
    currencies: ["AUD", "BRL", "CAD", "CHF", "CZK", "DKK", "EUR", "GBP", "HKD", "HUF", "ILS", "JPY", "MXN", "NOK", "NZD", "PHP", "PLN", "SEK", "SGD", "THB", "TWD", "USD"],
    webhookEvent: "CHECKOUT.ORDER.APPROVED",
    webhookId: (b) => at(b, "resource", "id"),
    fields: [{ key: "id", label: "Client ID", required: true }, secret("secret", "Secret"), mode],
    connect(v, t) {
      const base = `https://${v.mode === "live" ? "api-m.paypal.com" : "api-m.sandbox.paypal.com"}`;
      const token = async () => {
        const r = await t.request(`${base}/v1/oauth2/token`, { method: "POST", headers: { Authorization: basic(str(v, "id"), str(v, "secret")) }, body: new URLSearchParams({ grant_type: "client_credentials" }) });
        return { Authorization: `Bearer ${String(r.access_token)}` };
      };
      return {
        async create(o) {
          if (PAYPAL_WHOLE.includes(o.currency) && !Number.isInteger(o.amount)) throw new Error(`PayPal takes only whole amounts in ${o.currency}`);
          const r = await t.request(`${base}/v2/checkout/orders`, json({
            intent: "CAPTURE", purchase_units: [{ reference_id: o.reference, description: o.description.slice(0, 127), amount: { currency_code: o.currency, value: o.amount.toFixed(PAYPAL_WHOLE.includes(o.currency) ? 0 : 2) } }],
            payment_source: { paypal: { experience_context: { return_url: o.returnUrl, cancel_url: o.returnUrl, user_action: "PAY_NOW", shipping_preference: "NO_SHIPPING" } } },
          }, await token()));
          const link = (r.links as { rel: string; href: string }[]).find((x) => x.rel === "payer-action" || x.rel === "approve");
          return { id: String(r.id), url: String(link?.href ?? "") };
        },
        async status(id) {
          const headers = await token(), url = `${base}/v2/checkout/orders/${path(id)}`;
          let r = await t.request(url, { headers });
          // PayPal takes the money only when we ask for it. If another request was faster, read the result.
          if (r.status === "APPROVED") r = await t.request(`${url}/capture`, json({}, headers)).catch(() => t.request(url, { headers }));
          const unit = (r.purchase_units as unknown[] | undefined)?.[0];
          const got = (at(unit, "payments", "captures") as { status: string; amount: { value: string; currency_code: string } }[] | undefined)?.find((x) => x.status === "COMPLETED");
          if (!got) return { paid: false, minor: 0, currency: "" };
          const currency = got.amount.currency_code;
          return { paid: true, minor: units(got.amount.value, currency), currency };
        },
        check: token,
      };
    },
  },
  {
    id: "mollie", kind: "payment", name: "Mollie", about: "Cards, iDEAL, Bancontact, SEPA and other European methods.", help: "https://my.mollie.com/dashboard/developers/api-keys",
    webhookId: (b) => at(b, "id"),
    fields: [{ ...secret("key", "API key", "Keys that start with test_ use made-up money"), pattern: "(test|live)_\\w+", message: "It starts with test_ or live_" }],
    connect(v, t) {
      const headers = { Authorization: `Bearer ${str(v, "key")}` }, base = "https://api.mollie.com/v2/payments";
      return {
        async create(o) {
          const r = await t.request(base, json({ amount: { currency: o.currency, value: o.amount.toFixed(digits(o.currency)) }, description: o.description.slice(0, 200), redirectUrl: o.returnUrl, metadata: { reference: o.reference }, ...(o.webhookUrl.startsWith("https://") && { webhookUrl: o.webhookUrl }) }, headers));
          return { id: String(r.id), url: String(at(r, "_links", "checkout", "href")) };
        },
        async status(id) {
          const r = await t.request(`${base}/${path(id)}`, { headers }), a = r.amount as { value: string; currency: string };
          return { paid: r.status === "paid", minor: units(a.value, a.currency), currency: a.currency };
        },
        check: () => t.request("https://api.mollie.com/v2/methods", { headers }),
      };
    },
  },
  {
    id: "paystack", kind: "payment", name: "Paystack", about: "Cards, bank transfer and mobile money in Nigeria, Ghana, Kenya and South Africa.", help: "https://dashboard.paystack.com/#/settings/developers", currencies: ["NGN", "GHS", "KES", "ZAR", "USD"],
    webhookEvent: "charge.success",
    webhookId: (b) => at(b, "data", "reference"),
    fields: [{ ...secret("key", "Secret key", "Keys that start with sk_test_ use made-up money"), pattern: "sk_(test|live)_\\w+", message: "It starts with sk_test_ or sk_live_" }],
    connect(v, t) {
      const headers = { Authorization: `Bearer ${str(v, "key")}` }, base = "https://api.paystack.co/transaction";
      return {
        async create(o) {
          const r = await t.request(`${base}/initialize`, json({ email: o.email, amount: o.minor, currency: o.currency, reference: o.reference, callback_url: o.returnUrl }, headers));
          return { id: o.reference, url: String(at(r, "data", "authorization_url")) };
        },
        async status(id) {
          const d = (await t.request(`${base}/verify/${path(id)}`, { headers })).data as Values;
          return { paid: d.status === "success", minor: Number(d.amount), currency: String(d.currency) };
        },
        check: () => t.request(`${base}?perPage=1`, { headers }),
      };
    },
  },
  {
    id: "cashfree", kind: "payment", name: "Cashfree", about: "UPI, cards and net banking in India, in rupees.", help: "https://merchant.cashfree.com/merchants/pg/developers/api-keys", currencies: ["INR"],
    webhookEvent: "PAYMENT_LINK_EVENT",
    webhookId: (b) => at(b, "data", "link_id"),
    fields: [
      { key: "id", label: "App ID", required: true }, secret("secret", "Secret key"),
      { key: "phone", label: "Contact phone for payments", required: true, pattern: "\\d{10}", message: "Enter 10 digits", hint: "Cashfree needs a phone number for each payment. Plenary does not ask attendees for one, so it sends this." }, mode,
    ],
    connect(v, t) {
      const base = `https://${v.mode === "live" ? "api" : "sandbox"}.cashfree.com/pg/links`;
      const headers = { "x-client-id": str(v, "id"), "x-client-secret": str(v, "secret"), "x-api-version": "2023-08-01" };
      return {
        async create(o) {
          const r = await t.request(base, json({
            link_id: o.reference, link_amount: o.amount, link_currency: o.currency, link_purpose: o.description.slice(0, 200), customer_details: { customer_name: o.name.slice(0, 100), customer_email: o.email, customer_phone: str(v, "phone") },
            link_notify: { send_sms: false, send_email: false }, link_meta: { return_url: o.returnUrl, ...(o.webhookUrl.startsWith("https://") && { notify_url: o.webhookUrl }) },
          }, headers));
          return { id: o.reference, url: String(r.link_url) };
        },
        async status(id) {
          const r = await t.request(`${base}/${path(id)}`, { headers });
          return { paid: r.link_status === "PAID", minor: units(String(r.link_amount_paid), "INR"), currency: String(r.link_currency) };
        },
        check: () => probe(t, base, headers),
      };
    },
  },
];

const digits = (currency: string) => new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits!;
/** "250.50" in the smallest unit. */
const units = (value: string, currency: string) => Math.round(Number(value) * 10 ** digits(currency));
/** Cashfree has no request that only checks the keys. An unknown link answers 404 when they are right. */
async function probe(t: Tools, base: string, headers: Record<string, string>) {
  const r = await t.fetch(`${base}/plenary-check`, { headers, signal: AbortSignal.timeout(15_000) });
  if (r.status === 401 || r.status === 403 || r.status >= 500) throw new Error(`Cashfree answered ${r.status}`);
}
