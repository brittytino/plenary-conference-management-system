import { str, type AnalyticsPlugin, type CaptchaPlugin, type PluginField } from "./types.js";

const keys: PluginField[] = [{ key: "siteKey", label: "Site key", required: true }, { key: "secret", label: "Secret key", type: "password", secret: true, required: true }];
const captcha = (id: string, name: string, about: string, help: string, widget: CaptchaPlugin["widget"], verify: string): CaptchaPlugin => ({
  id, kind: "captcha", name, about, help, widget, fields: keys,
  connect: (v, t) => ({
    async verify(token) {
      const r = (await t.request(verify, { method: "POST", body: new URLSearchParams({ secret: str(v, "secret"), response: token }) })) as { success?: boolean; "error-codes"?: string[] };
      return { ok: r.success === true, badKeys: (r["error-codes"] ?? []).some((x) => /secret/.test(x)) };
    },
  }),
});
export const captchaPlugins: CaptchaPlugin[] = [
  captcha("turnstile", "Cloudflare Turnstile", "Usually works without a puzzle.", "https://dash.cloudflare.com/?to=/:account/turnstile", { script: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", global: "turnstile" }, "https://challenges.cloudflare.com/turnstile/v0/siteverify"),
  captcha("hcaptcha", "hCaptcha", "Shows a picture puzzle when it is not sure.", "https://dashboard.hcaptcha.com", { script: "https://js.hcaptcha.com/1/api.js?render=explicit", global: "hcaptcha" }, "https://api.hcaptcha.com/siteverify"),
  captcha("recaptcha", "Google reCAPTCHA", "Version 2, with the “I'm not a robot” box.", "https://www.google.com/recaptcha/admin", { script: "https://www.google.com/recaptcha/api.js?render=explicit", global: "grecaptcha" }, "https://www.google.com/recaptcha/api/siteverify"),
];

export const analyticsPlugins: AnalyticsPlugin[] = [
  {
    id: "plausible", kind: "analytics", name: "Plausible", about: "Statistics without cookies, hosted in the European Union or on your own server.", help: "https://plausible.io/docs",
    fields: [{ key: "domain", label: "Site name in Plausible", required: true, hint: "Such as conference.example.org" }, { key: "url", label: "Address of Plausible", type: "url", required: true, default: "https://plausible.io" }],
    script: (v) => ({ endpoint: `${str(v, "url").replace(/\/+$/, "")}/api/event`, key: str(v, "domain") }),
  },
  {
    id: "umami", kind: "analytics", name: "Umami", about: "Open-source statistics without cookies. Use their cloud or your own server.", help: "https://umami.is/docs/collect-data",
    fields: [{ key: "src", label: "Script address", type: "url", required: true, default: "https://cloud.umami.is/script.js" }, { key: "id", label: "Website ID", required: true, pattern: "[0-9a-f-]{36}", message: "It looks like 1a2b3c4d-…, with 36 characters" }],
    script: (v) => ({ src: str(v, "src"), attributes: { "data-website-id": str(v, "id"), "data-auto-track": "false" } }),
  },
  {
    id: "google-analytics", kind: "analytics", name: "Google Analytics", about: "Version 4. Plenary tells Google not to set cookies, so visitors are counted roughly.", help: "https://support.google.com/analytics/answer/9539598",
    fields: [{ key: "id", label: "Measurement ID", required: true, pattern: "G-[A-Z0-9]{4,20}", message: "It looks like G-ABC123DEF4", hint: "In Google Analytics, turn off “Page changes based on browser history events”, or visits count twice" }],
    script: (v) => ({ src: `https://www.googletagmanager.com/gtag/js?id=${str(v, "id")}`, key: str(v, "id") }),
  },
];
