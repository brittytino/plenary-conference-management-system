import type { Registration } from "@shared/schema";
import { QRCodeSVG } from "qrcode.react";
import { CalendarPlus, Printer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { base } from "@/lib/base";
import { can, ROLE_INFO, type Cap } from "@shared/roles";
import { Button, ConfirmButton, Empty, Form, LinkButton, Modal, Paragraphs, Status, TextLink } from "@/components/ui";
import { api, isDemo, useAct, useBoot, useWorkspace } from "@/lib/api";
import { leaveFor } from "@/components/SignIn";
import { canSubmit, cn, daysUntil, fmtMoney, fmtRange, fmtStamp, plural, save, saveIcs } from "@/lib/util";
import { SessionList } from "../site/Schedule";
import { texts } from "../site/shared";
import { Head } from "./Dashboard";

export function Welcome() {
  const { settings: s, content: c, me } = useBoot();
  const w = useWorkspace().data!;
  const left = daysUntil(s.startDate, s.timezone);
  const todo = w.assignments.filter((a) => !a.review && a.status === "under_review").length;
  const work = ([["papers", "Papers", "/dashboard/papers"], ["registrations", "Registrations", "/dashboard/registrations"], ["registrations", "Money and reports", "/dashboard/reports"], ["checkin", "Check-in", "/dashboard/checkin"], ["content", "Website content", "/dashboard/content"], ["messages", "Messages", "/dashboard/messages"]] as [Cap, string, string][]).filter(([cap]) => can(me!.role, cap));
  const saved = c.sessions.filter((x) => w.bookmarks.includes(x.id));
  return (
    <>
      <Head title={`Hello, ${me!.name.split(" ")[0]}`} />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="accent rounded-card p-7 text-white"><h2 className="text-lg font-bold tracking-normal">{left > 0 ? "Days to go" : s.name}</h2><p className="nums text-6xl font-extrabold tracking-tight">{left > 0 ? left : "Welcome"}</p><p className="mt-6 font-semibold">{fmtRange(s.startDate, s.endDate)}<br />{s.venueName}, {s.city}</p></section>
        <section className="card flex flex-col items-start p-7"><h2 className="text-lg font-bold tracking-normal">My ticket</h2>{w.registration ? <><p className="mb-3 mt-1 text-4xl font-extrabold">{w.registration.ticketName}</p><Status value={w.registration.status} /><p className="mt-auto pt-6"><TextLink to="/dashboard/ticket">Open ticket</TextLink></p></> : <><p className="mb-6 mt-2 text-muted">You are not registered yet.</p><LinkButton to="/register" className="mt-auto">Register</LinkButton></>}</section>
        {work.length > 0 && <section className="card p-7"><h2 className="text-lg font-bold tracking-normal">Your work as {ROLE_INFO[me!.role].label.toLowerCase()}</h2><ul className="mt-4 flex flex-wrap gap-2">{work.map(([, l, to]) => <li key={to}><LinkButton to={to} kind="soft">{l}</LinkButton></li>)}</ul></section>}
        {can(me!.role, "review") && <section className="card flex flex-col items-start p-7"><h2 className="text-lg font-bold tracking-normal">Reviews to write</h2><p className="nums mt-1 text-5xl font-extrabold">{todo}</p><p className="mt-1 text-muted">of {plural(w.assignments.length, "assigned paper")}</p><p className="mt-auto pt-6"><TextLink to="/dashboard/reviews">Open reviews</TextLink></p></section>}
        <section className="card flex flex-col items-start p-7"><h2 className="text-lg font-bold tracking-normal">My submissions</h2>{w.submissions.length ? <ul className="mt-3 w-full divide-y divide-line">{w.submissions.slice(0, 3).map((p) => <li key={p.id} className="flex items-center justify-between gap-3 py-3"><span className="font-bold">{p.title}</span><Status value={p.status} /></li>)}</ul> : <p className="mt-2 text-muted">{canSubmit(s) ? "You have not submitted anything yet." : "Submissions are closed."}</p>}<p className="mt-auto pt-6"><TextLink to="/dashboard/submissions">Open submissions</TextLink></p></section>
        <section className="card flex flex-col items-start p-7"><h2 className="text-lg font-bold tracking-normal">My agenda</h2><p className="mt-2 text-muted">{saved.length ? `${plural(saved.length, "session")} starred. First up: ${saved[0]!.title}.` : "Star sessions in the schedule to build your agenda."}</p><p className="mt-auto pt-6"><TextLink to={saved.length ? "/dashboard/agenda" : "/schedule"}>{saved.length ? "Open agenda" : "Browse the schedule"}</TextLink></p></section>
      </div>
    </>
  );
}
export function TicketPage() {
  const { settings: s, content: c } = useBoot();
  const r = useWorkspace().data!.registration;
  const { run } = useAct();
  const [params, setParams] = useSearchParams();
  const back = params.has("paid"), asked = useRef(false);
  // Back from the payment page: ask the provider whether the money arrived.
  useEffect(() => {
    if (!back || asked.current) return;
    asked.current = true;
    void run<{ status: string }>("POST", "/payments", {}).then((x) => {
      if (x?.status === "confirmed") toast.success("Payment received");
      else if (x) toast("The payment has not arrived yet. This page updates when it does.");
      setParams({}, { replace: true });
    });
  });
  if (!r) return <><Head title="My ticket" /><Empty title="You are not registered yet"><LinkButton to="/register" className="mt-4">Register</LinkButton></Empty></>;
  const pay = c.tickets.find((t) => t.id === r.ticketId)?.paymentUrl;
  const ready = r.status === "confirmed";
  return (
    <>
      <Head title="My ticket">{ready && <Button kind="soft" onClick={() => print()}><Printer size={18} aria-hidden />Print</Button>}</Head>
      <div className="grid items-start gap-6 xl:grid-cols-[1.5fr_1fr]">
        <article className="overflow-hidden rounded-card bg-card sm:flex">
          <div className="accent flex-1 p-8 text-white"><p className="text-xl font-extrabold">{s.name}</p><p className="font-semibold">{fmtRange(s.startDate, s.endDate)}</p><p className="mt-14 text-4xl font-extrabold leading-tight">{r.badgeName}</p><p className="mt-1 text-lg font-semibold">{r.affiliation}</p><dl className="mt-10 flex gap-10"><div><dt className="font-semibold">Ticket</dt><dd className="text-xl font-extrabold">{r.ticketName}</dd></div><div><dt className="font-semibold">Venue</dt><dd className="text-xl font-extrabold">{s.venueName}</dd></div></dl></div>
          <div className="grid shrink-0 place-items-center content-center gap-4 border-dashed border-canvas p-8 text-center sm:border-l-4">{ready ? <><div className="rounded-3xl bg-white p-4"><QRCodeSVG value={r.code} size={168} title={`Ticket code ${r.code}`} /></div><p className="nums font-bold">{r.code}</p></> : <><Status value={r.status} /><p className="max-w-[190px] text-muted">Your QR code will appear here when your payment is confirmed.</p></>}</div>
        </article>
        <div className="no-print space-y-6">
          {r.status === "pending" && <Pay r={r} link={pay} />}
          {r.invoice && <section className="card p-7"><h2 className="text-xl font-bold">Invoice</h2><p className="nums mb-4 mt-1 text-muted">{r.invoice.number}, {fmtMoney(r.price, r.quote.currency)}</p><LinkButton to="/dashboard/invoice" kind="soft">Open invoice</LinkButton></section>}
          {ready && <section className="card p-7"><h2 className="text-xl font-bold">Invitation letter</h2><p className="mb-4 mt-1 text-muted">For your visa application or your institution.</p><LinkButton to="/dashboard/letter" kind="soft">Open letter</LinkButton></section>}
          {s.certificatesEnabled && <section className="card p-7"><h2 className="text-xl font-bold">Certificate</h2><p className="mb-4 mt-1 text-muted">{r.checkedInAt ? "Your certificate of attendance is ready." : "Available after you check in at the venue."}</p>{r.checkedInAt && <LinkButton to="/dashboard/certificates" kind="soft">Open certificate</LinkButton>}</section>}
          {!r.checkedInAt && <ConfirmButton title="Cancel your registration?" body="Your place goes to someone else. Contact the organizers about refunds." action="Cancel registration" onConfirm={() => void run("POST", "/registrations/cancel", {}, "Registration cancelled")}>Cancel registration</ConfirmButton>}
        </div>
      </div>
    </>
  );
}
function Pay({ r, link }: { r: Registration; link?: string }) {
  const { settings: s, payments: all } = useBoot();
  const { run, busy } = useAct();
  const { currency } = r.quote;
  const payments = all.filter((p) => !p.currencies || p.currencies.includes(currency));
  const amount = fmtMoney(r.price, currency);
  const upi = s.upiId && currency === "INR" ? `upi://pay?${new URLSearchParams({ pa: s.upiId, pn: s.legalName || s.name, am: r.price.toFixed(2), cu: "INR", tn: r.code }).toString().replace(/\+/g, "%20")}` : "";
  return (
    <section className="card p-7">
      <h2 className="text-xl font-bold">Pay {amount}</h2>
      {r.quote.taxes.length > 0 && <p className="text-sm text-muted">Includes {r.quote.taxes.map((t) => `${t.label} ${fmtMoney(t.amount, currency)}`).join(" and ")}</p>}
      {(payments.length > 0 || link) && <div className="mt-5 flex flex-wrap gap-2">{payments.map((p) => <Button key={p.id} busy={busy} onClick={async () => { const x = await run<{ url: string }>("POST", `/payments/${p.id}`, {}); if (x) location.assign(x.url); }}>Pay with {p.label}</Button>)}{link && <LinkButton to={link} kind={payments.length ? "soft" : "solid"}>Pay online</LinkButton>}</div>}
      {upi && <div className="mt-6 flex flex-wrap items-center gap-5"><div className="rounded-3xl bg-white p-3"><QRCodeSVG value={upi} size={132} title={`UPI code to pay ${amount}`} /></div><div><p className="font-bold">Scan with any UPI app</p><p className="text-sm text-muted">{s.upiId}</p><a href={upi} className="mt-2 inline-block font-bold underline underline-offset-4 sm:hidden">Open UPI app</a></div></div>}
      <Paragraphs text={s.paymentInstructions} className="mt-5 text-muted" />
      <p className="mt-4 rounded-2xl bg-raised p-4">Registration code: <b className="nums select-all">{r.code}</b></p>
      <div className="mt-6 border-t border-line pt-5">{r.reference ? <p><b>Reference sent:</b> {r.reference}. We will confirm your place soon.</p> : <Form submit="Send reference" fields={[{ key: "reference", label: "Paid by UPI or bank? Send the transaction reference", required: true }]} onSubmit={async (v) => { await run("POST", "/registrations/reference", v, "Reference sent"); }} />}</div>
    </section>
  );
}
export function Agenda() {
  const { settings: s, content: c } = useBoot();
  const marks = useWorkspace().data!.bookmarks;
  const list = c.sessions.filter((x) => marks.includes(x.id));
  const clash = list.find((a) => list.some((b) => a.id !== b.id && a.date === b.date && a.start < b.end && b.start < a.end));
  return (
    <>
      <Head title="My agenda">{list.length > 0 && <Button kind="soft" onClick={() => saveIcs(list, s)}><CalendarPlus size={18} aria-hidden />Add to calendar</Button>}</Head>
      {clash && <p className="mb-6 rounded-3xl bg-wait/10 px-6 py-4 font-semibold text-wait">Some of your sessions overlap, starting with “{clash.title}”.</p>}
      {list.length ? <SessionList list={list} showDay /> : <Empty title="Your agenda is empty"><p>Star sessions in the schedule to add them here.</p><LinkButton to="/schedule" className="mt-5">Browse the schedule</LinkButton></Empty>}
    </>
  );
}
export function Notifications() {
  const list = useWorkspace().data!.notifications;
  const qc = useQueryClient();
  // Opening the page marks everything read; the highlight stays until the next visit.
  useEffect(() => () => { void api("POST", "/notifications/read", {}).then(() => qc.invalidateQueries({ queryKey: ["work"] }), () => undefined); }, [qc]);
  return (
    <>
      <Head title="Notifications" />
      <ul className="max-w-3xl space-y-2">{list.map((n) => <li key={n.id}><Link to={n.link} className={cn("block rounded-3xl p-5 transition hover:bg-raised", n.read ? "bg-card/60" : "bg-card")}><span className="flex items-center gap-2.5 text-lg font-bold">{!n.read && <span className="accent h-2.5 w-2.5 rounded-full"><span className="sr-only">Unread</span></span>}{n.title}</span><span className="block whitespace-pre-line text-muted">{n.body}</span><time className="mt-1 block text-sm text-muted">{fmtStamp(n.createdAt)}</time></Link></li>)}</ul>
      {!list.length && <Empty title="No notifications" />}
    </>
  );
}
export function Profile() {
  const { settings: s, me, texting } = useBoot();
  const qc = useQueryClient();
  const phone = texting || Boolean(me!.phone);
  return (
    <>
      <Head title="Profile" />
      <div className="grid items-start gap-6 xl:grid-cols-[1.4fr_1fr]">
        <section className="card p-7"><Form submit="Save profile" initial={{ name: me!.name, affiliation: me!.affiliation, country: me!.country, bio: me!.bio, expertise: me!.expertise, ...(phone && { phone: me!.phone ?? "", textOk: me!.textOk ?? false }) }} onSubmit={async (v) => { await api("PATCH", "/me", v); await qc.invalidateQueries(); toast.success("Profile saved"); }} fields={[{ key: "name", label: "Name", required: true }, { key: "affiliation", label: "Affiliation", half: true }, { key: "country", label: "Country", half: true }, ...(phone ? texts : []), { key: "bio", label: "Short bio", type: "area" }, { key: "expertise", label: "Topics you know well", type: "checks", options: [...new Set([...s.topics, ...me!.expertise])], hint: "Organizers use this to match papers with reviewers." }]} /></section>
        <div className="space-y-6"><section className="card p-7"><h2 className="mb-5 text-xl font-bold">{me!.hasPassword ? "Change password" : "Choose a password"}</h2><PasswordForm fresh={!me!.hasPassword} /></section><SignIns /><YourData /></div>
      </div>
    </>
  );
}
/** Google and other accounts that open this one. */
function SignIns() {
  const { me, signin } = useBoot();
  const { data = [] } = useQuery({ queryKey: ["work", "signins"], queryFn: () => api<{ id: string; provider: string; label: string; name: string }[]>("GET", "/me/signins"), enabled: !isDemo() });
  const { run } = useAct();
  const [open, setOpen] = useState<{ id: string; label: string } | null>(null);
  const go = (id: string, password = "") => leaveFor(id, { link: true, password });
  const free = signin.filter((p) => !data.some((x) => x.provider === p.id));
  if (!data.length && !free.length) return null;
  return (
    <section className="card p-7">
      <h2 className="text-xl font-bold">Other ways to sign in</h2>
      {data.length > 0 && <ul className="mt-3 divide-y divide-line">{data.map((x) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><span className="min-w-0"><span className="block font-bold">{signin.find((p) => p.id === x.provider)?.label ?? x.name}</span><span className="block break-words text-sm text-muted">{x.label}</span></span><ConfirmButton title={`Disconnect ${x.name}?`} body="You can connect it again later." action="Disconnect" onConfirm={() => void run("DELETE", `/me/signins/${x.id}`, undefined, `${x.name} disconnected`)}>Disconnect</ConfirmButton></li>)}</ul>}
      {free.length > 0 && <div className="mt-4 flex flex-wrap gap-2">{free.map((p) => <Button key={p.id} small kind="soft" onClick={() => (me!.hasPassword ? setOpen(p) : void go(p.id).catch((e: Error) => toast.error(e.message)))}>Connect {p.label}</Button>)}</div>}
      <Modal open={Boolean(open)} onClose={() => setOpen(null)} title={`Connect ${open?.label ?? ""}`}><Form submit="Continue" fields={[{ key: "password", label: "Your password", type: "password", required: true, autoComplete: "current-password", hint: "The one for this site" }]} onSubmit={(v) => go(open!.id, v.password as string)} /></Modal>
    </section>
  );
}
function YourData() {
  const { me } = useBoot();
  const [open, setOpen] = useState(false);
  return (
    <section className="card p-7">
      <h2 className="text-xl font-bold">Your data</h2><p className="mb-4 mt-1 text-muted">Download what we hold about you, or delete your account.</p>
      <div className="flex flex-wrap gap-2"><Button kind="soft" small onClick={async () => { try { save("my-data.json", JSON.stringify(await api("GET", "/me/export"), null, 2), "application/json"); } catch (e) { toast.error((e as Error).message); } }}>Download my data</Button><Button kind="danger" small onClick={() => setOpen(true)}>Delete my account</Button></div>
      <Modal open={open} onClose={() => setOpen(false)} title="Delete your account?"><p className="mb-5 text-muted">This cannot be undone. Accounts with papers or an active registration cannot be deleted, and invoices are kept as accounting records.</p><Form submit="Delete my account" fields={me!.hasPassword ? [{ key: "password", label: "Your password", type: "password", required: true, autoComplete: "current-password" }] : []} onSubmit={async (v) => { await api("POST", "/me/delete", v); location.assign(base || "/"); }} /></Modal>
    </section>
  );
}
function PasswordForm({ fresh = false }: { fresh?: boolean }) {
  const qc = useQueryClient();
  return <Form submit={fresh ? "Save password" : "Change password"} onSubmit={async (v) => { await api("POST", "/me/password", v); await qc.invalidateQueries({ queryKey: ["boot"] }); toast.success(fresh ? "Password saved. Other devices were signed out." : "Password changed. Other devices were signed out."); }} initial={{ current: "", password: "" }} fields={[...(fresh ? [] : [{ key: "current", label: "Current password", type: "password" as const, autoComplete: "current-password", required: true }]), { key: "password", label: "New password", type: "password", autoComplete: "new-password", required: true, hint: "At least 10 characters" }]} />;
}
