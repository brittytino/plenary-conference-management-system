import { alertPlugins, EVENTS } from "./alerts.js";
import { emailPlugins } from "./email.js";
import { messagePlugins } from "./messages.js";
import { paymentPlugins } from "./payments.js";
import { signinPlugins } from "./signin.js";
import { analyticsPlugins, captchaPlugins } from "./site.js";
import type { Kind, Plugin, PluginField } from "./types.js";

export * from "./types.js";
export { EVENTS };
export const builtin: Plugin[] = [...emailPlugins, ...messagePlugins, ...paymentPlugins, ...signinPlugins, ...alertPlugins, ...captchaPlugins, ...analyticsPlugins];

/** The part of a plugin that the settings screen needs. */
export interface PluginInfo {
  id: string;
  kind: Kind;
  name: string;
  about: string;
  help?: string;
  fields: PluginField[];
  siteOnly: boolean;
  currencies?: string[];
  webhook?: { event?: string };
}
const events: PluginField = { key: "events", label: "Send these", type: "checks", options: EVENTS, default: EVENTS.map((e) => e.value) };
export const fieldsOf = (p: Plugin): PluginField[] => (p.kind === "alert" ? [...p.fields, events] : p.fields);
/** A free address could reach private systems or run a script on the site, and sign-in opens accounts of every conference, so only site administrators may set those up. */
export const siteOnly = (p: Plugin) => Boolean(p.siteOnly) || p.kind === "signin" || p.fields.some((f) => f.type === "url" && !f.hosts?.length);
export const infoOf = (p: Plugin): PluginInfo => ({
  id: p.id, kind: p.kind, name: p.name, about: p.about, help: p.help, fields: fieldsOf(p), siteOnly: siteOnly(p),
  ...(p.kind === "payment" && { currencies: p.currencies, webhook: p.webhookId && { event: p.webhookEvent } }),
});
