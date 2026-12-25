import type { Session, Speaker, Sponsor } from "@shared/schema";
import * as Acc from "@radix-ui/react-accordion";
import { CalendarDays, FileText, MapPin, Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { Hero3D } from "@/components/Hero3D";
import { Tilt } from "@/components/Tilt";
import { LinkButton, Pill, TextLink } from "@/components/ui";
import { useBoot } from "@/lib/api";
import { canSubmit, cn, days, daysUntil, fmtDay, fmtRange, plural, usePageTitle } from "@/lib/util";
import { SpeakerCard, TicketCards } from "./shared";

export function Home() {
  const { settings: s, content: c } = useBoot();
  usePageTitle("", s.name);
  const left = daysUntil(s.startDate, s.timezone), ended = daysUntil(s.endDate, s.timezone) < 0;
  const open = canSubmit(s);
  const next = c.dates.find((d) => daysUntil(d.date, s.timezone) >= 0);
  const keynotes = c.speakers.filter((x) => x.keynote).slice(0, 3);
  const day = days(c.sessions)[0];
  const news = c.announcements.slice(0, 3);
  return (
    <>
      <section className="wrap relative grid items-center lg:min-h-[640px] lg:grid-cols-[1.08fr_1fr]">
        <div className="relative z-10 pt-12 lg:pt-0">
          <h1 className="rise text-[clamp(3rem,8.2vw,6.5rem)] font-extrabold leading-[0.95] tracking-[-0.05em]">{s.name}</h1>
          <p className="rise mt-6 max-w-lg text-xl font-semibold leading-snug [animation-delay:80ms]">{s.tagline}</p>
          <p className="rise mt-3 max-w-lg text-muted [animation-delay:120ms]">{s.edition}</p>
          <ul className="rise mt-7 flex flex-wrap gap-x-6 gap-y-2 font-bold [animation-delay:160ms]">
            <li className="flex items-center gap-2"><CalendarDays size={19} aria-hidden />{fmtRange(s.startDate, s.endDate)}</li>
            <li className="flex items-center gap-2"><MapPin size={19} aria-hidden />{s.city}, {s.country}</li>
          </ul>
          <div className="rise mt-9 flex flex-wrap gap-3 [animation-delay:200ms]">
            {!ended && s.registrationOpen && <LinkButton to="/register">Register</LinkButton>}
            <LinkButton to={open ? "/call-for-papers" : "/schedule"} kind="soft">{open ? "Submit a paper" : "See the schedule"}</LinkButton>
          </div>
        </div>
        <div className="-mx-5 h-[380px] sm:h-[460px] lg:mx-0 lg:h-[640px]"><Hero3D theme={s.theme} /></div>
      </section>

      <section aria-label="At a glance" className="wrap grid gap-5 md:grid-cols-2 lg:grid-cols-[1.25fr_1fr_1fr]">
        <Tilt className="accent rounded-card p-7 text-white md:col-span-2 lg:col-span-1">
          <h2 className="text-lg font-bold tracking-normal">{left > 0 ? "Days to go" : ended ? "Thank you for coming" : "Happening now"}</h2>
          <p className="nums mt-1 text-7xl font-extrabold tracking-tight">{left > 0 ? left : ended ? "See you soon" : `Day ${1 - left}`}</p>
          <dl className="mt-8 grid grid-cols-3 divide-x divide-dashed divide-white/50">
            {[["Speakers", c.speakers.length], ["Sessions", c.sessions.filter((x) => x.type !== "Break" && x.type !== "Social").length], ["Tracks", s.tracks.length]].map(([l, n]) => <div key={l} className="pl-4 first:pl-0"><dt className="font-semibold">{l}</dt><dd className="nums text-2xl font-extrabold">{n}</dd></div>)}
          </dl>
        </Tilt>
        <Tilt className="card flex flex-col p-7">
          <h2 className="text-lg font-bold tracking-normal">{next ? next.label : "Schedule"}</h2>
          <p className="mt-1 text-4xl font-extrabold tracking-tight">{fmtDay(next?.date ?? s.startDate, { day: "numeric", month: "long" })}</p>
          {next?.note && <p className="mt-2 text-muted">{next.note}</p>}
          <p className="mt-auto pt-6"><TextLink to="/call-for-papers">All dates</TextLink></p>
        </Tilt>
        <Tilt className="card flex flex-col p-7">
          <span className="grid h-16 w-16 place-items-center rounded-3xl bg-tile"><FileText aria-hidden /></span>
          <h2 className="mt-5 text-2xl font-bold">{open ? "Call for papers is open" : "Call for papers is closed"}</h2>
          <p className="mt-1 text-muted">{open ? `${plural(daysUntil(s.submissionDeadline, s.timezone), "day")} left to submit` : "Accepted work is in the schedule."}</p>
          <p className="mt-auto pt-6"><TextLink to="/call-for-papers">How to submit</TextLink></p>
        </Tilt>
      </section>

      <section className="wrap mt-24 grid gap-8 lg:grid-cols-[1fr_1.3fr]">
        <h2 className="h-sec">About the conference</h2>
        <div><p className="max-w-[60ch] text-xl leading-relaxed">{s.description}</p><p className="mt-5"><TextLink to="/about">Read more</TextLink></p></div>
      </section>

      {keynotes.length > 0 && (
        <section className="wrap mt-24">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4"><h2 className="h-sec">Keynote speakers</h2><TextLink to="/speakers">All speakers</TextLink></div>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{keynotes.map((k) => <Tilt key={k.id} className="h-full"><SpeakerCard speaker={k} big /></Tilt>)}</div>
        </section>
      )}

      {day && (
        <section className="wrap mt-24">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4"><h2 className="h-sec">{fmtDay(day, { weekday: "long", day: "numeric", month: "long" })}</h2><TextLink to="/schedule">Full schedule</TextLink></div>
          <ul className="space-y-2">{c.sessions.filter((x) => x.date === day && x.type !== "Break").slice(0, 6).map((x) => <Row key={x.id} s={x} speakers={c.speakers} />)}</ul>
        </section>
      )}

      {c.tickets.some((t) => t.active) && (
        <section className="wrap mt-24"><h2 className="h-sec mb-8">Tickets</h2><TicketCards /></section>
      )}

      {news.length > 0 && (
        <section className="wrap mt-24">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4"><h2 className="h-sec">News</h2><TextLink to="/news">All news</TextLink></div>
          <ul className="divide-y divide-line border-y border-line">{news.map((n) => <li key={n.id} className="grid gap-1 py-5 sm:grid-cols-[1fr_1.4fr]"><h3 className="text-lg font-bold">{n.title}</h3><p className="line-clamp-2 text-muted">{n.body}</p></li>)}</ul>
        </section>
      )}

      {c.sponsors.length > 0 && <section className="wrap mt-24"><h2 className="h-sec mb-8">Sponsors and partners</h2><Sponsors list={c.sponsors} /></section>}

      {c.faqs.length > 0 && (
        <section className="wrap mt-24 grid gap-8 lg:grid-cols-[1fr_1.6fr]">
          <div><h2 className="h-sec">Questions</h2><p className="mt-3 text-muted">Something else? <Link to="/contact" className="font-bold text-ink underline underline-offset-4">Write to us</Link>.</p></div>
          <Acc.Root type="single" collapsible className="space-y-2">
            {c.faqs.map((f) => (
              <Acc.Item key={f.id} value={f.id} className="rounded-3xl bg-card px-6">
                <Acc.Header><Acc.Trigger className="group flex w-full items-center justify-between gap-4 py-5 text-left text-lg font-bold">{f.question}<Plus aria-hidden className="shrink-0 transition-transform group-data-[state=open]:rotate-45" /></Acc.Trigger></Acc.Header>
                <Acc.Content className="max-w-[60ch] whitespace-pre-line pb-6 text-muted">{f.answer}</Acc.Content>
              </Acc.Item>
            ))}
          </Acc.Root>
        </section>
      )}
    </>
  );
}
const Row = ({ s, speakers }: { s: Session; speakers: Speaker[] }) => (
  <li className="grid items-center gap-x-6 gap-y-1 rounded-3xl px-5 py-4 transition hover:bg-card sm:grid-cols-[120px_1fr_auto]">
    <span className="nums font-bold text-muted">{s.start}–{s.end}</span>
    <span><span className="text-lg font-bold">{s.title}</span><span className="block text-muted">{[speakers.filter((x) => s.speakerIds.includes(x.id)).map((x) => x.name).join(", "), s.room].filter(Boolean).join(" · ")}</span></span>
    <span className="justify-self-start"><Pill>{s.type}</Pill></span>
  </li>
);
export function Sponsors({ list }: { list: Sponsor[] }) {
  const size = { Platinum: "text-4xl sm:text-5xl", Gold: "text-2xl sm:text-3xl", Silver: "text-xl", Partner: "text-lg" };
  return (
    <dl className="card divide-y divide-line px-7">
      {(["Platinum", "Gold", "Silver", "Partner"] as const).map((tier) => {
        const l = list.filter((x) => x.tier === tier);
        return l.length > 0 && (
          <div key={tier} className="grid items-center gap-4 py-7 sm:grid-cols-[140px_1fr]">
            <dt className="font-semibold text-muted">{tier === "Partner" ? "Partners" : tier}</dt>
            <dd className="flex flex-wrap items-center gap-x-12 gap-y-4">{l.map((x) => {
              const mark = x.logoUrl ? <img src={x.logoUrl} alt={x.name} loading="lazy" className="h-12 w-auto" /> : <span className={cn("font-extrabold tracking-tight", size[tier])}>{x.name}</span>;
              return x.url ? <a key={x.id} href={x.url} target="_blank" rel="noreferrer">{mark}</a> : <span key={x.id}>{mark}</span>;
            })}</dd>
          </div>
        );
      })}
    </dl>
  );
}
