import type { Registration } from "@shared/schema";
import { useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Avatar, Button, ConfirmButton, Empty, Form, Modal } from "@/components/ui";
import { api, useAct, useBoot, useWorkspace } from "@/lib/api";
import { fmtDay, fmtMoney, fmtStamp, plural, saveCsv } from "@/lib/util";
import { Head } from "./Dashboard";

const sum = (l: Registration[], f: (r: Registration) => number) => Math.round(l.reduce((n, r) => n + f(r), 0) * 1000) / 1000;
/** Finance figures. Currencies are never added together. */
export function Reports() {
  const all = useWorkspace().data!.organizer!.registrations;
  const live = all.filter((r) => r.status !== "cancelled");
  const invoiced = all.filter((r) => r.invoice);
  const currencies = [...new Set(all.filter((r) => r.price).map((r) => r.quote.currency))].sort();
  const tally = (key: (r: Registration) => string) => [...live.reduce((m, r) => m.set(key(r), (m.get(key(r)) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  return (
    <>
      <Head title="Money and reports"><Button kind="soft" disabled={!invoiced.length} onClick={() => saveCsv("invoices.csv", [...invoiced].sort((a, b) => a.invoice!.number.localeCompare(b.invoice!.number)).map((r) => ({ invoice: r.invoice!.number, date: r.invoice!.date, billed_to: r.billingName || r.badgeName, tax_id: r.billingTaxId, country: r.country, ticket: r.ticketName, currency: r.quote.currency, net: r.quote.net, taxes: r.quote.taxes.map((t) => `${t.label} ${t.amount}`).join("; "), total: r.quote.total, paid_by: r.paidVia, status: r.refunded ? "refunded" : r.status })))}><Download size={18} aria-hidden />Invoices CSV</Button></Head>
      <div className="grid gap-6 xl:grid-cols-2">
        {currencies.map((c, i) => {
          const here = all.filter((r) => r.quote.currency === c && r.price);
          const paid = here.filter((r) => r.status === "confirmed"), due = here.filter((r) => r.status === "pending"), back = here.filter((r) => r.refunded), owed = here.filter((r) => r.status === "cancelled" && r.invoice && !r.refunded);
          const taxes = [...new Set(paid.flatMap((r) => r.quote.taxes.map((t) => t.label)))];
          const m = (n: number) => fmtMoney(n, c, false);
          return (
            <section key={c} className={i ? "card p-7" : "accent rounded-card p-7 text-white"}>
              <h2 className="text-lg font-bold tracking-normal">Received in {c}</h2><p className="nums text-5xl font-extrabold tracking-tight">{m(sum(paid, (r) => r.price))}</p>
              <dl className="nums mt-6 space-y-1.5 font-semibold">{[["Before tax", sum(paid, (r) => r.quote.net)], ...taxes.map((t) => [t, sum(paid, (r) => r.quote.taxes.find((x) => x.label === t)?.amount ?? 0)]), [`Awaiting payment (${due.length})`, sum(due, (r) => r.price)], [`Cancelled, refund due (${owed.length})`, sum(owed, (r) => r.price)], [`Refunded (${back.length})`, sum(back, (r) => r.price)]].map(([l, n]) => <div key={l} className="flex justify-between gap-4"><dt>{l}</dt><dd>{m(Number(n))}</dd></div>)}</dl>
            </section>
          );
        })}
        <Table title="By ticket" rows={tally((r) => r.ticketName)} total={live.length} />
        <Table title="By country" rows={tally((r) => r.country || "Not given")} total={live.length} />
        <Coupons />
      </div>
    </>
  );
}
const Table = ({ title, rows, total }: { title: string; rows: [string, number][]; total: number }) => (
  <section className="card p-7"><h2 className="mb-4 text-xl font-bold">{title}</h2><table className="w-full"><tbody>{rows.map(([k, n]) => <tr key={k}><th scope="row" className="w-2/5 py-1.5 pr-3 text-left font-semibold">{k}</th><td className="py-1.5"><span aria-hidden className="block h-3 rounded-full bg-solid" style={{ width: `${(n / Math.max(1, rows[0]![1])) * 100}%` }} /></td><td className="nums w-20 py-1.5 text-right font-bold">{n} <span className="font-medium text-muted">{Math.round((n / total) * 100)}%</span></td></tr>)}</tbody></table>{!rows.length && <p className="text-muted">No registrations yet.</p>}</section>
);
function Coupons() {
  const { content: c } = useBoot();
  const list = useWorkspace().data!.organizer!.coupons;
  const [add, setAdd] = useState(false);
  const { run } = useAct();
  const qc = useQueryClient();
  return (
    <section className="card p-7 xl:col-span-2">
      <div className="mb-3 flex items-center justify-between gap-4"><h2 className="text-xl font-bold">Discount codes</h2><Button small onClick={() => setAdd(true)}>Add code</Button></div>
      <ul className="divide-y divide-line">{list.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-4 py-3"><div className="min-w-[200px] flex-1"><p className="font-bold">{x.code}, {x.percent}% off</p><p className="text-sm text-muted">{[x.ticketIds.length ? c.tickets.filter((t) => x.ticketIds.includes(t.id)).map((t) => t.name).join(", ") : "All tickets", x.until && `until ${fmtDay(x.until)}`, x.note].filter(Boolean).join(" · ")}</p></div><p className="nums text-sm font-bold">{x.limit ? `${x.used} of ${x.limit} used` : `${plural(x.used ?? 0, "use")}`}</p><ConfirmButton title={`Delete ${x.code}?`} body="Nobody can use it any more. Existing registrations keep their price." action="Delete" onConfirm={() => void run("DELETE", `/coupons/${x.id}`, undefined, "Code deleted")}>Delete</ConfirmButton></li>)}</ul>
      {!list.length && <p className="text-muted">No codes yet.</p>}
      <Modal open={add} onClose={() => setAdd(false)} title="Add discount code"><Form submit="Save" initial={{ percent: 10, limit: 0, ticketIds: [] }} onSubmit={async (v) => { await api("POST", "/coupons", v); await qc.invalidateQueries(); toast.success("Code added"); setAdd(false); }} fields={[{ key: "code", label: "Code", required: true, half: true }, { key: "percent", label: "Percent off", type: "number", required: true, half: true }, { key: "limit", label: "How many times", type: "number", required: true, half: true, hint: "0 means no limit" }, { key: "until", label: "Last day", type: "date", half: true }, { key: "ticketIds", label: "Only for these tickets", type: "checks", options: c.tickets.map((t) => ({ value: t.id, label: t.name })), hint: "Choose none to allow all" }, { key: "note", label: "Note for the team" }]} /></Modal>
    </section>
  );
}
export function ActivityPage() {
  const list = useWorkspace().data!.organizer!.activity;
  const [q, setQ] = useState("");
  const hits = list.filter((a) => `${a.actor} ${a.text}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <Head title="Activity log"><Button kind="soft" onClick={() => saveCsv("activity.csv", hits.map((a) => ({ time: a.createdAt, who: a.actor, what: a.text })))}><Download size={18} aria-hidden />CSV</Button></Head>
      <input type="search" aria-label="Search the log" placeholder="Search the last 200 entries" value={q} onChange={(e) => setQ(e.target.value)} className="field mb-5 max-w-xs" />
      <ul>{hits.map((a) => <li key={a.id} className="flex items-center gap-4 rounded-3xl px-3 py-2.5 hover:bg-card"><Avatar name={a.actor} /><p className="flex-1"><b>{a.actor}</b> {a.text}</p><time className="text-sm text-muted">{fmtStamp(a.createdAt)}</time></li>)}</ul>
      {!hits.length && <Empty title="Nothing matches" />}
    </>
  );
}
