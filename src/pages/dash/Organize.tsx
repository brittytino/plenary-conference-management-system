import { root } from "@/lib/root";
import { ROLE_INFO } from "@shared/roles";
import { ROLES, THEMES, type Registration, type Role } from "@shared/schema";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, CameraOff, Check, Download, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Avatar, Button, ConfirmButton, Empty, Form, LinkButton, Modal, Pill, Status, Tabs, type Field, type Values } from "@/components/ui";
import { Meter } from "@/components/charts";
import { api, useAct, useBoot, useWorkspace } from "@/lib/api";
import { fmtMoney, fmtStamp, plural, save, saveCsv } from "@/lib/util";
import { Head } from "./Dashboard";

export function Registrations() {
  const all = useWorkspace().data!.organizer!.registrations;
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [tab, setTab] = useState<"all" | Registration["status"]>("all");
  const [open, setOpen] = useState<string | null>(null);
  const { run, busy } = useAct();
  const wanted = params.get("q");
  useEffect(() => { if (wanted) setQ(wanted); }, [wanted]);
  const list = all.filter((r) => (tab === "all" || r.status === tab) && `${r.badgeName} ${r.email} ${r.code} ${r.affiliation} ${r.ticketName} ${r.reference} ${r.invoice?.number ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const set = (r: Registration, status: Registration["status"]) => run("PATCH", `/registrations/${r.id}`, { status }, `${r.badgeName}: ${status}`);
  const cur = all.find((r) => r.id === open);
  return (
    <>
      <Head title="Registrations"><LinkButton to="/dashboard/tickets" kind="soft">Tickets</LinkButton><Button kind="soft" disabled={!list.length} onClick={() => saveCsv("registrations.csv", list.map((r) => ({ code: r.code, name: r.badgeName, email: r.email, affiliation: r.affiliation, country: r.country, ticket: r.ticketName, currency: r.quote.currency, price: r.price, reference: r.reference, invoice: r.invoice?.number ?? "", discount_code: r.coupon, status: r.status, dietary: r.dietary, access: r.accessibility, checked_in: r.checkedInAt ?? "", registered: r.createdAt })))}><Download size={18} aria-hidden />CSV</Button></Head>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4"><Tabs label="Status" value={tab} onChange={setTab} items={([["all", "All"], ["pending", "Awaiting payment"], ["confirmed", "Confirmed"], ["cancelled", "Cancelled"]] as const).map(([value, l]) => ({ value, label: `${l} ${value === "all" ? all.length : all.filter((r) => r.status === value).length}` }))} /><input type="search" aria-label="Search registrations" placeholder="Name, email or code" value={q} onChange={(e) => setQ(e.target.value)} className="field max-w-xs" /></div>
      <ul>{list.map((r) => <li key={r.id} className="grid grid-cols-[auto_1fr_auto] items-center gap-4 rounded-3xl px-3 py-2.5 transition hover:bg-card md:grid-cols-[auto_1.6fr_1fr_170px_150px]"><Avatar name={r.badgeName} /><button type="button" onClick={() => setOpen(r.id)} className="min-w-0 text-left"><span className="block truncate font-bold">{r.badgeName}</span><span className="block truncate text-sm text-muted">{r.email}</span></button><span className="hidden text-sm font-bold md:block">{r.ticketName}<span className="nums block font-medium text-muted">{fmtMoney(r.price, r.quote.currency)}{r.status === "pending" && r.reference && `, ${r.reference}`}</span></span><Status value={r.status} /><span className="col-span-2 col-start-2 empty:hidden md:col-span-1 md:col-start-auto md:text-right">{r.status === "pending" && <Button small busy={busy} onClick={() => void set(r, "confirmed")}>Mark as paid</Button>}{r.checkedInAt && <Pill tone="good" icon={Check}>Checked in</Pill>}</span></li>)}</ul>
      {!list.length && <Empty title={all.length ? "No registrations match" : "No registrations yet"} />}
      {cur && (
        <Modal open onClose={() => setOpen(null)} title={cur.badgeName}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">{([["Email", cur.email], ["Code", cur.code], ["Ticket", `${cur.ticketName}, ${fmtMoney(cur.price, cur.quote.currency)}`], ["Discount code", cur.coupon], ["Payment reference", cur.reference], ["Paid by", cur.paidVia], ["Invoice", cur.invoice?.number], ["Billing", [cur.billingName, cur.billingAddress, cur.billingTaxId].filter(Boolean).join(", ")], ["Affiliation", cur.affiliation], ["Country", cur.country], ["Dietary needs", cur.dietary], ["Access needs", cur.accessibility], ["Registered", fmtStamp(cur.createdAt)], ["Checked in", cur.checkedInAt && fmtStamp(cur.checkedInAt)]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>
          <div className="mt-6 flex flex-wrap items-center gap-2"><Status value={cur.status} />{cur.status !== "confirmed" && <Button small busy={busy} onClick={() => void set(cur, "confirmed")}>Confirm</Button>}{cur.status === "confirmed" && cur.price > 0 && !cur.checkedInAt && <Button small kind="soft" busy={busy} onClick={() => void set(cur, "pending")}>Mark as unpaid</Button>}{cur.invoice && <LinkButton small kind="soft" to={`/dashboard/invoice/${cur.id}`}>Invoice</LinkButton>}{cur.status === "cancelled" && cur.invoice && <Button small kind="soft" busy={busy} onClick={() => void run("PATCH", `/registrations/${cur.id}`, { status: "cancelled", refunded: !cur.refunded }, cur.refunded ? "Refund removed" : "Refund recorded")}>{cur.refunded ? "Refunded, undo" : "Record refund"}</Button>}{cur.status !== "cancelled" && <ConfirmButton title={`Cancel ${cur.badgeName}'s registration?`} body="They are notified and the place becomes free. Refunds happen outside this site." action="Cancel registration" onConfirm={() => void set(cur, "cancelled")}>Cancel</ConfirmButton>}</div>
        </Modal>
      )}
    </>
  );
}

type Found = Registration & { already: boolean };
export function CheckIn() {
  const regs = useWorkspace().data!.organizer!.registrations.filter((r) => r.status === "confirmed");
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ ok: boolean; title: string; text: string; code?: string } | null>(null);
  const [camera, setCamera] = useState(false);
  const qc = useQueryClient();
  const here = regs.filter((r) => r.checkedInAt).length;
  const matches = q.trim().length > 1 ? regs.filter((r) => `${r.badgeName} ${r.email} ${r.code}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : [];
  async function check(code: string) {
    try {
      const r = await api<Found>("POST", "/checkin", { code });
      setResult({ ok: !r.already, title: r.badgeName, text: r.already ? `Already checked in at ${fmtStamp(r.checkedInAt!)}` : `${r.ticketName}${r.accessibility ? `. Access needs: ${r.accessibility}` : ""}`, code: r.already ? undefined : r.code });
      setQ("");
      void qc.invalidateQueries();
    } catch (e) { setResult({ ok: false, title: "Not checked in", text: (e as Error).message }); }
  }
  const { run } = useAct();
  return (
    <>
      <Head title="Check-in" />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <section className="card p-7">
          {camera ? <Scanner onCode={check} onFail={(m) => { setCamera(false); toast.error(m); }} /> : <div className="grid aspect-video place-items-center rounded-3xl bg-raised"><img src={`${root}/shapes/cross.webp`} alt="" className="w-32" /></div>}
          <Button className="mt-4 w-full" kind={camera ? "soft" : "solid"} onClick={() => setCamera(!camera)}>{camera ? <CameraOff size={18} aria-hidden /> : <Camera size={18} aria-hidden />}{camera ? "Stop camera" : "Scan tickets"}</Button>
          <form className="mt-6" onSubmit={(e: FormEvent) => { e.preventDefault(); if (q.trim()) void check(matches.length === 1 ? matches[0]!.code : q); }}><label htmlFor="find" className="mb-1.5 block text-sm font-bold">Name, email or code</label><input id="find" className="field" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} /></form>
          <ul className="mt-2">{matches.map((r) => <li key={r.id} className="flex items-center gap-3 py-2"><Avatar name={r.badgeName} /><span className="min-w-0 flex-1"><b className="block truncate">{r.badgeName}</b><span className="text-sm text-muted">{r.ticketName}</span></span>{r.checkedInAt ? <Pill tone="good" icon={Check}>Checked in</Pill> : <Button small onClick={() => void check(r.code)}>Check in</Button>}</li>)}</ul>
        </section>
        <div className="space-y-6">
          <div aria-live="assertive">{result && <section className={`rounded-card p-7 ${result.ok ? "bg-good/15" : "bg-wait/15"}`}><p className="flex items-center gap-3 text-3xl font-bold">{result.ok ? <Check aria-label="Checked in" className="text-good" strokeWidth={3} /> : <TriangleAlert aria-label="Attention" className="text-wait" />}{result.title}</p><p className="mt-2 text-lg">{result.text}</p>{result.code && <Button small kind="soft" className="mt-4" onClick={async () => { if (await run("POST", "/checkin", { code: result.code, undo: true }, "Check-in undone")) setResult(null); }}>Undo</Button>}</section>}</div>
          <section className="card p-7"><h2 className="text-lg font-bold tracking-normal">Checked in</h2><p className="nums mb-4 text-5xl font-extrabold">{here} <span className="text-2xl font-bold text-muted">of {regs.length}</span></p><Meter accent label="Checked in" value={here} max={regs.length} /></section>
        </div>
      </div>
    </>
  );
}
function Scanner({ onCode, onFail }: { onCode: (code: string) => Promise<void>; onFail: (m: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const cb = useRef({ onCode, onFail });
  cb.current = { onCode, onFail };
  useEffect(() => {
    let stream: MediaStream | undefined, stopped = false, timer = 0;
    let last = { code: "", at: 0 };
    (async () => {
      try {
        if (!navigator.mediaDevices) throw new Error("The camera needs a secure (https) address");
        const { default: jsQR } = await import("jsqr");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        const canvas = document.createElement("canvas"), g = canvas.getContext("2d", { willReadFrequently: true })!;
        const tick = async () => {
          if (stopped) return;
          if (v.videoWidth) {
            const k = Math.min(1, 720 / v.videoWidth);
            canvas.width = v.videoWidth * k; canvas.height = v.videoHeight * k;
            g.drawImage(v, 0, 0, canvas.width, canvas.height);
            const code = jsQR(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data;
            // Ignore the same ticket while it is still in front of the camera.
            if (code && (code !== last.code || Date.now() - last.at > 5000)) await cb.current.onCode(code.slice(0, 40));
            if (code) last = { code, at: Date.now() };
          }
          timer = window.setTimeout(tick, 180);
        };
        void tick();
      } catch (e) {
        if (!stopped) cb.current.onFail((e as Error).name === "NotAllowedError" ? "Allow camera access to scan tickets" : (e as Error).message || "The camera could not start");
      }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return <video ref={video} muted playsInline aria-label="Camera preview" className="aspect-video w-full rounded-3xl bg-black object-cover" />;
}

export function People() {
  const { me } = useBoot();
  const users = useWorkspace().data!.organizer!.users;
  const [params] = useSearchParams();
  const wanted = params.get("q");
  const [q, setQ] = useState(wanted ?? "");
  const [role, setRole] = useState<"all" | Role>("all");
  const [link, setLink] = useState("");
  const [invite, setInvite] = useState(false);
  const qc = useQueryClient();
  const roleOptions = ROLES.map((x) => ({ value: x, label: ROLE_INFO[x].label }));
  const { run } = useAct();
  useEffect(() => { if (wanted) setQ(wanted); }, [wanted]);
  const list = users.filter((u) => (role === "all" || u.role === role) && `${u.name} ${u.email} ${u.affiliation}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <Head title="People"><Button onClick={() => setInvite(true)}>Invite someone</Button></Head>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4"><Tabs label="Role" value={role} onChange={setRole} items={([["all", "Everyone"], ...ROLES.map((x) => [x, ROLE_INFO[x].label])] as ["all" | Role, string][]).filter(([v]) => v === "all" || v === role || users.some((u) => u.role === v)).map(([value, l]) => ({ value, label: `${l} ${value === "all" ? users.length : users.filter((u) => u.role === value).length}` }))} /><input type="search" aria-label="Search people" placeholder="Name or email" value={q} onChange={(e) => setQ(e.target.value)} className="field max-w-xs" /></div>
      <ul>{list.map((u) => <li key={u.id} className="flex flex-wrap items-center gap-3 rounded-3xl px-3 py-2.5 transition hover:bg-card"><Avatar name={u.name} /><div className="min-w-[200px] flex-1"><p className="font-bold">{u.name}{u.id === me!.id && " (you)"}{u.admin && <span className="ml-2 text-sm font-semibold text-muted">Site administrator</span>}</p><p className="text-sm text-muted">{[u.email, u.affiliation].filter(Boolean).join(" · ")}</p></div>{u.id !== me!.id && !u.admin && <><select aria-label={`Role of ${u.name}`} value={u.role} onChange={(e) => void run("PATCH", `/users/${u.id}`, { role: e.target.value }, "Role updated")} className="field w-auto py-1.5 text-sm font-bold">{roleOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select><Button kind="soft" small onClick={async () => { const r = await run<{ path: string }>("POST", `/users/${u.id}/reset-link`, {}); if (r) setLink(location.origin + root + r.path); }}>Reset link</Button><ConfirmButton title={`Remove ${u.name}?`} body="Their agenda and other data in this conference are deleted. If they use no other conference here, their account is deleted too. This cannot be undone." action="Remove" onConfirm={() => void run("DELETE", `/users/${u.id}`, undefined, "Person removed")}>Remove</ConfirmButton></>}</li>)}</ul>
      {!list.length && <Empty title="Nobody matches" />}
      <section className="card mt-8 p-7"><h2 className="mb-4 text-xl font-bold">What each role can do</h2><dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">{ROLES.map((x) => <div key={x}><dt className="font-bold">{ROLE_INFO[x].label}</dt><dd className="text-muted">{ROLE_INFO[x].text}</dd></div>)}</dl></section>
      <Modal open={invite} onClose={() => setInvite(false)} title="Invite someone"><Form submit="Create invitation" initial={{ role: "reviewer" }} onSubmit={async (v) => { const x = await api<{ path: string | null }>("POST", "/users", v); await qc.invalidateQueries(); setInvite(false); if (x.path) setLink(location.origin + root + x.path); else toast.success("Added. They can sign in with their existing account."); }} fields={[{ key: "name", label: "Name", required: true }, { key: "email", label: "Email", type: "email", required: true }, { key: "affiliation", label: "Affiliation", half: true }, { key: "role", label: "Role", type: "select", options: roleOptions, half: true }]} /></Modal>
      <Modal open={Boolean(link)} onClose={() => setLink("")} title="Link to choose a password"><p className="mb-4 text-muted">Send this link to the person privately. It works once. Reset links last 24 hours and invitations last 7 days.</p><input readOnly aria-label="Reset link" value={link} className="field" onFocus={(e) => e.target.select()} /><Button className="mt-4" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success("Link copied"), () => toast.error("Select the link and copy it"))}>Copy link</Button></Modal>
    </>
  );
}
export function Messages() {
  const { emailEnabled, texting } = useBoot();
  const org = useWorkspace().data!.organizer!;
  const { run } = useAct();
  const [write, setWrite] = useState(false);
  const qc = useQueryClient();
  return (
    <>
      <Head title="Messages"><Button onClick={() => setWrite(true)}>Send an update</Button></Head>
      <ul className="space-y-3">{org.messages.map((m) => <li key={m.id} className={`card p-6 ${m.status === "done" ? "opacity-70" : ""}`}><div className="flex flex-wrap items-center gap-3"><h2 className="mr-auto text-xl font-bold">{m.subject}</h2><Pill tone={m.status === "new" ? "wait" : "good"}>{m.status === "new" ? "New" : "Done"}</Pill></div><p className="text-sm text-muted">{m.name}, {m.email}, {fmtStamp(m.createdAt)}</p><p className="my-4 max-w-[70ch] whitespace-pre-line">{m.body}</p><div className="flex flex-wrap gap-2"><a className="inline-flex min-h-9 items-center rounded-full bg-solid px-4 text-sm font-bold text-onsolid" href={`mailto:${m.email}?subject=${encodeURIComponent(`Re: ${m.subject}`)}`}>Reply by email</a><Button kind="soft" small onClick={() => void run("PATCH", `/messages/${m.id}`, { status: m.status === "new" ? "done" : "new" })}>{m.status === "new" ? "Mark as done" : "Mark as new"}</Button><ConfirmButton title="Delete this message?" body="This cannot be undone." action="Delete" onConfirm={() => void run("DELETE", `/messages/${m.id}`, undefined, "Message deleted")}>Delete</ConfirmButton></div></li>)}</ul>
      {!org.messages.length && <Empty title="No messages">Messages from the contact page arrive here.</Empty>}
      <Modal open={write} onClose={() => setWrite(false)} title="Send an update"><p className="-mt-2 mb-5 text-muted">{emailEnabled ? "People get this by email and in their dashboard." : "People see this in their dashboard. Set up email under Integrations to send it to their inbox too."}</p><Form submit="Send" initial={{ audience: "registered" }} onSubmit={async (v) => { const r = await api<{ count: number; texts: number }>("POST", "/broadcast", v); await qc.invalidateQueries(); toast.success(`Sent to ${plural(r.count, "person", "people")}${r.texts ? `, ${r.texts} of them also by SMS or WhatsApp` : ""}`); setWrite(false); }} fields={[{ key: "audience", label: "Send to", type: "select", options: [{ value: "registered", label: "Everyone registered" }, { value: "authors", label: "Authors" }, { value: "reviewers", label: "Reviewers" }, { value: "everyone", label: "Everyone with an account" }] }, { key: "title", label: "Title", required: true }, { key: "body", label: "Message", type: "area", required: true }, ...(texting ? [{ key: "text", label: "Also send by SMS or WhatsApp", type: "check" as const, hint: "Only to people who agreed to it. Your provider charges for each message, and long texts are shortened." }] : [])]} /></Modal>
    </>
  );
}

const GROUPS: Record<string, Field[]> = {
  "Money and tax": [{ key: "currency", label: "Main currency", required: true, half: true, hint: "Three letters, such as INR. A ticket can use another one." }, { key: "upiId", label: "UPI ID", half: true, hint: "Shows a QR code on INR tickets" }, { key: "paymentInstructions", label: "Payment instructions", type: "area" }, { key: "taxLines", label: "Taxes, one per line", type: "lines", hint: "A name and a percentage, such as CGST 9 and SGST 9, or VAT 20. Leave empty for no tax. Check with your accountant which taxes apply." }, { key: "pricesIncludeTax", label: "Ticket prices already include tax", type: "check" }, { key: "legalName", label: "Legal name on invoices", half: true }, { key: "taxId", label: "Tax ID on invoices", half: true, hint: "Such as your GSTIN" }, { key: "legalAddress", label: "Legal address", type: "area" }, { key: "invoicePrefix", label: "Invoice number prefix", half: true, hint: "MER27- gives MER27-0001" }, { key: "invoiceNote", label: "Note on invoices", half: true, hint: "Such as your SAC code" }],
  Basics: [{ key: "name", label: "Short name", required: true, half: true }, { key: "contactEmail", label: "Contact email", type: "email", required: true, half: true }, { key: "edition", label: "Full name or edition" }, { key: "tagline", label: "Tagline" }, { key: "description", label: "Introduction", type: "area" }, { key: "about", label: "About page", type: "area" }, { key: "theme", label: "Colours", type: "select", options: THEMES.map((t) => ({ value: t, label: t[0]!.toUpperCase() + t.slice(1) })) }, { key: "website", label: "Website", type: "url", half: true }, { key: "linkedin", label: "LinkedIn", type: "url", half: true }],
  "Dates and place": [{ key: "startDate", label: "First day", type: "date", required: true, half: true }, { key: "endDate", label: "Last day", type: "date", required: true, half: true }, { key: "city", label: "City", half: true }, { key: "country", label: "Country", half: true }, { key: "timezone", label: "Time zone", required: true, hint: "Such as Europe/Lisbon. Deadlines use this time zone." }, { key: "venueName", label: "Venue" }, { key: "venueAddress", label: "Address" }, { key: "mapUrl", label: "Map link", type: "url" }, { key: "venueInfo", label: "About the venue", type: "area" }, { key: "travelInfo", label: "Getting there", type: "area" }, { key: "visaInfo", label: "Visas", type: "area" }],
  Papers: [{ key: "submissionsOpen", label: "Accept submissions", type: "check", half: true }, { key: "doubleBlind", label: "Hide author names from reviewers", type: "check", half: true }, { key: "papersPublished", label: "Show accepted papers and final PDFs to everyone", type: "check" }, { key: "submissionDeadline", label: "Deadline", type: "date", required: true }, { key: "topics", label: "Topics, one per line", type: "lines" }, { key: "submissionGuidelines", label: "Guidelines, one per line", type: "area" }, { key: "templateDocxUrl", label: "Word template link", type: "url", half: true }, { key: "templateLatexUrl", label: "LaTeX template link", type: "url", half: true }],
  "Tickets and schedule": [{ key: "registrationOpen", label: "Registration is open", type: "check", half: true }, { key: "schedulePublished", label: "Show the schedule to everyone", type: "check", half: true }, { key: "certificatesEnabled", label: "Certificates after check-in", type: "check", half: true }, { key: "signatoryName", label: "Who signs certificates and letters", half: true }, { key: "signatoryTitle", label: "Their title", half: true }, { key: "tracks", label: "Tracks, one per line", type: "lines" }],
};
const names = ["Basics", "Dates and place", "Papers", "Tickets and schedule", "Money and tax", "Backup"];
export function SettingsPage() {
  const { settings } = useBoot();
  const [params, setParams] = useSearchParams();
  const tab = names.includes(params.get("tab") ?? "") ? params.get("tab")! : "Basics";
  const qc = useQueryClient();
  const { run } = useAct();
  const [file, setFile] = useState<unknown>(null);
  return (
    <>
      <Head title="Settings" />
      <div className="mb-6"><Tabs label="Settings" value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} items={names.map((n) => ({ value: n, label: n }))} /></div>
      <div className="card max-w-3xl p-7 sm:p-9">
        {tab !== "Backup" ? <Form key={tab} fields={GROUPS[tab]!} initial={settings as unknown as Values} submit="Save settings" onSubmit={async (v) => { const own = Object.fromEntries(GROUPS[tab]!.map((f) => [f.key, v[f.key]])); await api("PUT", "/settings", { ...settings, ...own }); await qc.invalidateQueries(); toast.success("Settings saved"); }} /> : (
          <div className="space-y-8">
            <section><h2 className="text-xl font-bold">Export</h2><p className="mb-4 mt-1 text-muted">Settings and website content in one file. It has no personal data from accounts, papers or registrations, so you can reuse it next year.</p><Button onClick={async () => { try { save("conference.json", JSON.stringify(await api("GET", "/export"), null, 2), "application/json"); } catch (e) { toast.error((e as Error).message); } }}><Download size={18} aria-hidden />Export</Button></section>
            <section><h2 className="text-xl font-bold">Import</h2><p className="mb-4 mt-1 text-muted">Replaces all settings and website content with an exported file.</p><input type="file" accept="application/json,.json" aria-label="File to import" className="field" onChange={async (e) => { const f = e.target.files?.[0]; setFile(null); if (!f) return; try { setFile(JSON.parse(await f.text())); } catch { toast.error("This is not a conference export"); } }} />{file !== null && <div className="mt-4"><ConfirmButton small={false} title="Replace all content?" body="Your current settings, speakers, sessions, tickets and pages are overwritten. Export them first if you may need them." action="Replace content" onConfirm={() => void run("POST", "/import", file, "Content imported")}>Import this file</ConfirmButton></div>}</section>
          </div>
        )}
      </div>
    </>
  );
}
