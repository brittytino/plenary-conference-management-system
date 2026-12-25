import type { Speaker } from "@shared/schema";
import { Check } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { LinkButton, Modal, Paragraphs, Pill, type Field } from "@/components/ui";
import { useBoot } from "@/lib/api";
import { saleState } from "@shared/pricing";
import { cn, daysUntil, fmtDay, fmtMoney, todayIn } from "@/lib/util";

const art = ["#ffc24b,#f0524a", "#ef5da8,#7a4ae0", "#7fd3e0,#4b57c9", "#ffb38a,#d63480", "#b6d96a,#1f8f7a"];
/** Used until a photo is added: a coil in a gradient, different for each name. */
export function Portrait({ s, className }: { s: Speaker; className?: string }) {
  if (s.photoUrl) return <img src={s.photoUrl} alt={s.name} loading="lazy" className={cn("object-cover", className)} />;
  const n = [...s.name].reduce((a, c) => a + c.charCodeAt(0), 0);
  const [a, b] = art[s.order % art.length]!.split(",");
  const id = `p${s.id}`;
  return (
    <svg viewBox="0 0 200 200" preserveAspectRatio="xMidYMid slice" className={cn("bg-tile", className)} aria-hidden>
      <defs><linearGradient id={id} x2="1" y2="1"><stop stopColor={a} /><stop offset="1" stopColor={b} /></linearGradient></defs>
      <g transform={`rotate(${(n * 47) % 360} 100 100)`} fill="none" stroke={`url(#${id})`} strokeWidth="44" strokeLinecap="round"><path d="M20 150C20 40 170 10 160 90S60 160 90 90 190 90 190 180" /></g>
    </svg>
  );
}
export function SpeakerCard({ speaker: s, big }: { speaker: Speaker; big?: boolean }) {
  const { content } = useBoot();
  const [open, setOpen] = useState(false);
  const talks = content.sessions.filter((x) => x.speakerIds.includes(s.id));
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="card group flex h-full w-full flex-col overflow-hidden text-left">
        <div className={cn("w-full overflow-hidden", big ? "aspect-[4/3]" : "aspect-[3/2]")}><Portrait s={s} className="h-full w-full transition-transform duration-500 group-hover:scale-105" /></div>
        <div className="p-6"><h3 className="text-xl font-bold">{s.name}</h3><p className="text-muted">{[s.role, s.org].filter(Boolean).join(", ")}</p>{s.talk && <p className="mt-3 font-semibold">{s.talk}</p>}</div>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={s.name}>
        <p className="-mt-3 mb-4 text-muted">{[s.role, s.org].filter(Boolean).join(", ")}</p>
        <Paragraphs text={s.bio || "More about this speaker soon."} />
        {talks.length > 0 && <ul className="mt-6 space-y-2">{talks.map((t) => <li key={t.id} className="rounded-2xl bg-raised p-4"><p className="font-bold">{t.title}</p><p className="nums text-sm text-muted">{fmtDay(t.date, { weekday: "short", day: "numeric", month: "short" })}, {t.start} · {t.room}</p></li>)}</ul>}
        {s.link && <a className="mt-5 inline-block font-bold underline underline-offset-4" href={s.link} target="_blank" rel="noreferrer">Website</a>}
      </Modal>
    </>
  );
}
export function TicketCards({ value, onPick }: { value?: string; onPick?: (id: string) => void }) {
  const { settings: s, content } = useBoot();
  const list = content.tickets.filter((t) => t.active && saleState(t, todayIn(s.timezone)) !== "ended");
  const closed = !s.registrationOpen || daysUntil(s.endDate, s.timezone) < 0;
  return (
    <div className={cn("grid gap-5 md:grid-cols-2 ", list.length % 4 === 0 ? "xl:grid-cols-4" : "lg:grid-cols-3")}>
      {list.map((t) => {
        const sale = saleState(t, todayIn(s.timezone)), on = value === t.id;
        const word = { open: "", off: "", soon: `On sale from ${t.from && fmtDay(t.from)}`, ended: "No longer on sale", sold_out: "Sold out" }[sale];
        return (
          <div key={t.id} className={cn("flex flex-col rounded-card p-7", t.featured && !onPick ? "accent text-white" : "bg-card", on && "ring-4 ring-a2")}>
            <div className="flex items-start justify-between gap-3"><h3 className="text-xl font-bold">{t.name}</h3>{typeof t.remaining === "number" && t.remaining > 0 && t.remaining <= 25 && <Pill tone="wait">{t.remaining} left</Pill>}</div>
            <p className="nums mt-2 text-[2.6rem] font-extrabold leading-tight tracking-tight">{fmtMoney(t.price, t.currency || s.currency)}</p>
            {t.price > 0 && s.taxLines.length > 0 && !s.pricesIncludeTax && <p className="text-sm font-semibold">plus tax</p>}
            {sale === "open" && t.until && <p className="font-bold">Until {fmtDay(t.until)}</p>}
            <p className={cn("mt-2", t.featured && !onPick ? "font-medium text-white" : "text-muted")}>{t.description}</p>
            <ul className="mb-7 mt-5 space-y-2 font-semibold">{t.perks.map((p) => <li key={p} className="flex gap-2.5"><Check size={20} strokeWidth={3} aria-hidden className="mt-0.5 shrink-0" />{p}</li>)}</ul>
            <div className="mt-auto">
              {word || closed ? <p className="font-bold">{word || "Registration is closed"}</p>
                : onPick ? <button type="button" aria-pressed={on} onClick={() => onPick(t.id)} className={cn("min-h-12 w-full rounded-full px-6 font-bold", on ? "bg-solid text-onsolid" : "bg-raised hover:bg-line/60")}>{on ? "Selected" : `Choose ${t.name}`}</button>
                : <Link to={`/register?ticket=${t.id}`} className={cn("flex min-h-12 items-center justify-center rounded-full px-6 font-bold", t.featured ? "bg-white text-[#10131f]" : "bg-solid text-onsolid")}>Choose {t.name}</Link>}
            </div>
          </div>
        );
      })}
      {!list.length && <p className="text-muted">Tickets are not on sale yet.</p>}
    </div>
  );
}
export const Cta = ({ title, to, label }: { title: string; to: string; label: string }) => (
  <div className="wrap mt-16"><div className="accent flex flex-wrap items-center justify-between gap-5 rounded-card p-8 text-white sm:p-10"><p className="text-2xl font-bold sm:text-3xl">{title}</p><LinkButton to={to} className="bg-white text-[#10131f]">{label}</LinkButton></div></div>
);

/** Asked only when SMS or WhatsApp is set up. */
export const texts: Field[] = [
  { key: "phone", label: "Mobile number", type: "tel", autoComplete: "tel", placeholder: "+91 98765 43210", hint: "With country code" },
  { key: "textOk", label: "Send me updates by SMS or WhatsApp", type: "check", hint: "Such as payment confirmations and changes to the programme. You can switch this off in your profile." },
];
