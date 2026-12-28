import { builtin, KINDS } from "@shared/plugins/index";
import { ROLE_INFO } from "@shared/roles";
import { ROLES, THEMES } from "@shared/schema";
import * as Acc from "@radix-ui/react-accordion";
import { ArrowRight, Check, Copy, Github, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Hero3D } from "@/components/Hero3D";
import { cn } from "@/lib/cn";
import { GUIDE, PLUGINS, REPO } from "./site";

type Theme = (typeof THEMES)[number];

/** The demo is part of the same site, so its pictures are used here too. */
const still = (theme: Theme) => `/demo/shapes/hero-${theme}.webp`;
const shot = (name: string, theme: Theme) => `/shots/${name}-${theme}.webp`;
const DEMO = "/demo/login";

const pill = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-6 font-bold transition";
const Go = ({ href, kind = "solid", children }: { href: string; kind?: "solid" | "soft" | "accent" | "white"; children: ReactNode }) => (
  <a href={href} className={cn(pill, { solid: "bg-solid text-onsolid hover:opacity-85", soft: "bg-raised text-ink hover:bg-line/60", accent: "accent text-white hover:brightness-110", white: "bg-white text-[#10131f] hover:bg-white/85" }[kind])}>{children}</a>
);
function Mark({ className }: { className?: string }) {
  const id = useId();
  return <svg viewBox="0 0 40 52" className={className} aria-hidden><defs><linearGradient id={id} x2="1" y2=".6"><stop stopColor="rgb(var(--a1))" /><stop offset="1" stopColor="rgb(var(--a2))" /></linearGradient></defs><path d="M9 44V19a11 11 0 1 1 11 11h-2" fill="none" stroke={`url(#${id})`} strokeWidth="11" strokeLinecap="round" /></svg>;
}

const TOUR = [
  { id: "overview", title: "Overview", text: "Registrations, papers, income and messages the moment you sign in.", alt: "Dashboard with registrations over time, papers by status and income in rupees and dollars" },
  { id: "papers", title: "Peer review", text: "Assign reviewers, hide author names, compare scores and send decisions.", alt: "A paper with its assigned reviewers and a review with scores" },
  { id: "money", title: "Money", text: "Income per currency with the tax split out, unpaid places and discount codes.", alt: "Finance report with income and tax in rupees and dollars, by ticket and by country" },
  { id: "schedule", title: "Conference website", text: "A public site with schedule, speakers, venue, tickets and news, filled in from the dashboard.", alt: "Public schedule page with sessions by time and room" },
] as const;

const AREAS: [string, string[]][] = [
  ["Papers", ["Call for papers with PDF upload", "Double-blind review and scoring", "Decisions, final versions and a public list"]],
  ["Registration", ["Early-bird dates, limits and discount codes", "QR tickets and personal agendas", "Invitation letters for visas"]],
  ["On the day", ["Badges ready to print", "Check-in by camera or by name", "Audience questions with voting"]],
  ["Afterwards", ["Certificates for attending, presenting and reviewing", "A public page to verify each one", "Session feedback and CSV files"]],
];

const SERVICES = KINDS.map((k) => [{ email: "Email", message: "SMS and WhatsApp", payment: "Payments", signin: "Sign-in", alert: "Alerts and automation", captcha: "Spam protection", analytics: "Visitor statistics" }[k], builtin.filter((p) => p.kind === k).map((p) => p.name)] as const);

const FAQ: [string, string][] = [
  ["What does it cost?", "Nothing. Plenary is free under the MIT licence, also for commercial events. You pay for your own server and domain, and the usual fees of the payment and email providers you choose."],
  ["What do I need to run it?", "A Linux server with Docker and a domain that points to it. The setup script creates the passwords, and HTTPS certificates are handled for you."],
  ["Can people pay online?", "Yes. Attendees can scan a UPI code, send a bank transfer, or pay through Razorpay, Stripe, PhonePe, Cashfree, PayPal, Mollie or Paystack if you connect your own account. UPI and bank payments are confirmed by your finance team."],
  ["Does it handle GST?", "You enter your tax lines, such as CGST 9% and SGST 9%, or VAT in another country, and Plenary puts them on numbered invoices. It does not file returns or register e-invoices, so check with your accountant which taxes apply."],
  ["Can people sign in with Google?", "Yes, and with Microsoft, ORCID, GitHub or your institution's own login, if you connect them. Email and password always work."],
  ["Can one server run several conferences?", "Yes. Each has its own address, website, team, papers, tickets and invoice numbers. People keep one account and can have a different role in each."],
  ["How large can a conference be?", "It is designed for conferences with up to a few thousand people."],
  ["Which languages does it support?", "The interface is in English. Your own texts can be in any language."],
];

export function Landing() {
  const [theme, setTheme] = useState<Theme>("coral");
  const [mounted, setMounted] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => setMounted(true), []);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    let frame = 0;
    const move = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = stage.current;
        if (el) el.style.setProperty("--lean", String(Math.min(1, Math.max(0, (el.getBoundingClientRect().top - innerHeight * 0.12) / (innerHeight * 0.6))).toFixed(3)));
      });
    };
    move();
    addEventListener("scroll", move, { passive: true });
    addEventListener("resize", move);
    return () => { cancelAnimationFrame(frame); removeEventListener("scroll", move); removeEventListener("resize", move); };
  }, []);
  return (
    <div className="overflow-x-clip">
      <a href="#main" className="sr-only z-50 rounded-full bg-solid px-5 py-3 text-onsolid focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>
      <header className="sticky top-0 z-40 px-3 pt-3 sm:px-6">
        <div className="mx-auto flex max-w-[1240px] items-center gap-2 rounded-full bg-rail py-2 pl-5 pr-2 text-white">
          <a href="#main" className="mr-auto flex min-h-11 items-center gap-3 text-lg font-extrabold tracking-tight"><Mark className="h-7" />Plenary</a>
          <nav aria-label="Main" className="hidden md:block"><ul className="flex">{[["Product", "#product"], ["India", "#india"], ["Self-hosting", "#self-hosting"], ["Questions", "#questions"]].map(([l, to]) => <li key={to}><a href={to} className="block rounded-full px-3.5 py-2.5 text-[15px] font-semibold text-white/80 hover:text-white">{l}</a></li>)}</ul></nav>
          <a href={REPO} className="flex min-h-11 items-center gap-2 rounded-full px-3 font-bold hover:bg-white/15" aria-label="Plenary on GitHub"><Github size={20} aria-hidden /><span className="hidden sm:inline">GitHub</span></a>
          <a href={DEMO} className="accent flex min-h-11 items-center rounded-full px-5 text-sm font-bold hover:brightness-110">Open the demo</a>
        </div>
      </header>

      <main id="main">
        <section className="wrap relative grid items-center lg:grid-cols-[1.12fr_1fr]">
          <div className="relative z-10 pt-14 lg:py-20">
            <h1 className="rise text-[clamp(2.75rem,6.1vw,5.2rem)] font-extrabold leading-[1.02] tracking-[-0.045em]">Your whole conference, on your own server.</h1>
            <p className="rise mt-7 max-w-xl text-xl font-medium leading-snug [animation-delay:80ms]">Plenary is open-source software for the website, papers, peer review, registration, payments and check-in. It is free, and your data stays with you.</p>
            <div className="rise mt-9 flex flex-wrap gap-3 [animation-delay:160ms]"><Go href={DEMO}>Open the live demo<ArrowRight size={18} aria-hidden /></Go><Go href="#self-hosting" kind="soft">Install it</Go></div>
          </div>
          <div className="-mx-5 h-[340px] sm:h-[440px] lg:mx-0 lg:h-[600px]" aria-hidden>{mounted ? <Hero3D theme={theme} image={still(theme)} /> : <img src={still("coral")} alt="" className="h-full w-full object-contain" />}</div>
        </section>
        <div ref={stage} className="wrap stage relative z-10 lg:-mt-10">
          <div className="lean frame"><img src={shot("overview", theme)} width={1800} height={1125} alt={TOUR[0].alt} className="block w-full" /></div>
        </div>

        <Tour theme={theme} />

        <section className="wrap mt-24"><h2 className="h-sec max-w-2xl">From the first call for papers to the last certificate</h2>
          <dl className="mt-10 grid gap-x-10 gap-y-9 sm:grid-cols-2 lg:grid-cols-4">{AREAS.map(([title, items]) => <div key={title} className="border-t-2 border-ink pt-5"><dt className="text-2xl font-bold tracking-tight">{title}</dt><dd><ul className="mt-3 space-y-2 text-muted">{items.map((x) => <li key={x}>{x}</li>)}</ul></dd></div>)}</dl>
        </section>

        <India theme={theme} />

        <section id="integrations" className="wrap mt-28 grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <div><h2 className="h-sec">Use the services you already have</h2><p className="mt-4 text-lg text-muted">Add your own accounts and keys in the dashboard. If one email provider fails, the next one takes over. Something missing? A plugin is a single file.</p><p className="mt-6"><a href={PLUGINS} className="font-bold underline decoration-2 underline-offset-4">How plugins work</a></p></div>
          <dl className="space-y-7">{SERVICES.map(([title, names]) => <div key={title}><dt className="text-lg font-bold">{title}</dt><dd className="mt-3 flex flex-wrap gap-2">{names.map((n) => <span key={n} className="rounded-full bg-card px-4 py-2 font-semibold">{n}</span>)}</dd></div>)}</dl>
        </section>

        <section className="wrap mt-28 grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <div><h2 className="h-sec">Everyone sees only their part</h2><p className="mt-4 text-lg text-muted">Volunteers check people in without seeing payments. Finance handles invoices without touching reviews. The server checks every request.</p><p className="mt-6"><a href={DEMO} className="font-bold underline decoration-2 underline-offset-4">Try each role in the demo</a></p></div>
          <dl className="divide-y divide-line">{ROLES.map((r) => <div key={r} className="grid gap-x-6 py-3.5 sm:grid-cols-[190px_1fr]"><dt className="text-lg font-bold">{ROLE_INFO[r].label}</dt><dd className="text-muted">{ROLE_INFO[r].text}</dd></div>)}</dl>
        </section>

        <section className="wrap mt-28">
          <div className="accent relative overflow-hidden rounded-card p-8 text-white sm:p-12">
            <img src={still(theme)} alt="" loading="lazy" className="absolute -right-10 top-1/2 hidden w-[430px] -translate-y-1/2 lg:block" />
            <h2 className="max-w-2xl text-3xl font-bold sm:text-4xl">Each conference gets its own colours. Pick some.</h2>
            <p className="mt-3 max-w-xl text-lg">One server can run all your conferences, each with its own website, team and invoices. The whole page changes with your choice, including the pictures.</p>
            <div role="radiogroup" aria-label="Colour theme" className="mt-8 flex flex-wrap gap-3">{THEMES.map((t) => <label key={t} className="cursor-pointer"><input type="radio" name="theme" value={t} checked={theme === t} onChange={() => setTheme(t)} className="peer sr-only" /><span className="flex min-h-12 items-center gap-3 rounded-full bg-white/15 pl-2 pr-5 font-bold ring-white peer-checked:bg-white peer-checked:text-[#10131f] peer-focus-visible:ring-4"><span data-theme={t} className="accent h-8 w-8 rounded-full ring-2 ring-white" />{t[0]!.toUpperCase() + t.slice(1)}</span></label>)}</div>
          </div>
        </section>

        <Install />

        <section id="questions" className="wrap mt-28 grid gap-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
          <h2 className="h-sec">Questions</h2>
          <Acc.Root type="multiple" className="divide-y divide-line border-y border-line">{FAQ.map(([q, a]) => (
            <Acc.Item key={q} value={q}><Acc.Header><Acc.Trigger className="group flex w-full items-center justify-between gap-6 py-5 text-left text-lg font-bold">{q}<Plus size={22} aria-hidden className="shrink-0 transition group-data-[state=open]:rotate-45" /></Acc.Trigger></Acc.Header><Acc.Content forceMount className="max-w-[62ch] pb-6 text-muted data-[state=closed]:hidden">{a}</Acc.Content></Acc.Item>
          ))}</Acc.Root>
        </section>

        <section className="wrap mb-24 mt-28 text-center">
          <h2 className="mx-auto max-w-3xl text-4xl font-extrabold tracking-[-0.04em] sm:text-6xl">Look around before you install anything.</h2>
          <p className="mx-auto mt-5 max-w-xl text-lg text-muted">The demo is the complete app with a made-up conference. It needs no account, and what you change stays in your browser.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3"><Go href={DEMO} kind="accent">Open the live demo</Go><Go href={REPO} kind="soft"><Github size={18} aria-hidden />View the code</Go></div>
        </section>
      </main>
      <footer className="bg-[#10131f] py-12 text-white"><div className="wrap flex flex-wrap items-center gap-x-8 gap-y-4 font-semibold"><p className="mr-auto flex items-center gap-3 text-xl font-extrabold"><Mark className="h-8" />Plenary</p><a className="hover:underline" href={GUIDE}>Self-hosting guide</a><a className="hover:underline" href={`${REPO}/issues`}>Report a problem</a><a className="hover:underline" href={`${REPO}/blob/main/CONTRIBUTING.md`}>Contribute</a><a className="hover:underline" href={`${REPO}/blob/main/LICENSE`}>MIT licence</a><a className="hover:underline" href="https://tinobritty.in">Made by Tino Britty</a></div></footer>
    </div>
  );
}

function Tour({ theme }: { theme: Theme }) {
  const [at, setAt] = useState(1);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const key = (e: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const n = (at + step + TOUR.length) % TOUR.length;
    setAt(n);
    tabs.current[n]?.focus();
  };
  return (
    <section id="product" className="wrap mt-28">
      <h2 className="h-sec max-w-2xl">The spreadsheets, forms and email threads, in one place</h2>
      <div className="mt-10 grid items-start gap-8 lg:grid-cols-[330px_1fr]">
        <div role="tablist" aria-label="Parts of the product" onKeyDown={key} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">{TOUR.map((x, i) => (
          <button key={x.id} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`tab-${x.id}`} aria-selected={at === i} aria-controls="tour" tabIndex={at === i ? 0 : -1} onClick={() => setAt(i)} className={cn("rounded-3xl px-6 py-5 text-left transition", at === i ? "bg-solid text-onsolid" : "bg-card hover:bg-raised")}><span className="block text-xl font-bold">{x.title}</span><span className={cn("mt-1 block text-[15px]", at === i ? "opacity-80" : "text-muted")}>{x.text}</span></button>
        ))}</div>
        <div id="tour" role="tabpanel" aria-labelledby={`tab-${TOUR[at]!.id}`} className="frame"><img key={TOUR[at]!.id} src={shot(TOUR[at]!.id, theme)} width={1800} height={1125} loading="lazy" alt={TOUR[at]!.alt} className="rise block w-full" /></div>
      </div>
    </section>
  );
}

function India({ theme }: { theme: Theme }) {
  return (
    <section id="india" className="wrap mt-28">
      <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.1fr] lg:gap-16">
        <div>
          <h2 className="h-sec">Ready for India, and for guests from abroad</h2>
          <p className="mt-4 text-lg text-muted">Sell one ticket in rupees and another in dollars. Local delegates scan a UPI code with the amount filled in. Visitors from other countries print an invitation letter for their visa.</p>
          <ul className="mt-7 space-y-3 text-lg font-semibold">{["Numbered tax invoices with CGST and SGST, VAT, or no tax", "GSTIN or tax ID of the buyer's institution", "UPI, bank transfer, Razorpay, PhonePe, Cashfree and Stripe", "Any currency and any time zone"].map((x) => <li key={x} className="flex gap-3"><Check size={22} aria-hidden className="mt-0.5 shrink-0 text-a2" />{x}</li>)}</ul>
        </div>
        <div className="relative mx-auto h-[540px] w-full max-w-[540px]">
          <div className="accent absolute inset-x-0 bottom-0 top-24 rounded-card" />
          <div className="absolute bottom-0 left-6 w-[205px] overflow-hidden rounded-t-[2rem] border-[7px] border-b-0 border-[#10131f] sm:left-10 sm:w-[236px]"><img src={shot("ticket", theme)} width={488} height={1000} loading="lazy" alt="A ticket on a phone, with name, venue and QR code" className="block w-full" /></div>
          <figure className="absolute right-0 top-0 w-[272px] rotate-3 rounded-3xl bg-white p-6 text-[#10131f] shadow-2xl sm:right-4 sm:w-[296px]">
            <figcaption className="text-xl font-extrabold">Tax invoice</figcaption><p className="nums text-sm">MER27-0042</p>
            <dl className="nums mt-5 space-y-2 text-[15px]">{[["Delegate, India", "₹6,355.94"], ["CGST at 9%", "₹572.03"], ["SGST at 9%", "₹572.03"]].map(([k, v]) => <div key={k} className="flex justify-between"><dt>{k}</dt><dd>{v}</dd></div>)}<div className="flex justify-between border-t-2 border-[#10131f] pt-2.5 text-lg font-extrabold"><dt>Total</dt><dd>₹7,500.00</dd></div></dl>
          </figure>
        </div>
      </div>
    </section>
  );
}

const COMMANDS = [`git clone ${REPO} plenary`, "cd plenary", "./docker/setup.sh conference.example.org", "docker compose up -d --build"];
function Install() {
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  return (
    <section id="self-hosting" className="mt-28 bg-[#10131f] py-20 text-white">
      <div className="wrap grid items-start gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
        <div>
          <h2 className="h-sec">Your server, your data</h2>
          <p className="mt-4 text-lg text-white/75">Four commands on a Linux server with Docker. Then open your domain, enter the setup token and name your conference.</p>
          <dl className="mt-8 grid gap-x-8 gap-y-5 sm:grid-cols-2">{[["HTTPS included", "Certificates are created and renewed for you."], ["Daily backups", "Kept for two weeks, with a script to restore them."], ["No tracking", "Plenary sends no usage data to anyone."], ["Fits your setup", "It also runs behind your own nginx or Traefik."]].map(([t, d]) => <div key={t}><dt className="text-lg font-bold">{t}</dt><dd className="text-white/75">{d}</dd></div>)}</dl>
        </div>
        <div className="min-w-0 rounded-card bg-white/[0.08] p-6 sm:p-8">
          <div className="flex items-center justify-between gap-4"><p className="font-bold">On your server</p><button type="button" className="flex min-h-11 items-center gap-2 rounded-full bg-white/15 px-5 text-sm font-bold hover:bg-white/25" onClick={() => navigator.clipboard.writeText(COMMANDS.join("\n")).then(() => setCopied("yes"), () => setCopied("no"))}>{copied === "yes" ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}<span role="status">{copied === "yes" ? "Copied" : copied === "no" ? "Select the text to copy it" : "Copy"}</span></button></div>
          <pre tabIndex={0} className="mt-5 overflow-x-auto pb-2 text-[15px] leading-loose"><code>{COMMANDS.join("\n")}</code></pre>
          <p className="mt-5 text-white/75">Use your own domain in the third line.</p>
          <div className="mt-6"><Go href={GUIDE} kind="white">Read the self-hosting guide</Go></div>
        </div>
      </div>
    </section>
  );
}
