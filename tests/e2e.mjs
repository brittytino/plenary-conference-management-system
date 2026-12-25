/*
 * Browser test of the main flows against the production build.
 *   npm run build && npm run test:e2e
 * Demo mode always runs. Live mode runs on an EMPTY database when E2E_DATABASE_URL is set,
 * or against a running, empty site with E2E_BASE_URL and E2E_SETUP_TOKEN (for example Docker).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const PDF = { name: "paper.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] });
const servers = [];
async function serve(port, env) {
  const p = spawn(process.execPath, ["--import", "tsx", "server/standalone.ts"], { env: { ...process.env, DATABASE_URL: "", POSTGRES_URL: "", ...env, PORT: String(port) }, stdio: ["ignore", "ignore", "inherit"] });
  servers.push(p);
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 100; i++) {
    if (await fetch(base).then((r) => r.ok, () => false)) return base;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("The server did not start");
}
async function person(base, errors) {
  const ctx = await browser.newContext({ baseURL: base, reducedMotion: "reduce", acceptDownloads: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12_000);
  page.on("pageerror", (e) => errors.push(e.message));
  const p = {
    page,
    go: (path) => page.goto(path),
    click: (name, role = "button") => page.getByRole(role, { name, exact: true }).first().click(),
    fill: (label, v) => page.getByLabel(label).first().fill(v),
    see: (t) => page.getByText(t).first().waitFor(),
    signup: async (name, email) => {
      await p.go("/signup");
      await p.fill("Name", name);
      await p.fill("Email", email);
      await p.fill("Password", "a long password");
      await p.click("Create account");
      await page.waitForURL("**/dashboard");
    },
    register: async (ticket) => {
      await p.go("/register");
      await p.click(`Choose ${ticket}`);
      await page.getByRole("button", { name: /^Register/ }).last().click();
      await p.click("Open my ticket", "link");
    },
  };
  return p;
}

async function demo() {
  const errors = [];
  const u = await person(await serve(4311, {}), errors);
  await u.go("/login");
  await u.page.getByRole("button", { name: /^Administrator/ }).click();
  await u.see("Confirmed income");
  // Accept a paper that is in review, then add a session and find it on the public site.
  await u.go("/dashboard/papers");
  await u.page.getByRole("button", { name: /#114/ }).click();
  await u.click("Accept");
  await u.see("#114 accepted");
  await u.go("/dashboard/content?add=sessions");
  await u.fill("Title", "A brand new session");
  await u.click("Save");
  await u.see("A brand new session"); // listed once the save is done
  await u.go("/schedule");
  await u.see("A brand new session");
  // Each demo role sees its own data, and demo changes survive a reload.
  await u.go("/dashboard");
  await u.click("Sign out");
  await u.page.waitForURL((x) => x.pathname === "/");
  await u.go("/login");
  await u.page.getByRole("button", { name: /^Reviewer/ }).click();
  await u.page.waitForURL("**/dashboard");
  await u.go("/dashboard/reviews");
  await u.click("Review");
  await u.see("Author names are hidden");
  await u.fill("Comments for the authors", "Clear and careful work with a useful result.");
  await u.click("Send review");
  await u.see("Edit review");
  await u.page.reload();
  await u.see("Edit review");
  await u.click("Reset the demo");
  await u.page.waitForURL((x) => x.pathname === "/");
  assert.deepEqual(errors, []);
  console.log("ok  demo mode");
}

async function live() {
  const url = process.env.E2E_DATABASE_URL, running = process.env.E2E_BASE_URL;
  if (!url && !running) return console.log("--  live mode skipped: set E2E_DATABASE_URL to an empty database");
  const errors = [];
  const setupToken = process.env.E2E_SETUP_TOKEN ?? "e2e-token";
  const base = running ?? (await serve(4312, { DATABASE_URL: url, SETUP_TOKEN: setupToken }));
  const chair = await person(base, errors);
  await chair.go("/");
  await chair.see("Set up your conference");
  await chair.fill("Conference name", "Testconf");
  await chair.fill("Your name", "Chair Person");
  await chair.fill("Email", "chair@example.org");
  await chair.fill("Password", "a long password");
  await chair.fill("Setup token", setupToken);
  await chair.page.getByLabel(/^Fill it with a sample/).check();
  await chair.click("Create site");
  await chair.page.waitForURL("**/dashboard");
  await chair.see("Replace the sample tax and payment details");
  await chair.go("/dashboard/settings");
  await chair.page.getByLabel("Colours").selectOption("ocean");
  await chair.click("Save settings");
  await chair.see("Settings saved");

  const [author, reviewer] = await Promise.all([person(base, errors), person(base, errors)]);
  await Promise.all([author.signup("Ada Author", "ada@example.org"), reviewer.signup("Rui Reviewer", "rui@example.org")]);

  // Paid registration: the person waits, the organizer confirms, the QR code appears.
  await author.register("Delegate, India");
  await author.see("Your QR code will appear here");
  await author.see("Scan with any UPI app");
  await author.fill(/transaction reference/, "UTR 998877");
  await author.click("Send reference");
  await author.see("UTR 998877");
  await author.go("/dashboard/submissions/new");
  await author.fill("Title", "An end-to-end paper");
  await author.fill("Abstract", "This abstract is long enough to pass the minimum length for a submission.");
  await author.page.locator("#pdf").setInputFiles(PDF);
  await author.click("Submit");
  await author.see("An end-to-end paper");

  await chair.go("/dashboard/people?q=rui@example.org");
  await chair.page.getByLabel("Role of Rui Reviewer").selectOption("reviewer");
  await chair.see("Role updated");
  await chair.go("/dashboard/registrations");
  await chair.click("Mark as paid");
  await chair.see("Ada Author: confirmed");
  await chair.go("/dashboard/papers");
  await chair.page.getByRole("button", { name: /An end-to-end paper/ }).click();
  await chair.page.getByRole("checkbox", { name: /Rui Reviewer/ }).check();
  await chair.click("Save reviewers");
  await chair.see("Reviewers saved");

  await reviewer.go("/dashboard/reviews");
  await reviewer.click("Review");
  const [file] = await Promise.all([reviewer.page.waitForEvent("download"), reviewer.page.getByRole("button", { name: /submission-101\.pdf/ }).click()]);
  assert.equal(file.suggestedFilename(), "submission-101.pdf");
  await reviewer.fill("Comments for the authors", "Clear and careful work with a useful result.");
  await reviewer.click("Send review");
  await reviewer.see("Edit review");

  await chair.page.reload();
  await chair.click("Accept");
  await chair.see("#101 accepted");
  await author.go("/dashboard/submissions");
  await author.see("Clear and careful work");
  await author.page.locator('input[type="file"]').setInputFiles(PDF);
  await author.see("Final: paper.pdf");

  // Tax invoice and visa letter.
  await author.go("/dashboard/invoice");
  await author.see("CGST at 9%");
  await author.go("/dashboard/letter");
  await author.fill("Passport number", "P1234567");
  await author.see("passport number P1234567");

  // An invited volunteer chooses a password and sees only check-in.
  await chair.go("/dashboard/people");
  await chair.click("Invite someone");
  const box = chair.page.getByRole("dialog");
  await box.getByLabel("Name").fill("Val Volunteer");
  await box.getByLabel("Email").fill("val@example.org");
  await box.getByLabel("Role").selectOption("volunteer");
  await chair.click("Create invitation");
  const link = new URL(await chair.page.getByLabel("Reset link").inputValue());
  const door = await person(base, errors);
  await door.go(link.pathname + link.hash);
  await door.fill("New password", "a long password");
  await door.click("Save password");
  await door.see("Your work as volunteer");
  await door.go("/dashboard/people");
  await door.page.waitForURL("**/dashboard");

  // Check-in, certificate and public verification.
  await author.go("/dashboard/ticket");
  const code = (await author.page.getByText(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/).first().textContent()).trim();
  await door.go("/dashboard/checkin");
  await door.fill("Name, email or code", code);
  await door.page.keyboard.press("Enter");
  await door.see("Undo");
  await door.go("/schedule");
  await door.click("Designing for the days when nothing works");
  await door.page.getByLabel("Your question").fill("Is this recorded?");
  await door.click("Ask");
  await door.see("Is this recorded?");
  await author.go("/dashboard/certificates");
  await author.see("Certificate of attendance");
  const visitor = await person(base, errors);
  await visitor.go("/papers");
  await visitor.see("An end-to-end paper");
  await visitor.go(`/verify/${code}`);
  await visitor.see("Genuine");
  await visitor.see("Accepted paper: An end-to-end paper");
  await visitor.go("/contact");
  await visitor.fill("Name", "Vi Visitor");
  await visitor.fill("Email", "vi@example.org");
  await visitor.fill("Subject", "Hello there");
  await visitor.fill("Message", "Is lunch included?");
  await visitor.click("Send message");
  await visitor.see("Message sent");
  await chair.go("/dashboard/messages");
  await chair.see("Hello there");

  // A second conference: copied from the first, with its own address, people and roles.
  await chair.go("/dashboard/server");
  await chair.click("New conference");
  const form = chair.page.getByRole("dialog");
  await form.getByLabel("Name", { exact: false }).first().fill("Next Conf 2028");
  await form.getByLabel("Start from").selectOption({ label: "A copy of Testconf" });
  await form.getByLabel(/^Show on the public list/).check();
  await chair.click("Create");
  await chair.page.waitForURL("**/e/next-conf-2028/dashboard");
  await chair.see("Get your conference ready");
  await chair.go("/e/next-conf-2028/dashboard/settings?tab=Tickets and schedule");
  await chair.page.getByLabel("Registration is open").check();
  await chair.click("Save settings");
  await chair.see("Settings saved");
  await author.go("/e/next-conf-2028/");
  await author.see("Next Conf 2028");
  await author.go("/e/next-conf-2028/register");
  await author.click("Choose Online");
  await author.page.getByRole("button", { name: /^Register/ }).last().click();
  await author.click("Open my ticket", "link");
  await author.page.waitForURL("**/e/next-conf-2028/dashboard/ticket");
  await door.go("/e/next-conf-2028/dashboard");
  await door.see("Hello, Val");
  assert.equal(await door.page.getByText("Your work as volunteer").count(), 0);
  await visitor.go("/conferences");
  await visitor.page.getByRole("link", { name: /Next Conf 2028/ }).click();
  await visitor.page.waitForURL("**/e/next-conf-2028");
  assert.match(await (await fetch(`${base}/e/next-conf-2028`)).text(), /<title>Next Conf 2028<\/title>/);

  // A change without our header (a cross-site form) is refused, and so is a member acting as organizer.
  assert.equal((await fetch(`${base}/api/contact`, { method: "POST", body: "{}" })).status, 403);
  assert.equal((await author.page.request.get("/api/export")).status(), 403);
  const cookie = (await author.page.context().cookies()).find((c) => c.name === "plenary_session");
  assert.ok(cookie.httpOnly && cookie.sameSite === "Lax");
  assert.deepEqual(errors, []);
  console.log("ok  live mode");
}

const results = await Promise.allSettled([demo(), live()]);
await browser.close();
for (const s of servers) s.kill();
for (const r of results) if (r.status === "rejected") console.error(r.reason);
process.exit(results.some((r) => r.status === "rejected") ? 1 : 0);
