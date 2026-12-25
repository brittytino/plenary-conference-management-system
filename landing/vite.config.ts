import { createReadStream } from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";
import { defineConfig } from "vite";
import base from "../tailwind.config";
import { DESCRIPTION, TITLE } from "./src/site";

const here = import.meta.dirname, up = path.resolve(here, "..");
// Link previews need a full address. Vercel gives it at build time.
const domain = process.env.SITE_ORIGIN ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
export default defineConfig({
  root: here,
  plugins: [react(), {
    // The build puts the demo here. The development server only needs its pictures.
    name: "landing-shapes",
    configureServer: (server) => void server.middlewares.use("/demo/shapes", (req, res) => void createReadStream(path.join(up, "public/shapes", path.basename(req.url ?? ""))).on("error", () => res.writeHead(404).end()).pipe(res)),
  }, { name: "landing-meta", transformIndexHtml: { order: "pre", handler: (html) => html.replaceAll("%TITLE%", TITLE).replaceAll("%DESCRIPTION%", DESCRIPTION).replaceAll("%ORIGIN%", domain) } }],
  resolve: { alias: { "@": path.join(up, "src"), "@shared": path.join(up, "shared") } },
  css: { postcss: { plugins: [tailwindcss({ ...base, content: [`${here}/src/**/*.tsx`, `${up}/src/components/*.tsx`] }), autoprefixer()] } },
  server: { fs: { allow: [up] } },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 900 },
});
