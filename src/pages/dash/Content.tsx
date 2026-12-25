import { can } from "@shared/roles";
import type { ContentName, Rec } from "@shared/schema";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Button, ConfirmButton, Empty, Form, Modal, Tabs, type Field, type Values } from "@/components/ui";
import { api, useAct, useBoot } from "@/lib/api";
import { fmtDay, fmtMoney } from "@/lib/util";
import { Head } from "./Dashboard";

const order: Field = { key: "order", label: "Position", type: "number", half: true, required: true, hint: "Lower numbers come first" };
const LABELS: Record<ContentName, [string, string]> = {
  sessions: ["Sessions", "session"], speakers: ["Speakers", "speaker"], tickets: ["Tickets", "ticket"], announcements: ["News", "news post"], dates: ["Dates", "date"], committee: ["Committee", "committee member"], sponsors: ["Sponsors", "sponsor"], faqs: ["Questions", "question"], stays: ["Places to stay", "place"], pages: ["Pages", "page"],
};
const ALL = Object.keys(LABELS) as ContentName[];

export function ContentPage({ only }: { only?: ContentName }) {
  const { settings: s, content: c, papers, me } = useBoot();
  const NAMES = only ? [only] : ALL.filter((n) => n !== "tickets" || can(me!.role, "registrations"));
  const [params, setParams] = useSearchParams();
  const add = params.get("add") as ContentName | null;
  const [name, setName] = useState<ContentName>(add && NAMES.includes(add) ? add : NAMES[0]!);
  const [edit, setEdit] = useState<Values | null>(add ? {} : null);
  const { run } = useAct();
  const qc = useQueryClient();
  const rows = c[name] as unknown as (Rec & Record<string, unknown>)[];
  const [, one] = LABELS[name];
  const fields: Record<ContentName, Field[]> = {
    sessions: [
      { key: "title", label: "Title", required: true }, { key: "type", label: "Type", type: "select", half: true, options: ["Talk", "Keynote", "Workshop", "Panel", "Poster", "Social", "Break"] }, { key: "track", label: "Track", type: "select", half: true, options: [{ value: "", label: "No track" }, ...s.tracks] },
      { key: "date", label: "Date", type: "date", required: true, half: true }, { key: "room", label: "Room", half: true }, { key: "start", label: "Start", type: "time", required: true, half: true }, { key: "end", label: "End", type: "time", required: true, half: true },
      { key: "speakerIds", label: "Speakers", type: "checks", options: c.speakers.map((x) => ({ value: x.id, label: x.name })) }, ...(papers.length ? [{ key: "paperIds", label: "Papers", type: "checks" as const, options: papers.map((p) => ({ value: p.id, label: `#${p.number} ${p.title}` })) }] : []), { key: "description", label: "Description", type: "area" },
    ],
    speakers: [{ key: "name", label: "Name", required: true }, { key: "role", label: "Role", half: true }, { key: "org", label: "Organization", half: true }, { key: "talk", label: "Talk title" }, { key: "bio", label: "Bio", type: "area" }, { key: "photoUrl", label: "Photo link", type: "url", hint: "https://… or a file in /public, such as /ines.jpg" }, { key: "link", label: "Website", type: "url", half: true }, order, { key: "keynote", label: "Keynote speaker", type: "check" }],
    tickets: [{ key: "name", label: "Name", required: true, half: true }, { key: "price", label: "Price", type: "number", required: true, half: true, hint: "0 makes it free" }, { key: "currency", label: "Currency", half: true, hint: `Leave empty for ${s.currency}. Use USD for a foreign delegate ticket.` }, { key: "from", label: "On sale from", type: "date", half: true }, { key: "until", label: "Last day on sale", type: "date", half: true, hint: "Useful for early-bird tickets" }, { key: "description", label: "Description" }, { key: "perks", label: "What is included, one per line", type: "lines" }, { key: "quantity", label: "Places", type: "number", required: true, half: true, hint: "0 means no limit" }, order, { key: "paymentUrl", label: "Payment link", type: "url", hint: "Optional link to your own payment page. You confirm these payments in Registrations." }, { key: "active", label: "On sale", type: "check", half: true }, { key: "featured", label: "Highlight on the home page", type: "check", half: true }],
    announcements: [{ key: "title", label: "Title", required: true }, { key: "body", label: "Text", type: "area", required: true }, { key: "pinned", label: "Keep at the top", type: "check" }],
    dates: [{ key: "label", label: "Label", required: true, half: true }, { key: "date", label: "Date", type: "date", required: true, half: true }, { key: "note", label: "Note" }],
    committee: [{ key: "name", label: "Name", required: true }, { key: "group", label: "Group", required: true, half: true, hint: "Such as Programme committee" }, { key: "role", label: "Role", half: true }, { key: "org", label: "Organization", half: true }, order],
    sponsors: [{ key: "name", label: "Name", required: true, half: true }, { key: "tier", label: "Tier", type: "select", half: true, options: ["Platinum", "Gold", "Silver", "Partner"] }, { key: "url", label: "Website", type: "url" }, { key: "logoUrl", label: "Logo link", type: "url", hint: "https://… or a file in /public" }, order],
    stays: [{ key: "name", label: "Name", required: true }, { key: "price", label: "Price", half: true }, { key: "distance", label: "Distance", half: true }, { key: "description", label: "Description", type: "area" }, { key: "url", label: "Booking link", type: "url" }, order],
    pages: [{ key: "title", label: "Title", required: true, half: true }, { key: "slug", label: "Address", required: true, half: true, hint: "Such as refund-policy. The page opens at /p/refund-policy." }, { key: "body", label: "Text", type: "area", required: true, hint: "Leave an empty line between paragraphs" }, order],
    faqs: [{ key: "question", label: "Question", required: true }, { key: "answer", label: "Answer", type: "area", required: true }, order],
  };
  const blank = (): Values => ({ order: rows.length, ...({ sessions: { type: "Talk", track: "", date: s.startDate, start: "09:00", end: "10:00", speakerIds: [], paperIds: [] }, tickets: { active: true, quantity: 0, price: 0 }, sponsors: { tier: "Gold" } } as Partial<Record<ContentName, Values>>)[name] });
  const label = (r: Record<string, unknown>) => String(r.title ?? r.name ?? r.label ?? r.question);
  const detail = (r: Record<string, unknown>): string => {
    switch (name) {
      case "sessions": return `${fmtDay(String(r.date), { weekday: "short", day: "numeric", month: "short" })}, ${r.start}–${r.end}${r.room ? `, ${r.room}` : ""}`;
      case "tickets": return `${fmtMoney(Number(r.price), String(r.currency || s.currency))}${r.active ? "" : ", not on sale"}${typeof r.remaining === "number" ? `, ${r.remaining} of ${r.quantity} left` : ""}`;
      case "dates": return fmtDay(String(r.date));
      case "announcements": return String(r.body);
      case "faqs": return String(r.answer);
      case "sponsors": return String(r.tier);
      case "stays": return [r.price, r.distance].filter(Boolean).join(", ");
      case "pages": return `/p/${r.slug}`;
      default: return [r.group, r.role, r.org].filter(Boolean).join(", ");
    }
  };
  const close = () => { setEdit(null); setParams({}); };
  return (
    <>
      <Head title={only ? "Tickets" : "Website content"}><Button onClick={() => setEdit({})}>Add {one}</Button></Head>
      {!only && <div className="mb-5"><Tabs label="Content" value={name} onChange={(n) => { setName(n); close(); }} items={NAMES.map((n) => ({ value: n, label: `${LABELS[n][0]} ${c[n].length}` }))} /></div>}
      <ul>{rows.map((r) => <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-3xl px-4 py-3 transition hover:bg-card"><div className="min-w-[200px] flex-1"><p className="font-bold">{label(r)}</p><p className="line-clamp-1 text-sm text-muted">{detail(r)}</p></div><Button kind="soft" small aria-label={`Edit ${label(r)}`} onClick={() => setEdit(r)}>Edit</Button><ConfirmButton title={`Delete “${label(r)}”?`} body="It disappears from the website right away. This cannot be undone." action="Delete" onConfirm={() => void run("DELETE", `/content/${name}/${r.id}`, undefined, "Deleted")}>Delete</ConfirmButton></li>)}</ul>
      {!rows.length && <Empty title="Nothing here yet"><Button className="mt-4" onClick={() => setEdit({})}>Add {one}</Button></Empty>}
      {edit && <Modal open wide onClose={close} title={edit.id ? `Edit ${one}` : `Add ${one}`}><Form key={String(edit.id ?? name)} fields={fields[name]} initial={edit.id ? edit : blank()} submit="Save" onSubmit={async (v) => { await api(edit.id ? "PUT" : "POST", `/content/${name}${edit.id ? `/${edit.id}` : ""}`, v); await qc.invalidateQueries(); toast.success("Saved"); close(); }} /></Modal>}
    </>
  );
}
