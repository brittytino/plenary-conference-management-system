// Usage: npm run dev, then in another terminal: node scripts/render-shapes.mjs
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const base = process.env.BASE_URL ?? "http://localhost:5173";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader"] });
await mkdir("public/shapes", { recursive: true });
const jobs = [["loops", "what=loops"], ["cross", "what=cross"], ...["coral", "ocean", "forest", "violet"].map((t) => [`hero-${t}`, `what=hero&theme=${t}`])];
await Promise.all(jobs.map(async ([name, query]) => {
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  await page.goto(`${base}/scripts/shapes.html?${query}`);
  await page.waitForSelector("canvas");
  await page.waitForTimeout(6000);
  const size = name === "cross" ? 320 : 720;
  const url = await page.evaluate((s) => {
    const c = document.createElement("canvas");
    c.width = c.height = s;
    c.getContext("2d").drawImage(document.querySelector("canvas"), 0, 0, s, s);
    return c.toDataURL("image/webp", 0.86);
  }, size);
  await writeFile(`public/shapes/${name}.webp`, Buffer.from(url.split(",")[1], "base64"));
}));
await browser.close();
