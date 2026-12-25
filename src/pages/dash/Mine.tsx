import { QRCodeSVG } from "qrcode.react";
import { CalendarPlus, Printer } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Logo } from "@/components/SiteLayout";
import { Button, ConfirmButton, Empty, Form, LinkButton, Paragraphs, Status, TextLink } from "@/components/ui";
import { api, useAct, useBoot, useWorkspace } from "@/lib/api";
import { canSubmit, cn, daysUntil, fmtMoney, fmtRange, fmtStamp, plural, saveIcs } from "@/lib/util";
import { SessionList } from "../site/Schedule";
import { Head } from "./Dashboard";

export function Welcome() {
  const { settings: s, content: c, me } = useBoot();
  const w = useWorkspace().data!;
  const left = daysUntil(s.startDate, s.timezone);
  const todo = w.assignments.filter((a) => !a.review && a.status === "under_review").length;
  const saved = c.sessions.filter((x) => w.bookmarks.includes(x.id));
  return (
    <>
      <Head title={`Hello, ${me!.name.split(" ")[0]}`} />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="accent rounded-card p-7 text-white"><h2 className="text-lg font-bold tracking-normal">{left > 0 ? "Days to go" : s.name}</h2><p className="nums text-6xl font-extrabold tracking-tight">{left > 0 ? left : "Welcome"}</p><p className="mt-6 font-semibold">{fmtRange(s.startDate, s.endDate)}<br />{s.venueName}, {s.city}</p></section>
        <section className="card flex flex-col items-start p-7"><h2 className="text-lg font-bold tracking-normal">My ticket</h2>{w.registration ? <><p className="mb-3 mt-1 text-4xl font-extrabold">{w.registration.ticketName}</p><Status value={w.registration.status} /><p className="mt-auto pt-6"><TextLink to="/dashboard/ticket">Open ticket</TextLink></p></> : <><p className="mb-6 mt-2 text-muted">You are not registered yet.</p><LinkButton to="/register" className="mt-auto">Register</LinkButton></>}</section>
        {me!.role === "reviewer" && <section className="card flex flex-col items-start p-7"><h2 className="text-lg font-bold tracking-normal">Reviews to write</h2><p className="nums mt-1 text-5xl font-extrabold">{todo}</p><p className="mt-1 text-muted">of {plural(w.assignments.length, "assigned paper")}</p><p className="mt-auto pt-6"><TextLink to="/dashboard/reviews">Open reviews</TextLink></p></section>}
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
          {r.status === "pending" && <section className="card p-7"><h2 className="text-xl font-bold">Pay {fmtMoney(r.price, s.currency)}</h2><Paragraphs text={s.paymentInstructions} className="mt-2 text-muted" /><p className="mt-4 rounded-2xl bg-raised p-4">Reference: <b className="nums select-all">{r.code}</b></p>{pay && <LinkButton to={pay} className="mt-5">Pay online</LinkButton>}</section>}
          {s.certificatesEnabled && <section className="card p-7"><h2 className="text-xl font-bold">Certificate</h2><p className="mb-4 mt-1 text-muted">{r.checkedInAt ? "Your certificate of attendance is ready." : "Available after you check in at the venue."}</p>{r.checkedInAt && <LinkButton to="/dashboard/certificate" kind="soft">Open certificate</LinkButton>}</section>}
          {!r.checkedInAt && <ConfirmButton title="Cancel your registration?" body="Your place goes to someone else. Contact the organizers about refunds." action="Cancel registration" onConfirm={() => void run("POST", "/registrations/cancel", {}, "Registration cancelled")}>Cancel registration</ConfirmButton>}
        </div>
      </div>
    </>
  );
}
export function Certificate() {
  const { settings: s } = useBoot();
  const r = useWorkspace().data!.registration;
  if (!s.certificatesEnabled || !r?.checkedInAt) return <><Head title="Certificate" /><Empty title="Your certificate is not ready">It appears after you check in at the venue.</Empty></>;
  return (
    <>
      <Head title="Certificate"><Button onClick={() => print()}><Printer size={18} aria-hidden />Print or save as PDF</Button></Head>
      <article className="relative mx-auto flex aspect-[297/210] max-w-5xl flex-col overflow-hidden rounded-card bg-white p-[6%] text-[#10131f] print:rounded-none">
        <img src="/shapes/loops.webp" alt="" className="absolute -right-[6%] -top-[8%] w-[36%]" />
        <Logo className="h-12 self-start" />
        <p className="mt-auto text-lg font-semibold">Certificate of attendance</p>
        <p className="text-[clamp(1.6rem,5vw,3.6rem)] font-extrabold leading-tight tracking-tight">{r.badgeName}</p>
        <p className="mt-3 max-w-[70%] sm:text-lg">{r.affiliation && `${r.affiliation}. `}Attended {s.name}{s.edition && `, ${s.edition},`} in {s.city}, {s.country}, {fmtRange(s.startDate, s.endDate)}.</p>
        <p className="nums mt-auto text-sm">Verify at {location.host}/verify/{r.code}</p>
      </article>
    </>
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
  const { settings: s, me } = useBoot();
  const qc = useQueryClient();
  return (
    <>
      <Head title="Profile" />
      <div className="grid items-start gap-6 xl:grid-cols-[1.4fr_1fr]">
        <section className="card p-7"><Form submit="Save profile" initial={{ name: me!.name, affiliation: me!.affiliation, country: me!.country, bio: me!.bio, expertise: me!.expertise }} onSubmit={async (v) => { await api("PATCH", "/me", v); await qc.invalidateQueries(); toast.success("Profile saved"); }} fields={[{ key: "name", label: "Name", required: true }, { key: "affiliation", label: "Affiliation", half: true }, { key: "country", label: "Country", half: true }, { key: "bio", label: "Short bio", type: "area" }, { key: "expertise", label: "Topics you know well", type: "checks", options: [...new Set([...s.topics, ...me!.expertise])], hint: "Organizers use this to match papers with reviewers." }]} /></section>
        <section className="card p-7"><h2 className="mb-5 text-xl font-bold">Change password</h2><PasswordForm /></section>
      </div>
    </>
  );
}
function PasswordForm() {
  return <Form submit="Change password" onSubmit={async (v) => { await api("POST", "/me/password", v); toast.success("Password changed. Other devices were signed out."); }} initial={{ current: "", password: "" }} fields={[{ key: "current", label: "Current password", type: "password", autoComplete: "current-password", required: true }, { key: "password", label: "New password", type: "password", autoComplete: "new-password", required: true, hint: "At least 10 characters" }]} />;
}
