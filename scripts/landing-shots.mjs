// Takes the product pictures for the landing page from the demo, in every colour theme.
// Usage: npm run build:landing && node scripts/landing-shots.mjs
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { serve } from "./serve-landing.mjs";

const out = new URL("../landing/public/shots/", import.meta.url);
const site = await serve(4181);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });
const enter = async (page, role) => {
  await page.goto(`${site.base}/demo/login`);
  await page.getByRole("button", { name: new RegExp(`^${role}`) }).click();
  await page.waitForURL("**/dashboard");
};
await Promise.all(["coral", "ocean", "forest", "violet"].map(async (theme) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.25, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  const shot = async (path, name, prepare) => {
    await page.goto(`${site.base}/demo${path}`);
    // The demo notice and the scrollbar are not part of the product.
    await page.addStyleTag({ content: "main{padding-top:36px!important} p:has(> button + a[href='/']){display:none!important} ::-webkit-scrollbar{display:none}" });
    await prepare?.();
    await page.waitForTimeout(900);
    const png = (await page.screenshot()).toString("base64");
    const webp = await page.evaluate(async (d) => {
      const i = new Image(); i.src = `data:image/png;base64,${d}`; await i.decode();
      const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; c.getContext("2d").drawImage(i, 0, 0);
      return c.toDataURL("image/webp", 0.82).split(",")[1];
    }, png);
    await writeFile(new URL(`${name}-${theme}.webp`, out), Buffer.from(webp, "base64"));
  };
  await enter(page, "Administrator");
  await page.goto(`${site.base}/demo/dashboard/settings`);
  await page.getByLabel("Colours").selectOption(theme);
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.getByText("Settings saved").waitFor();
  await shot("/dashboard", "overview");
  await shot("/dashboard/papers", "papers", () => page.getByRole("button", { name: /#110/ }).click());
  await shot("/dashboard/reports", "money");
  await shot("/schedule", "schedule");
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${site.base}/demo/dashboard`);
  await page.getByRole("button", { name: "Menu" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL((u) => u.pathname === "/demo/" || u.pathname === "/demo");
  await enter(page, "Author");
  await shot("/dashboard/ticket", "ticket");
}));
// The picture for link previews.
const og = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" });
await og.goto(site.base);
await og.addStyleTag({ content: "header{position:static!important} header nav, header a[href]:not(:first-child){display:none!important}" });
await og.waitForTimeout(500);
await og.screenshot({ path: fileURLToPath(new URL("../og.png", out)) });
await browser.close();
site.close();
