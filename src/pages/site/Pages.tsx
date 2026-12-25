import { BadgeCheck, Download, Pin, SearchX } from "lucide-react";
import { useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PageHead } from "@/components/SiteLayout";
import { Avatar, Empty, Form, LinkButton, Paragraphs, Pill } from "@/components/ui";
import { api, useBoot } from "@/lib/api";
import { canSubmit, daysUntil, fmtDay, fmtStamp, usePageTitle } from "@/lib/util";
import { Sponsors } from "./Home";
import { Cta, SpeakerCard } from "./shared";

export function About() {
  const { settings: s, content: c } = useBoot();
  usePageTitle("About", s.name);
  return (
    <>
      <PageHead title={`About ${s.name}`}>{s.edition}</PageHead>
      <div className="wrap grid gap-12 lg:grid-cols-[1.5fr_1fr]">
        <Paragraphs text={s.about || s.description} className="text-lg" />
        <aside className="card h-fit p-7"><h2 className="text-xl font-bold">Topics</h2><ul className="mt-4 divide-y divide-line">{s.topics.map((t) => <li key={t} className="py-2.5 font-semibold">{t}</li>)}</ul></aside>
      </div>
      {c.sponsors.length > 0 && <section className="wrap mt-20"><h2 className="h-sec mb-8">Sponsors and partners</h2><Sponsors list={c.sponsors} /></section>}
    </>
  );
}
export function Speakers() {
  const { settings: s, content: c } = useBoot();
  usePageTitle("Speakers", s.name);
  return (
    <>
      <PageHead title="Speakers">Select a speaker to read more and see when they are on.</PageHead>
      <div className="wrap">{c.speakers.length ? <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{c.speakers.map((x) => <SpeakerCard key={x.id} speaker={x} />)}</div> : <Empty title="Speakers will be announced soon" />}</div>
    </>
  );
}
export function CallForPapers() {
  const { settings: s, content: c } = useBoot();
  usePageTitle("Call for papers", s.name);
  const open = canSubmit(s);
  return (
    <>
      <PageHead title="Call for papers">{open ? `Submissions are open until ${fmtDay(s.submissionDeadline)}, end of day in ${s.city}.` : "Submissions are closed."}</PageHead>
      <div className="wrap -mt-2 mb-12 flex flex-wrap gap-3">
        {open && <LinkButton to="/dashboard/submissions/new">Submit a paper</LinkButton>}
        {s.templateDocxUrl && <LinkButton to={s.templateDocxUrl} kind="soft"><Download size={18} aria-hidden />Word template</LinkButton>}
        {s.templateLatexUrl && <LinkButton to={s.templateLatexUrl} kind="soft"><Download size={18} aria-hidden />LaTeX template</LinkButton>}
      </div>
      <div className="wrap grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <section className="card p-7 sm:p-9">
          <h2 className="text-2xl font-bold">What to send</h2>
          <ul className="mt-5 space-y-4 text-lg">{s.submissionGuidelines.split("\n").filter(Boolean).map((g) => <li key={g} className="flex gap-4"><span aria-hidden className="accent mt-2.5 h-2.5 w-2.5 shrink-0 rounded-full" />{g}</li>)}</ul>
        </section>
        <section className="card p-7 sm:p-9">
          <h2 className="text-2xl font-bold">Dates</h2>
          <ol className="mt-4 divide-y divide-line">{c.dates.map((d) => <li key={d.id} className={`py-4 ${daysUntil(d.date, s.timezone) < 0 ? "opacity-60" : ""}`}><p className="nums text-muted">{fmtDay(d.date)}</p><p className="text-lg font-bold">{d.label}</p>{d.note && <p className="text-muted">{d.note}</p>}</li>)}</ol>
        </section>
        <section className="card p-7 sm:p-9 lg:col-span-2"><h2 className="text-2xl font-bold">Topics</h2><ul className="mt-5 flex flex-wrap gap-2">{s.topics.map((t) => <li key={t} className="rounded-full bg-raised px-5 py-2.5 font-semibold">{t}</li>)}</ul></section>
      </div>
    </>
  );
}
export function Committee() {
  const { settings: s, content: c } = useBoot();
  usePageTitle("Committee", s.name);
  return (
    <>
      <PageHead title="Committee" />
      <div className="wrap space-y-12">
        {[...new Set(c.committee.map((m) => m.group))].map((g) => (
          <section key={g}><h2 className="mb-4 text-2xl font-bold">{g}</h2><ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{c.committee.filter((m) => m.group === g).map((m) => <li key={m.id} className="flex items-center gap-4 rounded-3xl bg-card p-4"><Avatar name={m.name} className="h-14 w-14 rounded-2xl text-lg" /><div><p className="font-bold">{m.name}</p><p className="text-sm text-muted">{[m.role, m.org].filter(Boolean).join(", ")}</p></div></li>)}</ul></section>
        ))}
        {!c.committee.length && <Empty title="The committee will be announced soon" />}
      </div>
    </>
  );
}
export function Venue() {
  const { settings: s } = useBoot();
  usePageTitle("Venue", s.name);
  return (
    <>
      <PageHead title={s.venueName || "Venue"}>{s.venueAddress}</PageHead>
      {s.mapUrl && <div className="wrap -mt-2 mb-12"><LinkButton to={s.mapUrl}>Open the map</LinkButton></div>}
      <div className="wrap grid gap-5 lg:grid-cols-3">{[["The venue", s.venueInfo], ["Getting here", s.travelInfo], ["Visas and invitation letters", s.visaInfo]].filter(([, t]) => t).map(([h, t]) => <section key={h} className="card p-7"><h2 className="mb-3 text-2xl font-bold">{h}</h2><Paragraphs text={t!} /></section>)}</div>
      <Cta title="Need an invitation letter?" to="/contact" label="Contact us" />
    </>
  );
}
export function News() {
  const { settings: s, content: c } = useBoot();
  usePageTitle("News", s.name);
  return (
    <>
      <PageHead title="News" />
      <div className="wrap space-y-5">{c.announcements.map((n) => <article key={n.id} className="card p-7 sm:p-9"><div className="flex flex-wrap items-center gap-3"><h2 className="text-2xl font-bold">{n.title}</h2>{n.pinned && <Pill icon={Pin}>Pinned</Pill>}</div><p className="mb-4 mt-1 text-muted">{fmtStamp(n.createdAt)}</p><Paragraphs text={n.body} /></article>)}{!c.announcements.length && <Empty title="No news yet" />}</div>
    </>
  );
}
export function Contact() {
  const { settings: s, me } = useBoot();
  const [sent, setSent] = useState(false);
  usePageTitle("Contact", s.name);
  return (
    <>
      <PageHead title="Contact">Write to the organizers here or at <a className="font-bold text-ink underline underline-offset-4" href={`mailto:${s.contactEmail}`}>{s.contactEmail}</a>.</PageHead>
      <div className="wrap"><div className="card max-w-2xl p-7 sm:p-9">
        {sent ? <div role="status"><h2 className="text-2xl font-bold">Message sent</h2><p className="mt-2 text-muted">The organizers will reply by email.</p></div> : (
          <Form initial={{ name: me?.name ?? "", email: me?.email ?? "" }} submit="Send message" onSubmit={async (v) => { await api("POST", "/contact", v); setSent(true); }} fields={[
            { key: "name", label: "Name", required: true, half: true, autoComplete: "name" }, { key: "email", label: "Email", type: "email", required: true, half: true, autoComplete: "email" },
            { key: "subject", label: "Subject", required: true }, { key: "body", label: "Message", type: "area", required: true },
          ]} />
        )}
      </div></div>
    </>
  );
}
export function Verify() {
  const { settings: s } = useBoot();
  const { code } = useParams();
  const nav = useNavigate();
  usePageTitle("Verify a certificate", s.name);
  const q = useQuery({ queryKey: ["verify", code], enabled: Boolean(code), queryFn: () => api<{ valid: boolean; name?: string; affiliation?: string; attended?: boolean }>("GET", `/verify/${encodeURIComponent(code!)}`) });
  const ok = q.data?.valid && q.data.attended;
  return (
    <>
      <PageHead title="Verify a certificate">Enter the code printed on a certificate of attendance.</PageHead>
      <div className="wrap grid gap-5 lg:grid-cols-2">
        <div className="card p-7"><Form fields={[{ key: "code", label: "Certificate code", required: true, placeholder: "ABCD-EFGH-JKLM" }]} initial={{ code: code ?? "" }} submit="Check" onSubmit={async (v) => nav(`/verify/${encodeURIComponent(String(v.code).trim().replace(/[^\w-]/g, ""))}`)} /></div>
        {q.data && <div className="card p-7" role="status">{ok ? <><Pill tone="good" icon={BadgeCheck}>Genuine</Pill><p className="mt-4 text-3xl font-bold">{q.data.name}</p><p className="mt-1 text-muted">{q.data.affiliation && `${q.data.affiliation}. `}Attended {s.name}.</p></> : <><Pill tone="bad" icon={SearchX}>Not found</Pill><p className="mt-4 text-lg font-bold">{q.data.valid ? "This person is registered but has not attended yet." : "No certificate has this code."}</p></>}</div>}
        {q.error && <p role="alert" className="card p-7 font-semibold text-bad">{q.error.message}</p>}
      </div>
    </>
  );
}
export function NotFound() {
  const { settings: s } = useBoot();
  usePageTitle("Page not found", s.name);
  return <><PageHead title="Page not found">The page may have moved.</PageHead><div className="wrap"><LinkButton to="/">Go to the home page</LinkButton></div></>;
}
