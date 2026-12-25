// Puts the finished HTML into the built page, so it shows at once and search engines can read it.
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "vite";

const file = new URL("./dist/index.html", import.meta.url);
const vite = await createServer({ configFile: new URL("./vite.config.ts", import.meta.url).pathname, server: { middlewareMode: true, hmr: false }, appType: "custom", logLevel: "error" });
const { render } = await vite.ssrLoadModule("/src/prerender.tsx");
const html = await readFile(file, "utf8");
await writeFile(file, html.replace('<div id="root"></div>', () => `<div id="root">${render()}</div>`));
await vite.close();
