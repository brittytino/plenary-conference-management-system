import type { Session } from "@shared/schema";
import { CalendarPlus, Printer, Star } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Questions } from "@/components/Questions";
import { PageHead } from "@/components/SiteLayout";
import { Button, Empty, IconButton, Modal, Paragraphs, Pill, Tabs } from "@/components/ui";
import { useAct, useBoot, useWorkspace } from "@/lib/api";
import { cn, days, fmtDay, saveIcs, todayIn, usePageTitle, zoned } from "@/lib/util";

export function Schedule() {
  const { settings: s, content: c, scheduleHidden } = useBoot();
  usePageTitle("Schedule", s.name);
  const dates = days(c.sessions);
  const [day, setDay] = useState(() => { const t = todayIn(s.timezone); return dates.includes(t) ? t : dates[0] ?? ""; });
  const [track, setTrack] = useState("");
  const [q, setQ] = useState("");
  const shown = c.sessions.filter((x) => (q || x.date === day) && (!track || x.track === track || !x.track) && `${x.title} ${x.description} ${x.room} ${c.speakers.filter((p) => x.speakerIds.includes(p.id)).map((p) => p.name).join(" ")}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <PageHead title="Schedule">All times are local time in {s.city}. Star a session to add it to your agenda.</PageHead>
      <div className="wrap">
        {!c.sessions.length ? <Empty title={scheduleHidden ? "The schedule is not public yet" : "The schedule will appear here soon"} /> : (
          <>
            <div className="no-print mb-8 flex flex-wrap items-center gap-x-6 gap-y-4">
              {!q && <Tabs label="Day" value={day} onChange={setDay} items={dates.map((d) => ({ value: d, label: fmtDay(d, { weekday: "long", day: "numeric", month: "short" }) }))} />}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <input type="search" aria-label="Search sessions" placeholder="Search sessions" value={q} onChange={(e) => setQ(e.target.value)} className="field w-52" />
                <select aria-label="Track" value={track} onChange={(e) => setTrack(e.target.value)} className="field w-auto"><option value="">All tracks</option>{s.tracks.map((t) => <option key={t}>{t}</option>)}</select>
                <IconButton label="Print" icon={Printer} onClick={() => print()} />
                <IconButton label="Download the full calendar" icon={CalendarPlus} onClick={() => saveIcs(c.sessions, s)} />
              </div>
            </div>
            <SessionList list={shown} showDay={Boolean(q)} />
            {!shown.length && <Empty title="No sessions match">Try another word or track.</Empty>}
          </>
        )}
      </div>
    </>
  );
}
export function SessionList({ list, showDay }: { list: Session[]; showDay?: boolean }) {
  const { content: c, me } = useBoot();
  const { data: work } = useWorkspace();
  const { run } = useAct();
  const nav = useNavigate();
  const [open, setOpen] = useState<Session | null>(null);
  const slots = [...new Set(list.map((x) => `${x.date} ${x.start}`))];
  const mark = (x: Session) => (me ? void run("POST", `/bookmarks/${x.id}`, {}) : nav("/login?next=/schedule"));
  return (
    <>
      <ol className="space-y-6">
        {slots.map((slot) => {
          const [date, start] = slot.split(" ") as [string, string];
          return (
            <li key={slot} className="grid gap-3 md:grid-cols-[120px_1fr]">
              <p className="nums pt-4 text-xl font-bold">{start}{showDay && <span className="block text-sm font-semibold text-muted">{fmtDay(date, { weekday: "short", day: "numeric", month: "short" })}</span>}</p>
              <ul className="grid gap-3 lg:auto-cols-fr lg:grid-flow-col">
                {list.filter((x) => `${x.date} ${x.start}` === slot).map((x) => {
                  const people = c.speakers.filter((p) => x.speakerIds.includes(p.id));
                  const starred = work?.bookmarks.includes(x.id) ?? false;
                  if (x.type === "Break") return <li key={x.id} className="rounded-3xl border-2 border-dashed border-line px-6 py-4 font-semibold text-muted">{x.title} until {x.end}{x.room && `, ${x.room}`}</li>;
                  const key = x.type === "Keynote";
                  return (
                    <li key={x.id} className={cn("relative flex flex-col rounded-3xl p-6", key ? "accent text-white" : "bg-card")}>
                      <div className="mb-3 flex items-center gap-2 pr-10"><span className={cn("rounded-full px-3 py-1 text-[13px] font-bold", key ? "bg-white text-[#10131f]" : "bg-tile")}>{x.type}</span>{x.track && <span className={cn("text-sm font-semibold", key ? "text-white" : "text-muted")}>{x.track}</span>}</div>
                      <h3 className="text-xl font-bold leading-snug"><button type="button" className="text-left before:absolute before:inset-0 before:rounded-3xl" onClick={() => setOpen(x)}>{x.title}</button></h3>
                      <p className={cn("mt-1.5", key ? "font-medium" : "text-muted")}>{people.map((p) => p.name).join(", ")}</p>
                      <p className="nums mt-auto pt-3 text-sm font-semibold">{x.start}–{x.end}{x.room && ` · ${x.room}`}</p>
                      <button type="button" aria-pressed={starred} aria-label={`${starred ? "Remove" : "Add"} ${x.title} ${starred ? "from" : "to"} my agenda`} onClick={() => mark(x)} className="no-print absolute right-4 top-4 grid h-11 w-11 place-items-center rounded-full hover:bg-black/10"><Star size={20} className={starred ? "fill-current" : ""} aria-hidden /></button>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ol>
      {open && <Details x={open} onClose={() => setOpen(null)} />}
    </>
  );
}
function Details({ x, onClose }: { x: Session; onClose: () => void }) {
  const { settings: s, content: c, me, papers } = useBoot();
  const { data: work } = useWorkspace();
  const { run, busy } = useAct();
  const mine = work?.feedback.find((f) => f.sessionId === x.id);
  const [rating, setRating] = useState(mine?.rating ?? 0);
  const [comment, setComment] = useState(mine?.comment ?? "");
  const started = zoned(x.date, x.start, s.timezone).getTime() < Date.now();
  return (
    <Modal open onClose={onClose} title={x.title}>
      <p className="nums -mt-3 mb-4 text-muted">{fmtDay(x.date, { weekday: "long", day: "numeric", month: "long" })}, {x.start}–{x.end}{x.room && ` · ${x.room}`}</p>
      <div className="mb-4 flex gap-2"><Pill>{x.type}</Pill>{x.track && <Pill>{x.track}</Pill>}</div>
      <Paragraphs text={x.description || "Details will follow."} />
      <ul className="mt-5 space-y-2">{c.speakers.filter((p) => x.speakerIds.includes(p.id)).map((p) => <li key={p.id} className="rounded-2xl bg-raised p-4"><p className="font-bold">{p.name}</p><p className="text-sm text-muted">{[p.role, p.org].filter(Boolean).join(", ")}</p></li>)}</ul>
      {papers.some((p) => x.paperIds?.includes(p.id)) && <><h3 className="mt-5 text-lg font-bold">Papers</h3><ul className="mt-2 space-y-2">{papers.filter((p) => x.paperIds?.includes(p.id)).map((p) => <li key={p.id} className="rounded-2xl bg-raised p-4"><p className="font-bold">{p.title}</p><p className="text-sm text-muted">{p.authors.map((a) => a.name).join(", ")}</p></li>)}</ul></>}
      <Button kind="soft" small className="mt-5" onClick={() => saveIcs([x], s)}><CalendarPlus size={16} aria-hidden />Add to calendar</Button>
      {me && x.type !== "Break" && x.type !== "Social" && <Questions id={x.id} />}
      {started && me && (
        <form className="mt-6 border-t border-line pt-6" onSubmit={async (e) => { e.preventDefault(); if (await run("POST", `/feedback/${x.id}`, { rating, comment }, "Thanks for your feedback")) onClose(); }}>
          <fieldset><legend className="font-bold">How was this session?</legend><div className="mt-2 flex">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-label={`${n} out of 5`} aria-pressed={rating === n} onClick={() => setRating(n)} className="p-2"><Star aria-hidden className={n <= rating ? "fill-a2 text-a2" : "text-muted"} /></button>)}</div></fieldset>
          <textarea aria-label="Comment for the organizers" placeholder="Comment for the organizers (optional)" rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} className="field my-3" />
          <Button type="submit" small disabled={!rating} busy={busy}>Send feedback</Button>
        </form>
      )}
    </Modal>
  );
}
