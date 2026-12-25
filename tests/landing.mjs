/* Browser test of the project website and the demo inside it. Run: npm run build:landing && npm run test:landing */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { serve } from "../scripts/serve-landing.mjs";

const site = await serve(4182);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });
try {
  const html = readFileSync(new URL("../landing/dist/index.html", import.meta.url), "utf8");
  assert.ok(html.includes("Your whole conference, on your own server."), "the page is readable without scripts");
  const page = await (await browser.newContext({ baseURL: site.base, reducedMotion: "reduce" })).newPage();
  page.setDefaultTimeout(12_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  await page.goto("/");
  // Links to files in the repository and to parts of the page must exist.
  for (const href of await page.locator("a").evaluateAll((l) => l.map((a) => a.getAttribute("href")))) {
    const file = /\/blob\/main\/(.+)$/.exec(href)?.[1];
    if (file) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), href);
    if (href.startsWith("#")) assert.equal(await page.locator(href).count(), 1, href);
  }
  await page.getByRole("tab", { name: /^Money/ }).click();
  await page.getByText("Ocean").click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "ocean" && [...document.images].some((i) => i.src.endsWith("/shots/money-ocean.webp")));
  await page.getByRole("button", { name: "What does it cost?" }).click();
  await page.getByText("free under the MIT licence").waitFor();

  // The demo works from its folder, with no server behind it.
  await page.getByRole("link", { name: "Open the demo" }).click();
  await page.getByRole("button", { name: /^Administrator/ }).click();
  await page.waitForURL("**/demo/dashboard");
  await page.goto("/demo/dashboard/people");
  await page.getByRole("button", { name: "Reset link" }).first().click();
  const link = await page.getByLabel("Reset link").inputValue();
  assert.ok(link.startsWith(`${site.base}/demo/reset#`), link);
  await page.goto("/demo/dashboard");
  await page.getByLabel("Conference", { exact: true }).selectOption({ label: "Harbour Health 2028" });
  await page.waitForURL("**/demo/e/harbour-health/dashboard");
  await page.goto("/demo/dashboard/integrations");
  await page.getByRole("button", { name: "Set up Brevo" }).click();
  await page.getByLabel("API key").fill("typed-in-the-demo");
  await page.getByLabel("Send from").fill("Demo <demo@example.org>");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Saved. Test it").waitFor();
  await page.getByRole("button", { name: "Test", exact: true }).click();
  await page.getByText("The demo does not contact other services").waitFor();
  const kept = await page.evaluate(() => new Promise((ok) => { const r = indexedDB.open("plenary-demo", 1); r.onsuccess = () => { const g = r.result.transaction("kv").objectStore("kv").getAll(); g.onsuccess = () => ok(JSON.stringify(g.result)); }; }));
  assert.ok(kept.includes("demo@example.org") && !kept.includes("typed-in-the-demo"), "the demo keeps no keys");
  await page.goto("/demo/conferences");
  await page.getByRole("link", { name: /Meridian 2027/ }).click();
  await page.getByRole("heading", { name: "Meridian 2027", level: 1 }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/demo/");
  await page.goto("/demo/dashboard");
  await page.getByRole("link", { name: "About Plenary" }).click();
  await page.waitForURL(`${site.base}/`);
  assert.deepEqual(errors, []);
  console.log("ok  landing page and demo");
} finally {
  await browser.close();
  site.close();
}
