import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { builtin, KINDS, type Plugin, type Values } from "../shared/plugins/index.js";

const fn = z.custom<() => unknown>((v) => typeof v === "function", "must be a function");
const field = z.looseObject({ key: z.string().regex(/^[A-Za-z]\w*$/), label: z.string(), type: z.enum(["text", "email", "password", "url", "number", "select", "check", "checks", "area"]).optional() });
const shape = z.looseObject({ id: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/), kind: z.enum(KINDS), name: z.string().min(1), about: z.string(), fields: z.array(field), connect: fn.optional(), script: fn.optional(), widget: z.object({ script: z.string(), global: z.string() }).optional() })
  .refine((p) => (p.kind === "analytics" ? p.script : p.connect), "is missing connect(), or script() for analytics")
  .refine((p) => p.kind !== "captcha" || p.widget, "is missing widget");

/** The built-in plugins and every *.mjs file in the plugins folder. A broken file is reported and skipped. */
export async function loadPlugins(dir: string): Promise<Plugin[]> {
  const all = [...builtin];
  if (!existsSync(dir)) return all;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".mjs")).sort())
    try {
      const { default: found } = (await import(pathToFileURL(join(resolve(dir), file)).href)) as { default: unknown };
      for (const x of Array.isArray(found) ? found : [found]) {
        const r = shape.safeParse(x);
        if (!r.success) throw new Error(r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; "));
        if (all.some((p) => p.id === r.data.id)) throw new Error(`there is already a plugin called ${r.data.id}`);
        all.push(x as Plugin);
        console.log(`Plugin loaded: ${r.data.name} (${file})`);
      }
    } catch (e) {
      console.error(`Plugin ${file} was skipped: ${(e as Error).message}`);
    }
  return all;
}

/** Providers set up in the server's settings file. They work for every conference. */
export function presetsFromEnv(env: NodeJS.ProcessEnv): { plugin: string; values: Values }[] {
  const out: { plugin: string; values: Values }[] = [];
  const from = env.EMAIL_FROM;
  if (from && env.SMTP_URL) out.push({ plugin: "smtp", values: { url: env.SMTP_URL, from } });
  if (from && env.RESEND_API_KEY) out.push({ plugin: "resend", values: { key: env.RESEND_API_KEY, from } });
  if (env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET) out.push({ plugin: "razorpay", values: { id: env.RAZORPAY_KEY_ID, secret: env.RAZORPAY_KEY_SECRET } });
  if (env.STRIPE_SECRET_KEY) out.push({ plugin: "stripe", values: { key: env.STRIPE_SECRET_KEY } });
  return out;
}
