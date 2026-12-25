import { readFileSync } from "node:fs";
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { conferenceConfig } from "./conference.config";
import { apiHandler } from "./server/http";

/** Serves /api from the dev server, so `npm run dev` runs the whole app. */
const api = (): Plugin => ({
  name: "plenary-api",
  configureServer(server) {
    server.middlewares.use((req, res, next) => (req.url?.startsWith("/api/") ? void apiHandler(req, res) : next()));
  },
});

/** Puts the conference name in index.html, for link previews and search engines. */
const meta = (): Plugin => {
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return {
    name: "plenary-meta",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => html.replaceAll("%PLENARY_TITLE%", esc(conferenceConfig.name)).replaceAll("%PLENARY_DESCRIPTION%", esc(conferenceConfig.description)),
    },
  };
};

export default defineConfig(({ mode }) => {
  for (const [k, v] of Object.entries(loadEnv(mode, process.cwd(), ""))) process.env[k] ??= v;
  return {
    plugins: [react(), api(), meta()],
    define: { __APP_VERSION__: JSON.stringify((JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version) },
    resolve: { alias: { "@": path.resolve("src"), "@shared": path.resolve("shared") } },
    build: { chunkSizeWarningLimit: 900 },
  };
});
