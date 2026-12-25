import { root } from "@/lib/root";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { SignInWith, signinKey } from "@/components/SignIn";
import { Form, LinkButton, type Field } from "@/components/ui";
import { useCaptcha } from "@/components/Captcha";
import { Logo } from "@/components/SiteLayout";
import { api, isDemo, useBoot } from "@/lib/api";
import { usePageTitle } from "@/lib/util";

const f = {
  name: { key: "name", label: "Name", required: true, autoComplete: "name" },
  email: { key: "email", label: "Email", type: "email", required: true, autoComplete: "email" },
  password: { key: "password", label: "Password", type: "password", required: true, autoComplete: "current-password" },
  fresh: { key: "password", label: "Password", type: "password", required: true, autoComplete: "new-password", hint: "At least 10 characters" },
  affiliation: { key: "affiliation", label: "Affiliation", autoComplete: "organization" },
} satisfies Record<string, Field>;

const Frame = ({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) => (
  <div className="wrap grid items-start gap-5 pt-12 lg:grid-cols-[1fr_1fr]">
    <div className="card p-7 sm:p-10"><h1 className="mb-7 text-4xl font-bold">{title}</h1>{children}</div>
    <div className="accent relative hidden min-h-[520px] overflow-hidden rounded-card p-10 text-white lg:block"><img src={`${root}/shapes/loops.webp`} alt="" className="absolute -bottom-16 -right-16 w-[70%]" /><div className="relative">{aside}</div></div>
  </div>
);
/** Only paths on this site, so a link cannot send people elsewhere after sign-in. */
const useNext = () => { const n = useSearchParams()[0].get("next") ?? ""; return /^\/(?![/\\])[\w\-./?=&]*$/.test(n) ? n : "/dashboard"; };
function useEnter() {
  const qc = useQueryClient(), nav = useNavigate(), next = useNext();
  return async (path: string, body: unknown, to = next) => { await api("POST", path, body); await qc.invalidateQueries({ queryKey: ["boot"] }); nav(to, { replace: true }); };
}
const roles: { role: string; title: string; text: string }[] = [
  { role: "organizer", title: "Administrator", text: "Everything, including roles and settings" },
  { role: "chair", title: "Programme chair", text: "Reviewers and decisions" },
  { role: "finance", title: "Finance", text: "Payments, invoices, discounts and reports" },
  { role: "editor", title: "Editor", text: "Website content and messages" },
  { role: "volunteer", title: "Volunteer", text: "Check-in at the door" },
  { role: "author", title: "Author", text: "An accepted paper, its reviews and a ticket" },
  { role: "reviewer", title: "Reviewer", text: "Assigned papers and the review form" },
];
export function Login() {
  const { settings: s, me } = useBoot();
  const enter = useEnter(), next = useNext(), { search } = useLocation();
  usePageTitle("Sign in", s.name);
  if (me) return <Navigate to={next} replace />;
  return (
    <Frame title="Sign in" aside={<p className="max-w-xs text-3xl font-bold leading-tight">Your ticket, papers and agenda in one place.</p>}>
      {isDemo() && (
        <section className="mb-8 border-b border-line pb-8"><h2 className="text-lg font-bold">Try the demo</h2><p className="mb-4 text-muted">Pick a role. Changes stay in this browser.</p>
          <ul className="grid gap-2 sm:grid-cols-2">{roles.map((r) => <li key={r.role}><button type="button" onClick={() => enter(`/auth/demo/${r.role}`, {}).catch((e: Error) => toast.error(e.message))} className="h-full w-full rounded-3xl bg-raised px-5 py-3.5 text-left transition hover:bg-line/60"><span className="block font-bold">{r.title}</span><span className="text-sm text-muted">{r.text}</span></button></li>)}</ul>
        </section>
      )}
      <SignInWith next={next} or="Or use your email and password" />
      <Form fields={[f.email, f.password]} submit="Sign in" onSubmit={(v) => enter("/auth/login", v)} footer={<Link className="font-bold underline underline-offset-4" to="/forgot">Forgot password?</Link>} />
      <p className="mt-7 text-muted">New here? <Link className="font-bold text-ink underline underline-offset-4" to={`/signup${search}`}>Create an account</Link></p>
    </Frame>
  );
}
export function Signup() {
  const { settings: s, me } = useBoot();
  const enter = useEnter(), next = useNext(), { search } = useLocation(), captcha = useCaptcha();
  usePageTitle("Create an account", s.name);
  if (me) return <Navigate to={next} replace />;
  return (
    <Frame title="Create an account" aside={<p className="max-w-xs text-3xl font-bold leading-tight">One account to register, submit papers and plan your days.</p>}>
      <SignInWith next={next} or="Or use your email" />
      <Form fields={[f.name, f.email, f.affiliation, f.fresh]} submit="Create account" onSubmit={(v) => captcha.send((x) => enter("/auth/signup", { ...v, ...x }))}>{captcha.box}</Form>
      <p className="mt-7 text-muted">Already have an account? <Link className="font-bold text-ink underline underline-offset-4" to={`/login${search}`}>Sign in</Link></p>
    </Frame>
  );
}
/** The person comes back here from Google or another provider. */
export function Callback() {
  const { settings: s } = useBoot();
  const [params] = useSearchParams();
  const [query] = useState({ state: params.get("state") ?? "", code: params.get("code") ?? "", denied: params.get("error") });
  const [problem, setProblem] = useState(query.denied ? (query.denied === "access_denied" ? "You cancelled the sign-in." : "The sign-in did not work. Try again or use another way.") : query.code && query.state ? "" : "This page only works right after signing in elsewhere.");
  const [need, setNeed] = useState<{ name: string; email: string } | null>(null);
  const began = useRef(false);
  const ticket = { state: query.state, key: signinKey() };
  const open = (path: string) => location.replace(root + path);
  usePageTitle("Sign in", s.name);
  useEffect(() => {
    if (began.current) return;
    began.current = true;
    history.replaceState(history.state, "", location.pathname); // the code does not belong in the history
    if (problem) return;
    api<{ path?: string; need?: { name: string; email: string } }>("POST", "/auth/signin/finish", { ...ticket, code: query.code })
      .then((r) => (r.path ? open(r.path) : setNeed(r.need!)), (e: Error) => setProblem(e.message));
  });
  if (need) return <Frame title="One last step"><p className="-mt-3 mb-6 text-muted">We need an email address for your ticket and messages.</p><Form initial={need} fields={[f.name, f.email, f.affiliation]} submit="Create account" onSubmit={async (v) => open((await api<{ path: string }>("POST", "/auth/signin/complete", { ...ticket, ...v })).path)} /></Frame>;
  return <Frame title={problem ? "You are not signed in" : "Signing you in…"}>{problem ? <><p role="alert" className="mb-6 text-lg">{problem}</p><LinkButton to="/login">Back to sign in</LinkButton></> : <p role="status" className="text-lg text-muted">This takes a moment.</p>}</Frame>;
}
export function Forgot() {
  const { settings: s, emailEnabled } = useBoot();
  const [sent, setSent] = useState(false);
  const captcha = useCaptcha();
  usePageTitle("Reset your password", s.name);
  return (
    <Frame title="Reset your password">
      {sent ? <p role="status" className="text-lg">If an account has that email, a reset link is on its way. It works for 2 hours.</p>
        : emailEnabled ? <Form fields={[f.email]} submit="Email me a link" onSubmit={async (v) => { await captcha.send((x) => api("POST", "/auth/forgot", { ...v, ...x })); setSent(true); }}>{captcha.box}</Form>
        : <p className="text-lg">This site does not send password emails. <Link to="/contact" className="font-bold underline underline-offset-4">Ask the organizers</Link> for a reset link.</p>}
    </Frame>
  );
}
export function Reset() {
  const { settings: s } = useBoot();
  const enter = useEnter(), { hash } = useLocation();
  const [token] = useState(hash.slice(1));
  usePageTitle("Choose a new password", s.name);
  return <Frame title="Choose a new password"><Form fields={[{ ...f.fresh, label: "New password" }]} submit="Save password" onSubmit={(v) => enter("/auth/reset", { ...v, token }, "/dashboard")} /></Frame>;
}
export function Setup() {
  const enter = useEnter();
  usePageTitle("Set up", "Plenary");
  return (
    <main className="mx-auto max-w-xl px-5 py-14">
      <Logo className="h-14" />
      <h1 className="mt-6 text-4xl font-bold">Set up your conference</h1>
      <p className="mb-8 mt-3 text-lg text-muted">Create the administrator account and name your first conference. Nothing is open to the public until you turn it on.</p>
      <div className="card p-7"><Form initial={{ sample: false, currency: "INR", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata" }} submit="Create site" onSubmit={(v) => enter("/setup", v, "/dashboard")} fields={[{ key: "conference", label: "Conference name", required: true, hint: "Such as Meridian 2027" }, { key: "timezone", label: "Time zone", required: true, half: true, hint: "Such as Asia/Kolkata" }, { key: "currency", label: "Main currency", required: true, half: true, hint: "Three letters, such as INR" }, { ...f.name, label: "Your name" }, f.email, f.affiliation, f.fresh, { key: "token", label: "Setup token", type: "password", required: true, autoComplete: "off", hint: "Printed by the setup script, and saved as SETUP_TOKEN" }, { key: "sample", label: "Fill it with a sample conference", type: "check", hint: "For a first look only. It includes made-up tax and payment details." }]} /></div>
    </main>
  );
}
