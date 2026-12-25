import type { PaymentProvider } from "../shared/app.js";
import { toMinor } from "../shared/pricing.js";

async function call(request: typeof fetch, url: string, init: RequestInit) {
  const res = await request(url, { ...init, signal: AbortSignal.timeout(15_000) });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

/*
 * Both providers host the payment page, so no card details reach this server.
 * A payment only counts after we ask the provider for its status ourselves.
 */

/** Razorpay Payment Links: cards, UPI, net banking and wallets. */
export function razorpay(keyId: string, secret: string, request: typeof fetch = fetch): PaymentProvider {
  const headers = { Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}`, "Content-Type": "application/json" };
  const base = "https://api.razorpay.com/v1/payment_links";
  return {
    id: "razorpay",
    label: "Razorpay",
    async create(o) {
      const r = await call(request, base, {
        method: "POST", headers,
        body: JSON.stringify({ amount: toMinor(o.amount, o.currency), currency: o.currency, description: o.description.slice(0, 200), reference_id: o.reference, customer: { name: o.name, email: o.email }, notify: { email: false, sms: false }, callback_url: o.returnUrl, callback_method: "get" }),
      });
      return { id: String(r.id), url: String(r.short_url) };
    },
    async status(id) {
      const r = await call(request, `${base}/${encodeURIComponent(id)}`, { headers });
      return { paid: r.status === "paid", minor: Number(r.amount), currency: String(r.currency).toUpperCase() };
    },
    webhookId: (b) => (b as { payload?: { payment_link?: { entity?: { id?: unknown } } } })?.payload?.payment_link?.entity?.id,
  };
}

export function stripe(secret: string, request: typeof fetch = fetch): PaymentProvider {
  const headers = { Authorization: `Bearer ${secret}` };
  const base = "https://api.stripe.com/v1/checkout/sessions";
  return {
    id: "stripe",
    label: "Card (Stripe)",
    async create(o) {
      const body = new URLSearchParams({
        mode: "payment", success_url: o.returnUrl, cancel_url: o.returnUrl, customer_email: o.email, client_reference_id: o.reference,
        "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": o.currency.toLowerCase(), "line_items[0][price_data][unit_amount]": String(toMinor(o.amount, o.currency)), "line_items[0][price_data][product_data][name]": o.description.slice(0, 200),
      });
      const r = await call(request, base, { method: "POST", headers, body });
      return { id: String(r.id), url: String(r.url) };
    },
    async status(id) {
      const r = await call(request, `${base}/${encodeURIComponent(id)}`, { headers });
      return { paid: r.payment_status === "paid", minor: Number(r.amount_total), currency: String(r.currency).toUpperCase() };
    },
    webhookId: (b) => (b as { data?: { object?: { id?: unknown } } })?.data?.object?.id,
  };
}
export function providersFromEnv(env: NodeJS.ProcessEnv): PaymentProvider[] {
  const out: PaymentProvider[] = [];
  if (env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET) out.push(razorpay(env.RAZORPAY_KEY_ID, env.RAZORPAY_KEY_SECRET));
  if (env.STRIPE_SECRET_KEY) out.push(stripe(env.STRIPE_SECRET_KEY));
  return out;
}
