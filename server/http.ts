import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp, type App } from "../shared/app.js";
import { loadPlugins, presetsFromEnv } from "./plugins.js";
import { connect, postgresStore } from "./postgres.js";
import { createTools } from "./tools.js";

const COOKIE = "plenary_session";
const MAX_BODY = 4_400_000; // just under Vercel's request limit

let app: Promise<App> | undefined;
export function getApp(env: NodeJS.ProcessEnv): Promise<App> | null {
  const url = env.DATABASE_URL || env.POSTGRES_URL;
  if (!url) return null;
  app ??= (async () => {
    const origin = (env.SITE_URL || (env.VERCEL_PROJECT_PRODUCTION_URL && `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`) || "").replace(/\/+$/, "");
    return createApp({
      store: await postgresStore(await connect(url)),
      mode: "live",
      setupToken: env.SETUP_TOKEN,
      origin: origin || undefined,
      plugins: await loadPlugins(env.PLUGINS_DIR || "plugins"),
      presets: presetsFromEnv(env),
      tools: createTools(),
      secretKey: env.SECRET_KEY || undefined,
      background: !env.VERCEL,
    });
  })();
  app.catch(() => (app = undefined)); // retry the connection on the next request
  return app;
}

async function readBody(req: IncomingMessage & { body?: unknown }): Promise<unknown> {
  if (Number(req.headers["content-length"] ?? 0) > MAX_BODY) throw new Error("too large");
  let raw: unknown = "body" in req ? req.body : undefined; // Vercel parses JSON for us
  if (raw === undefined) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > MAX_BODY) throw new Error("too large");
      chunks.push(chunk as Buffer);
    }
    raw = Buffer.concat(chunks);
  }
  if (Buffer.isBuffer(raw)) raw = raw.toString("utf8");
  // Some payment providers call us with a form instead of JSON.
  if (typeof raw === "string" && req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(raw));
  if (typeof raw === "string") return raw ? JSON.parse(raw) : undefined;
  return raw;
}

const metas = new Map<string, { at: number; value: { title: string; description: string } | null }>();
/** Title and description of the conference at this address, for link previews. */
export async function pageMeta(path: string) {
  const slug = /^\/e\/([\w-]+)/.exec(path)?.[1] ?? "";
  const list = !slug && /^\/(conferences\/?)?$/.test(path);
  const key = slug || (list ? path : "");
  const known = metas.get(key);
  if (known && Date.now() - known.at < 30_000) return known.value;
  const app = await getApp(process.env);
  const out = await app?.handle({ method: "GET", path: `${slug && `/e/${slug}`}/meta` });
  const m = out?.status === 200 ? (out.body as { title: string; description: string; site: { name: string; home: string } }) : null;
  const value = m && (list && (path !== "/" || m.site.home === "directory") ? { title: m.site.name, description: "" } : m);
  if (metas.size > 500) metas.clear();
  metas.set(key, { at: Date.now(), value });
  return value;
}

/** Handles /api/* for Vercel, the Vite dev server and the standalone server. */
export async function apiHandler(req: IncomingMessage, res: ServerResponse) {
  const send = (status: number, body: unknown) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(JSON.stringify(body));
  };
  try {
    const ready = getApp(process.env);
    if (!ready) return send(503, { error: "No database is configured", code: "no_database" });
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/api/health") {
      const ok = (await (await ready).handle({ method: "GET", path: "/verify/health" })).status === 200; // reaches the database
      return send(ok ? 200 : 503, { ok });
    }
    const webhook = /^\/api\/webhooks\//.test(url.pathname) || url.searchParams.get("__path")?.startsWith("webhooks/");
    // Browsers cannot add this header across sites without a CORS preflight, which we never allow.
    if (method !== "GET" && !webhook && req.headers["x-plenary"] !== "1") return send(403, { error: "Missing X-Plenary header" });

    let body: unknown;
    try {
      body = method === "GET" ? undefined : await readBody(req);
    } catch (e) {
      const large = (e as Error).message === "too large";
      return send(large ? 413 : 400, { error: large ? "The upload is too large" : "The request is not valid JSON" });
    }
    // A rewrite may hide the original path, so vercel.json also passes it along.
    const rewritten = /^\/api(\/index)?\/?$/.test(url.pathname) ? url.searchParams.get("__path") : null;
    const path = rewritten !== null ? `/${rewritten}` : url.pathname.replace(/^\/api/, "") || "/";
    const token = /(?:^|;\s*)plenary_session=([a-f0-9]+)/.exec(req.headers.cookie ?? "")?.[1];
    const forwarded = process.env.VERCEL || process.env.TRUST_PROXY ? req.headers["x-real-ip"] ?? req.headers["x-forwarded-for"] : undefined;
    const ip = String(forwarded ?? req.socket?.remoteAddress ?? "").split(",")[0]!.trim();
    const out = await (await ready).handle({ method, path, body, token, ip });
    if (out.setToken !== undefined) {
      const secure = req.headers["x-forwarded-proto"] === "https" || process.env.VERCEL ? "; Secure" : "";
      const value = out.setToken ? `${out.setToken}; Max-Age=${14 * 86400}` : "; Max-Age=0";
      res.setHeader("Set-Cookie", `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}`);
    }
    send(out.status, out.body);
  } catch (e) {
    console.error(e);
    send(500, { error: "The database is not reachable. Try again in a moment." });
  }
}
