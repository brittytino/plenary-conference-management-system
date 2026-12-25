import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { apiHandler, getApp, pageMeta } from "./http.js";

const root = join(process.cwd(), "dist");
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp",
  ".woff2": "font/woff2", ".ico": "image/x-icon", ".zip": "application/zip", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

/** `node server.cjs admin someone@example.org` gives a locked-out person access again. */
async function command([name, email]: string[]) {
  if (name !== "admin" || !email) throw new Error("Usage: admin <email of an existing account>");
  const app = await getApp(process.env);
  if (!app) throw new Error("Set DATABASE_URL first");
  const path = await app.makeAdmin(email);
  if (!path) throw new Error(`Nobody has an account with ${email}`);
  console.log(`${email} is now a site administrator.\nTo choose a new password, open this link within 24 hours:\n${process.env.SITE_URL ?? ""}${path}`);
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
/** The build holds the sample conference's name, so put the real one in. */
async function page(path: string) {
  const html = readFileSync(join(root, "index.html"), "utf8");
  const m = await pageMeta(path).catch(() => null);
  if (!m) return html;
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${esc(m.title)}</title>`)
    .replace(/(property="og:title" content=")[^"]*/, (_, a) => a + esc(m.title))
    .replace(/((?:name="description"|property="og:description") content=")[^"]*/g, (_, a) => a + esc(m.description));
}

const serve = () => {
const server = createServer((req, res) => {
  let path: string;
  try {
    path = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (path.startsWith("/api/")) return void apiHandler(req, res);
  let file = normalize(join(root, path));
  if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) file = join(root, "index.html");
  res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cache-Control", path.startsWith("/assets/") && !file.endsWith("index.html") ? "public, max-age=31536000, immutable" : "no-cache");
  if (file.endsWith("index.html")) return void page(path).then((html) => res.end(html), () => res.writeHead(500).end());
  createReadStream(file).on("error", () => res.writeHead(500).end()).pipe(res);
}).listen(Number(process.env.PORT ?? 3000), () => console.log(`Plenary is running on http://localhost:${process.env.PORT ?? 3000}`));

// Let open requests finish when the container stops.
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 8000).unref();
  });
};

if (process.argv[2]) command(process.argv.slice(2)).then(() => process.exit(0), (e: Error) => { console.error(e.message); process.exit(1); });
else serve();
