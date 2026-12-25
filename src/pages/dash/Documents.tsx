import { root } from "@/lib/root";
import type { Registration } from "@shared/schema";
import { can } from "@shared/roles";
import { QRCodeSVG } from "qrcode.react";
import { Printer } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { base } from "@/lib/base";
import { Logo } from "@/components/SiteLayout";
import { Button, Empty, Inputs, Tabs, type Values } from "@/components/ui";
import { useBoot, useWorkspace } from "@/lib/api";
import { fmtDay, fmtMoney, fmtRange, todayIn } from "@/lib/util";
import { Head } from "./Dashboard";

const PrintButton = () => <Button onClick={() => print()}><Printer size={18} aria-hidden />Print or save as PDF</Button>;
const Sheet = ({ children }: { children: ReactNode }) => (
  <>
    <style>{"@page { size: A4 portrait; margin: 14mm; }"}</style>
    <article className="mx-auto max-w-3xl rounded-card bg-white p-8 text-[#10131f] sm:p-14 print:max-w-none print:rounded-none print:p-0">{children}</article>
  </>
);
function Signature() {
  const { settings: s } = useBoot();
  return s.signatoryName ? <div className="mt-14 w-60 border-t border-[#10131f] pt-2"><p className="font-bold">{s.signatoryName}</p><p className="text-sm">{s.signatoryTitle}</p></div> : null;
}

/** An attendee's own invoice, or any invoice for finance staff. */
export function InvoicePage() {
  const { id } = useParams();
  const { settings: s, me } = useBoot();
  const w = useWorkspace().data!;
  const r: Registration | null | undefined = id && can(me!.role, "registrations") ? w.organizer?.registrations.find((x) => x.id === id) : w.registration;
  if (!r?.invoice) return <><Head title="Invoice" /><Empty title="There is no invoice yet">It appears when the payment is confirmed.</Empty></>;
  const { invoice: i, quote: q } = r;
  const m = (n: number) => fmtMoney(n, q.currency, false);
  return (
    <>
      <Head title="Invoice"><PrintButton /></Head>
      <Sheet>
        <div className="flex flex-wrap items-start justify-between gap-6"><div><h2 className="text-3xl font-extrabold">{q.taxes.length ? "Tax invoice" : "Invoice"}</h2><p className="nums mt-2">{i.number}<br />{fmtDay(i.date)}</p></div><div className="max-w-[280px] text-right"><p className="font-bold">{i.seller.name}</p><p className="whitespace-pre-line text-sm">{i.seller.address}</p><p className="text-sm">{i.seller.taxId}</p></div></div>
        <div className="mt-10"><p className="text-sm font-bold">Billed to</p><p className="text-lg font-bold">{r.billingName || r.badgeName}</p><p className="whitespace-pre-line text-sm">{r.billingAddress || [r.affiliation, r.country].filter(Boolean).join(", ")}</p>{r.billingTaxId && <p className="text-sm">Tax ID {r.billingTaxId}</p>}</div>
        <table className="nums mt-10 w-full"><thead><tr className="border-b-2 border-[#10131f] text-left text-sm"><th className="pb-2">Description</th><th className="pb-2 text-right">Amount</th></tr></thead>
          <tbody className="[&_td]:py-2.5">
            <tr><td>{s.name}, {r.ticketName} registration for {r.badgeName}{r.coupon && `, with discount code ${r.coupon}`}</td><td className="text-right align-top">{m(q.net)}</td></tr>
            {q.taxes.map((t) => <tr key={t.label}><td>{t.label} at {t.rate}%</td><td className="text-right">{m(t.amount)}</td></tr>)}
          </tbody>
          <tfoot><tr className="border-t-2 border-[#10131f] text-xl font-extrabold"><td className="pt-3">Total</td><td className="pt-3 text-right">{m(q.total)}</td></tr></tfoot>
        </table>
        <p className="mt-8 font-bold">{r.refunded ? "Refunded" : r.status === "cancelled" ? "Registration cancelled" : r.status === "pending" ? "Payment due" : "Paid in full"}</p>
        {i.seller.note && <p className="mt-2 whitespace-pre-line text-sm">{i.seller.note}</p>}
      </Sheet>
    </>
  );
}

/** Passport details stay in the page: they are printed but never sent to the server. */
export function LetterPage() {
  const { settings: s, me } = useBoot();
  const w = useWorkspace().data!;
  const r = w.registration;
  const [v, setV] = useState<Values>({ name: r?.badgeName ?? me!.name, passport: "", nationality: r?.country ?? "", embassy: "" });
  if (r?.status !== "confirmed") return <><Head title="Invitation letter" /><Empty title="Confirm your place first">Letters are available once your registration is confirmed.</Empty></>;
  const papers = w.submissions.filter((p) => p.status === "accepted");
  return (
    <>
      <Head title="Invitation letter"><PrintButton /></Head>
      <section className="card no-print mx-auto mb-6 max-w-3xl p-7"><p className="mb-5 text-muted">Enter your details as they appear in your passport. They are only used on this page and are not saved.</p><Inputs values={v} errors={{}} onChange={(k, x) => setV((o) => ({ ...o, [k]: x }))} fields={[{ key: "name", label: "Full name", required: true, half: true }, { key: "nationality", label: "Nationality or country", half: true }, { key: "passport", label: "Passport number", half: true, autoComplete: "off" }, { key: "embassy", label: "Embassy or consulate", half: true }]} /></section>
      <Sheet>
        <div className="flex items-center gap-3"><Logo className="h-10" /><p className="text-xl font-extrabold">{s.name}</p></div>
        <p className="mt-2 text-sm">{s.legalName && `${s.legalName}. `}{s.legalAddress}<br />{s.contactEmail}</p>
        <p className="mt-10">{fmtDay(todayIn(s.timezone))}</p>
        {String(v.embassy) && <p className="mt-4">To: {String(v.embassy)}</p>}
        <p className="mt-6 text-lg font-bold">Letter of invitation for {String(v.name)}</p>
        <div className="mt-4 space-y-4 leading-relaxed">
          <p>We confirm that {String(v.name)}{v.nationality ? ` of ${String(v.nationality)}` : ""}{v.passport ? `, passport number ${String(v.passport)},` : ""}{r.affiliation ? ` from ${r.affiliation}` : ""} is registered to attend {s.name}{s.edition && `, ${s.edition}`}.</p>
          <p>The conference takes place on {fmtRange(s.startDate, s.endDate)} at {s.venueName}, {s.venueAddress}.</p>
          {papers.length > 0 && <p>They will present accepted work: {papers.map((p) => `“${p.title}”`).join(", ")}.</p>}
          <p>This letter confirms registration only. Travel, accommodation, insurance and visa costs are the responsibility of the attendee or their institution.</p>
        </div>
        <Signature />
        <p className="nums mt-10 text-sm">Registration {r.code}</p>
      </Sheet>
    </>
  );
}

const KINDS = { attendance: "Attendance", presentation: "Presentation", review: "Review" } as const;
type Kind = keyof typeof KINDS;
export function Certificates() {
  const { settings: s, me } = useBoot();
  const w = useWorkspace().data!;
  const r = w.registration, here = Boolean(r?.checkedInAt);
  const papers = w.submissions.filter((p) => p.status === "accepted");
  const done = w.assignments.filter((a) => a.review).length;
  const ready = ([["attendance", here], ["presentation", here && papers.length > 0], ["review", done > 0]] as const).filter(([, ok]) => ok).map(([k]) => k);
  const [kind, setKind] = useState<Kind>(ready[0] ?? "attendance");
  if (!s.certificatesEnabled || !ready.length) return <><Head title="Certificates" /><Empty title="You have no certificates yet">They appear after you check in at the venue, or after you send a review.</Empty></>;
  const name = kind === "review" ? me!.name : r!.badgeName;
  const line = { attendance: "attended", presentation: `presented ${papers.map((p) => `“${p.title}”`).join(" and ")} at`, review: `reviewed ${done === 1 ? "a paper" : `${done} papers`} for` }[kind];
  return (
    <>
      <Head title="Certificates"><PrintButton /></Head>
      {ready.length > 1 && <div className="no-print mb-6"><Tabs label="Certificate" value={kind} onChange={setKind} items={ready.map((k) => ({ value: k, label: KINDS[k] }))} /></div>}
      <article className="relative mx-auto flex aspect-[297/210] max-w-5xl flex-col overflow-hidden rounded-card bg-white p-[6%] text-[#10131f] print:rounded-none">
        <img src={`${root}/shapes/loops.webp`} alt="" className="absolute -right-[6%] -top-[8%] w-[34%]" />
        <div className="flex items-center gap-3"><Logo className="h-10" /><p className="font-extrabold">{s.name}</p></div>
        <p className="mt-auto text-lg font-semibold">Certificate of {KINDS[kind].toLowerCase()}</p>
        <p className="text-[clamp(1.4rem,4.6vw,3.4rem)] font-extrabold leading-tight tracking-tight">{name}</p>
        <p className="mt-2 max-w-[74%] text-sm sm:text-lg">{line} {s.name}{s.edition && `, ${s.edition},`} in {s.city}, {s.country}, {fmtRange(s.startDate, s.endDate)}.</p>
        <div className="mt-auto flex items-end justify-between gap-6 text-sm"><div>{s.signatoryName && <><p className="border-t border-[#10131f] pt-1.5 font-bold">{s.signatoryName}</p><p>{s.signatoryTitle}</p></>}</div>{kind !== "review" && <p className="nums text-right">Verify at<br />{location.host}{base}/verify/{r!.code}</p>}</div>
      </article>
    </>
  );
}

export function Badges() {
  const { settings: s } = useBoot();
  const regs = useWorkspace().data!.organizer!.registrations.filter((r) => r.status === "confirmed");
  const [ticket, setTicket] = useState("");
  const [q, setQ] = useState("");
  const list = regs.filter((r) => (!ticket || r.ticketId === ticket) && r.badgeName.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.badgeName.localeCompare(b.badgeName));
  const types = [...new Map(regs.map((r) => [r.ticketId, r.ticketName]))];
  return (
    <>
      <Head title="Badges"><PrintButton /></Head>
      <style>{"@page { size: A4 portrait; margin: 8mm; }"}</style>
      <div className="no-print mb-6 flex flex-wrap items-center gap-3"><input type="search" aria-label="Search names" placeholder="Search names" value={q} onChange={(e) => setQ(e.target.value)} className="field max-w-xs" /><select aria-label="Ticket" value={ticket} onChange={(e) => setTicket(e.target.value)} className="field w-auto"><option value="">All tickets</option>{types.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select><p className="text-muted">{list.length} badges, 8 to a page, 90 by 62 mm each</p></div>
      <ul className="grid justify-center gap-4 [grid-template-columns:repeat(auto-fill,90mm)] print:gap-[4mm] print:[grid-template-columns:repeat(2,90mm)]">
        {list.map((r) => (
          <li key={r.id} className="flex h-[62mm] w-[90mm] break-inside-avoid flex-col overflow-hidden rounded-2xl border border-line bg-white text-[#10131f]">
            <p className="accent px-4 py-2 text-sm font-bold text-white">{s.name}</p>
            <div className="flex min-h-0 flex-1 items-center gap-3 px-4"><div className="min-w-0 flex-1"><p className="line-clamp-2 text-2xl font-extrabold leading-tight">{r.badgeName}</p><p className="mt-1 line-clamp-2 text-sm">{[r.affiliation, r.country].filter(Boolean).join(", ")}</p></div><QRCodeSVG value={r.code} size={78} aria-hidden /></div>
            <p className="px-4 pb-3 text-sm font-bold">{r.ticketName}</p>
          </li>
        ))}
      </ul>
      {!list.length && <Empty title="No confirmed registrations match" />}
    </>
  );
}
