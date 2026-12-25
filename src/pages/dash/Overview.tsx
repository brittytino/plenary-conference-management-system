import type { Submission } from "@shared/schema";
import { ArrowDown, ArrowUp, ClipboardList, Mail, ScanLine } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { Bars, Meter, Ring, Trend, type Point } from "@/components/charts";
import { Avatar, Empty, LinkButton, Pill, Status, Tabs } from "@/components/ui";
import { isDemo, useBoot, useWorkspace } from "@/lib/api";
import { fmtMoney, fmtStamp, plural } from "@/lib/util";
import { Head } from "./Dashboard";
import { average } from "./Papers";

const localDay = (d: Date | string) => new Intl.DateTimeFormat("en-CA", { dateStyle: "short" }).format(new Date(d));
function lastDays(n: number) {
  return Array.from({ length: n }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (n - 1 - i)); return d; });
}
/** What is missing before this conference can open. Disappears when everything is done. */
function Checklist() {
  const { settings: s, content: c } = useBoot();
  const paid = c.tickets.some((t) => t.price > 0);
  const steps: [boolean, string, string][] = [
    [Boolean(s.city && s.venueName), "Check the dates and add the venue", "/dashboard/settings?tab=Dates and place"],
    [Boolean(s.description), "Write an introduction for the home page", "/dashboard/settings?tab=Basics"],
    [s.topics.length > 0, "Add paper topics and guidelines", "/dashboard/settings?tab=Papers"],
    [c.tickets.length > 0, "Add tickets", "/dashboard/tickets"],
    [!paid || Boolean(s.legalName && s.paymentInstructions && !s.upiId.endsWith("@examplebank")), s.upiId.endsWith("@examplebank") ? "Replace the sample tax and payment details" : "Add your payment and invoice details", "/dashboard/settings?tab=Money and tax"],
    [c.pages.length > 0, "Add your privacy, refund and conduct pages", "/dashboard/content?add=pages"],
    [s.registrationOpen || s.submissionsOpen, "Open registration or the call for papers", "/dashboard/settings?tab=Tickets and schedule"],
  ];
  const left = steps.filter(([ok]) => !ok);
  if (isDemo() || !left.length) return null;
  return (
    <section className="card mb-6 p-7">
      <h2 className="text-xl font-bold">Get your conference ready</h2><p className="mt-1 text-muted">{steps.length - left.length} of {steps.length} done</p>
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">{left.map(([, text, to]) => <li key={text}><Link to={to} className="flex min-h-12 items-center gap-3 rounded-2xl bg-raised px-5 py-3 font-bold hover:bg-line/60"><span aria-hidden className="h-4 w-4 shrink-0 rounded-full border-2 border-current" />{text}</Link></li>)}</ul>
    </section>
  );
}
export function Overview() {
  const { content } = useBoot();
  const org = useWorkspace().data!.organizer!;
  const [tab, setTab] = useState<"papers" | "people" | "activity">("papers");
  const regs = org.registrations.filter((r) => r.status !== "cancelled");
  const count = (day: string) => regs.filter((r) => localDay(r.createdAt) === day).length;
  const name = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", o).format(d);
  const trend: Point[] = lastDays(30).map((d) => ({ label: "", full: name(d, { day: "numeric", month: "short" }), value: regs.filter((r) => localDay(r.createdAt) <= localDay(d)).length }));
  const week: Point[] = lastDays(7).map((d) => ({ label: name(d, { weekday: "narrow" }), full: name(d, { weekday: "long" }), value: count(localDay(d)) }));
  const thisWeek = week.reduce((n, d) => n + d.value, 0);
  const lastWeek = lastDays(14).slice(0, 7).reduce((n, d) => n + count(localDay(d)), 0);
  const tickets = content.tickets.map((t) => ({ name: t.name, n: regs.filter((r) => r.ticketId === t.id).length })).sort((a, b) => b.n - a.n).slice(0, 3);
  const active = org.submissions.filter((p) => p.status !== "withdrawn");
  const by = (...st: Submission["status"][]) => active.filter((p) => st.includes(p.status)).length;
  const states = [
    { label: "Accepted", value: by("accepted"), color: "var(--s1)" }, { label: "In review", value: by("under_review"), color: "var(--s2)" },
    { label: "New", value: by("submitted"), color: "var(--s3)" }, { label: "Rejected", value: by("rejected"), color: "var(--s4)" },
  ];
  const confirmed = regs.filter((r) => r.status === "confirmed");
  const here = confirmed.filter((r) => r.checkedInAt).length;
  const fresh = org.messages.filter((m) => m.status === "new").length;
  const income = [...confirmed.reduce((m, r) => (r.price ? m.set(r.quote.currency, (m.get(r.quote.currency) ?? 0) + r.price) : m), new Map<string, number>())];
  return (
    <>
      <Head title="Overview"><LinkButton to="/dashboard/content?add=sessions" className="hidden sm:inline-flex">New session</LinkButton></Head>
      <Checklist />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.98fr)]">
        <section className="accent flex flex-col rounded-card p-7 text-white">
          <h2 className="text-lg font-bold tracking-normal">Registrations</h2>
          <p className="nums text-5xl font-extrabold tracking-tight">{regs.length.toLocaleString("en")}</p>
          <div className="my-5"><Trend data={trend} caption="Total registrations over 30 days" unit="registered" /></div>
          <dl className="mt-auto flex divide-x divide-dashed divide-white/60">{tickets.map((t) => <div key={t.name} className="min-w-0 flex-1 px-4 first:pl-0"><dt className="truncate font-semibold">{t.name}</dt><dd className="nums text-xl font-extrabold">{regs.length ? Math.round((t.n / regs.length) * 100) : 0}%</dd></div>)}</dl>
        </section>
        <section className="card p-7">
          <h2 className="text-lg font-bold tracking-normal">Papers</h2>
          <p className="nums text-5xl font-extrabold tracking-tight">{active.length}</p>
          <div className="mt-4 flex items-center gap-5">
            <dl className="grid flex-1 gap-2.5">{states.map((x) => <div key={x.label}><dt className="flex items-center gap-2 text-sm font-semibold text-muted"><span className="h-3 w-3 rounded-full" style={{ background: x.color }} />{x.label}</dt><dd className="nums text-lg font-extrabold leading-tight">{x.value}</dd></div>)}</dl>
            <Ring data={states} caption="Papers by status" />
          </div>
        </section>
        <div className="grid gap-6 sm:grid-cols-2 xl:row-span-2 xl:grid-cols-1 xl:content-start">
          <Tile icon={Mail} value={fresh} label="New messages" to="/dashboard/messages"><Meter accent label="New messages" value={fresh} max={org.messages.length} /></Tile>
          <section className="card p-7 sm:order-last sm:col-span-2 xl:order-none xl:col-span-1">
            <div className="flex items-start justify-between"><h2 className="text-lg font-bold tracking-normal">New registrations</h2>{(thisWeek > 0 || lastWeek > 0) && <Pill tone={thisWeek >= lastWeek ? "good" : "bad"} icon={thisWeek >= lastWeek ? ArrowUp : ArrowDown}>{Math.abs(thisWeek - lastWeek)}<span className="sr-only">{thisWeek >= lastWeek ? "more" : "fewer"} than the week before</span></Pill>}</div>
            <p className="mb-4 text-sm text-muted">{thisWeek} in the last 7 days, {lastWeek} the week before</p>
            <Bars data={week} caption="New registrations in the last 7 days" unit="new" />
            <div className="mt-6 flex items-center gap-4 border-t border-line pt-5"><span className="grid h-12 w-12 place-items-center rounded-full bg-tile"><ClipboardList size={20} aria-hidden /></span><p className="font-bold">Confirmed income<span className="block text-sm font-medium text-muted">{plural(confirmed.length, "confirmed place")}</span></p><p className="nums ml-auto text-right text-xl font-bold">{income.length ? income.map(([c, n]) => <span key={c} className="block">{fmtMoney(n, c)}</span>) : 0}</p></div>
          </section>
          <Tile icon={ScanLine} value={here} label="Checked in" to="/dashboard/checkin"><Meter label="Checked in" value={here} max={confirmed.length} /></Tile>
        </div>
        <section className="xl:col-span-2">
          <div className="mb-4"><Tabs label="Recent" value={tab} onChange={setTab} items={[{ value: "papers", label: "Papers" }, { value: "people", label: "Registrations" }, { value: "activity", label: "Activity" }]} /></div>
          <ul>
            {tab === "papers" && active.slice(0, 6).map((p) => {
              const avg = average(org.reviews.filter((r) => r.submissionId === p.id));
              return <li key={p.id}><Link to={`/dashboard/papers?open=${p.id}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-4 rounded-3xl px-3 py-3 transition hover:bg-card md:grid-cols-[auto_1.6fr_1fr_60px_130px]"><Avatar name={p.authors[0]?.name ?? "?"} /><span className="min-w-0"><span className="block truncate font-bold">{p.title}</span><span className="text-sm text-muted">Paper #{p.number}, {p.type}</span></span><span className="hidden truncate text-sm font-bold md:block">{p.topic}</span><span className="nums hidden text-sm font-bold md:block">{avg ? `${avg.toFixed(1)} / 5` : ""}</span><Status value={p.status} /></Link></li>;
            })}
            {tab === "people" && regs.slice(0, 6).map((r) => <li key={r.id}><Link to={`/dashboard/registrations?q=${encodeURIComponent(r.code)}`} className="grid grid-cols-[auto_1fr_auto] items-center gap-4 rounded-3xl px-3 py-3 transition hover:bg-card md:grid-cols-[auto_1.6fr_1fr_170px]"><Avatar name={r.badgeName} /><span className="min-w-0"><span className="block truncate font-bold">{r.badgeName}</span><span className="block truncate text-sm text-muted">{r.affiliation}</span></span><span className="hidden text-sm font-bold md:block">{r.ticketName}</span><Status value={r.status} /></Link></li>)}
            {tab === "activity" && org.activity.slice(0, 10).map((a) => <li key={a.id} className="flex items-center gap-4 px-3 py-3"><Avatar name={a.actor} /><p className="flex-1"><b>{a.actor}</b> {a.text}</p><time className="text-sm text-muted">{fmtStamp(a.createdAt)}</time></li>)}
          </ul>
          {((tab === "papers" && !active.length) || (tab === "people" && !regs.length) || (tab === "activity" && !org.activity.length)) && <Empty title="Nothing here yet" />}
        </section>
      </div>
    </>
  );
}
const Tile = ({ icon: Icon, value, label, to, children }: { icon: typeof Mail; value: number; label: string; to: string; children: React.ReactNode }) => (
  <Link to={to} className="card flex items-center gap-5 p-3.5 transition hover:bg-raised">
    <span className="grid h-24 w-24 shrink-0 place-content-center justify-items-center gap-1 rounded-3xl bg-tile"><span className="nums text-3xl font-extrabold">{value}</span><Icon size={20} aria-hidden /></span>
    <span className="flex-1 pr-4"><span className="mb-3 block text-lg font-bold">{label}</span>{children}</span>
  </Link>
);
