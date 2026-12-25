// Serves landing/dist the way landing/vercel.json does. Run alone, or import serve().
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../landing/dist/", import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".woff2": "font/woff2" };
export const serve = (port) =>
  new Promise((ok) => {
    const s = createServer(async (req, res) => {
      const path = normalize(new URL(req.url, "http://x").pathname);
      const send = async (file, status = 200) => { const b = await readFile(join(dist, file)); res.writeHead(status, { "Content-Type": types[extname(file)] ?? "application/octet-stream" }).end(b); };
      try { await send(path.endsWith("/") ? `${path}index.html` : path); }
      catch { if (/^\/demo(\/|$)/.test(path)) await send("demo/index.html"); else res.writeHead(404).end("Not found"); }
    }).listen(port, () => ok({ base: `http://localhost:${port}`, close: () => s.close() }));
  });
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log((await serve(Number(process.env.PORT ?? 4180))).base);
