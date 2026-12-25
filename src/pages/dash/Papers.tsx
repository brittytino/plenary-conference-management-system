import { PAPER_TYPES, type Assignment, type Review, type Submission } from "@shared/schema";
import { can } from "@shared/roles";
import { useQueryClient } from "@tanstack/react-query";
import { Download, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Button, ConfirmButton, Empty, Form, IconButton, LinkButton, Modal, Paragraphs, Pill, Status, Tabs, type Values } from "@/components/ui";
import { api, useAct, useBoot, useWorkspace } from "@/lib/api";
import { canSubmit, cn, fmtDay, openFile, readPdf, saveCsv } from "@/lib/util";
import { Head } from "./Dashboard";

const CRITERIA = ["originality", "quality", "clarity", "relevance"] as const;
const REC = { accept: "Accept", weak_accept: "Weak accept", weak_reject: "Weak reject", reject: "Reject" } as const;
const title = (t: string) => t[0]!.toUpperCase() + t.slice(1);
export const average = (l: Pick<Review, (typeof CRITERIA)[number]>[]) => (l.length ? l.reduce((n, r) => n + CRITERIA.reduce((m, k) => m + r[k], 0) / 4, 0) / l.length : 0);
const FileButton = ({ id, name }: { id: string; name: string }) => <Button kind="soft" small onClick={() => openFile(id).catch((e: Error) => toast.error(e.message))}><Download size={16} aria-hidden /><span className="max-w-[220px] truncate">{name}</span></Button>;

function ReviewCard({ r, who }: { r: Omit<Review, "reviewerId" | "confidential"> & { confidential?: string }; who: string }) {
  return (
    <article className="rounded-3xl bg-raised p-5">
      <div className="mb-3 flex flex-wrap items-center gap-2"><h4 className="mr-auto font-bold">{who}</h4><Pill tone={r.recommendation.includes("accept") ? "good" : "bad"}>{REC[r.recommendation]}</Pill></div>
      <dl className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">{[...CRITERIA, "confidence" as const].map((k) => <div key={k} className="flex gap-1.5"><dt className="text-muted">{title(k)}</dt><dd className="nums font-bold">{r[k]}/5</dd></div>)}</dl>
      <Paragraphs text={r.comments} />
      {r.confidential && <div className="mt-4 border-t border-line pt-3"><p className="text-sm font-bold">Only for organizers</p><Paragraphs text={r.confidential} /></div>}
    </article>
  );
}

/* ---------- authors ---------- */

export function Submissions() {
  const { settings: s } = useBoot();
  const list = useWorkspace().data!.submissions;
  const { run, busy } = useAct();
  const open = canSubmit(s);
  return (
    <>
      <Head title="My submissions">{open && <LinkButton to="/dashboard/submissions/new">New submission</LinkButton>}</Head>
      <p className="-mt-3 mb-6 text-muted">{open ? `You can submit and edit until ${fmtDay(s.submissionDeadline)}.` : "Submissions are closed."}</p>
      <div className="space-y-5">
        {list.map((p) => (
          <article key={p.id} className="card p-7">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-sm font-semibold text-muted">#{p.number}, {p.type}, {p.topic}</p><h2 className="mt-1 text-2xl font-bold">{p.title}</h2><p className="mt-1 text-muted">{p.authors.map((a) => a.name).join(", ")}</p></div><Status value={p.status} /></div>
            {p.decisionNote && <Paragraphs text={p.decisionNote} className="mt-5 rounded-3xl bg-tile p-5" />}
            {p.reviews.length > 0 && <div className="mt-5 space-y-3"><h3 className="text-lg font-bold">Reviews</h3>{p.reviews.map((r, i) => <ReviewCard key={r.id} r={r} who={`Reviewer ${i + 1}`} />)}</div>}
            <div className="mt-6 flex flex-wrap items-center gap-2">
              {p.fileId && <FileButton id={p.fileId} name={p.fileName} />}
              {p.cameraReadyId && <FileButton id={p.cameraReadyId} name={`Final: ${p.cameraReadyName}`} />}
              {p.status === "accepted" && <label className={cn("inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full bg-solid px-4 text-sm font-bold text-onsolid focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-a2", busy && "opacity-50")}><Upload size={16} aria-hidden />{p.cameraReadyId ? "Replace final version" : "Upload final version"}<input type="file" accept="application/pdf" disabled={busy} className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; try { await run("POST", `/submissions/${p.id}/camera-ready`, await readPdf(f), "Final version uploaded"); } catch (x) { toast.error((x as Error).message); } }} /></label>}
              {p.status === "submitted" && open && <LinkButton to={`/dashboard/submissions/${p.id}/edit`} kind="soft" small>Edit</LinkButton>}
              {!["withdrawn", "rejected"].includes(p.status) && <ConfirmButton title={`Withdraw #${p.number}?`} body="The paper leaves review and cannot be restored." action="Withdraw paper" onConfirm={() => void run("POST", `/submissions/${p.id}/withdraw`, {}, "Paper withdrawn")}>Withdraw</ConfirmButton>}
            </div>
          </article>
        ))}
        {!list.length && <Empty title="No submissions yet">{open && <LinkButton to="/dashboard/submissions/new" className="mt-4">Submit a paper</LinkButton>}</Empty>}
      </div>
    </>
  );
}
type Author = Submission["authors"][number];
export function SubmissionForm() {
  const { settings: s, me } = useBoot();
  const { id } = useParams();
  const work = useWorkspace().data!;
  const cur = work.submissions.find((p) => p.id === id);
  const nav = useNavigate(), qc = useQueryClient();
  const [authors, setAuthors] = useState<Author[]>(cur?.authors ?? [{ name: me!.name, email: me!.email, affiliation: me!.affiliation }]);
  const [file, setFile] = useState<File | null>(null);
  if ((id && (!cur || cur.status !== "submitted")) || !canSubmit(s)) return <><Head title="Submission" /><Empty title={canSubmit(s) ? "This submission cannot be edited" : "Submissions are closed"} /></>;
  const edit = (i: number, k: keyof Author, v: string) => setAuthors((l) => l.map((a, j) => (j === i ? { ...a, [k]: v } : a)));
  async function submit(v: Values) {
    const body = { ...v, keywords: String(v.keywords ?? "").split(",").map((x) => x.trim()).filter(Boolean), authors, file: file ? await readPdf(file) : undefined };
    const r = await api<{ number: number }>(cur ? "PATCH" : "POST", cur ? `/submissions/${cur.id}` : "/submissions", body);
    await qc.invalidateQueries();
    toast.success(cur ? "Changes saved" : `Submission received as #${r.number}`);
    nav("/dashboard/submissions");
  }
  return (
    <>
      <Head title={cur ? `Edit #${cur.number}` : "New submission"} />
      <div className="card max-w-3xl p-7 sm:p-9">
        <Form submit={cur ? "Save changes" : "Submit"} onSubmit={submit} initial={cur ? { title: cur.title, abstract: cur.abstract, topic: cur.topic, type: cur.type, keywords: cur.keywords.join(", ") } : { type: PAPER_TYPES[0], topic: s.topics[0] ?? "" }} fields={[
          { key: "title", label: "Title", required: true }, { key: "type", label: "Type", type: "select", options: PAPER_TYPES, half: true }, { key: "topic", label: "Topic", type: "select", options: s.topics, half: true },
          { key: "abstract", label: "Abstract", type: "area", required: true, hint: "50 to 5,000 characters" }, { key: "keywords", label: "Keywords", hint: "Separate with commas" },
        ]}>
          <fieldset><legend className="mb-3 text-lg font-bold">Authors</legend>
            <div className="space-y-3">{authors.map((a, i) => <div key={i} className="grid gap-2 rounded-3xl bg-canvas p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">{(["name", "email", "affiliation"] as const).map((k) => <input key={k} aria-label={`Author ${i + 1} ${k}`} placeholder={title(k)} type={k === "email" ? "email" : "text"} required={k !== "affiliation"} value={a[k]} onChange={(e) => edit(i, k, e.target.value)} className="field" />)}<IconButton label={`Remove author ${i + 1}`} icon={Trash2} disabled={authors.length === 1} onClick={() => setAuthors((l) => l.filter((_, j) => j !== i))} /></div>)}</div>
            <Button kind="soft" small className="mt-3" onClick={() => setAuthors((l) => [...l, { name: "", email: "", affiliation: "" }])}><Plus size={16} aria-hidden />Add author</Button>
          </fieldset>
          <div><label htmlFor="pdf" className="mb-1.5 block text-sm font-bold">PDF <span className="font-medium text-muted">{cur?.fileName ? `(current file: ${cur.fileName})` : "(optional, up to 3 MB)"}</span></label><input id="pdf" type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="field file:mr-4 file:rounded-full file:border-0 file:bg-solid file:px-4 file:py-1.5 file:text-sm file:font-bold file:text-onsolid" />{s.doubleBlind && <p className="mt-1.5 text-sm text-muted">Review is double-blind. Remove names from the PDF.</p>}</div>
        </Form>
      </div>
    </>
  );
}

/* ---------- reviewers ---------- */

export function Reviews() {
  const list = useWorkspace().data!.assignments;
  const [open, setOpen] = useState<Assignment | null>(null);
  const qc = useQueryClient();
  const five = ["1", "2", "3", "4", "5"];
  return (
    <>
      <Head title="My reviews" />
      <ul className="space-y-3">{list.map((p) => <li key={p.id} className="card flex flex-wrap items-center gap-4 p-6"><div className="min-w-[240px] flex-1"><p className="text-sm font-semibold text-muted">#{p.number}, {p.type}, {p.topic}</p><h2 className="text-xl font-bold">{p.title}</h2></div>{p.review ? <Pill tone="good">Review sent</Pill> : p.status === "under_review" && <Pill tone="wait">To review</Pill>}<Button small onClick={() => setOpen(p)}>{p.status !== "under_review" ? "View" : p.review ? "Edit review" : "Review"}</Button></li>)}</ul>
      {!list.length && <Empty title="No papers assigned">You get a notification when an organizer assigns you one.</Empty>}
      {open && (
        <Modal open wide onClose={() => setOpen(null)} title={open.title}>
          <p className="-mt-3 mb-4 text-muted">#{open.number}{open.authors ? `, ${open.authors.map((a) => a.name).join(", ")}` : ". Author names are hidden."}</p>
          <Paragraphs text={open.abstract} />
          {open.fileId && <div className="mt-4"><FileButton id={open.fileId} name={open.fileName} /></div>}
          <hr className="my-7 border-line" />
          {open.status === "under_review" ? <Form submit={open.review ? "Update review" : "Send review"} initial={(open.review ?? { originality: "3", quality: "3", clarity: "3", relevance: "3", confidence: "3", recommendation: "weak_accept", comments: "", confidential: "" }) as unknown as Values} onSubmit={async (v) => { await api("POST", `/reviews/${open.id}`, v); await qc.invalidateQueries(); toast.success("Review sent"); setOpen(null); }} fields={[
            ...CRITERIA.map((k) => ({ key: k, label: `${title(k)}, 1 to 5`, type: "select" as const, options: five, half: true })),
            { key: "recommendation", label: "Recommendation", type: "select", options: Object.entries(REC).map(([value, label]) => ({ value, label })), half: true }, { key: "confidence", label: "Your confidence, 1 to 5", type: "select", options: five, half: true },
            { key: "comments", label: "Comments for the authors", type: "area", required: true }, { key: "confidential", label: "Comments for the organizers", type: "area", hint: "Authors never see this." },
          ]} /> : open.review && <ReviewCard r={open.review} who="Your review" />}
        </Modal>
      )}
    </>
  );
}

/* ---------- organizers ---------- */

const FILTERS = [["all", "All"], ["submitted", "New"], ["under_review", "In review"], ["accepted", "Accepted"], ["rejected", "Rejected"], ["withdrawn", "Withdrawn"]] as const;
export function ManagePapers() {
  const org = useWorkspace().data!.organizer!;
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [q, setQ] = useState("");
  const open = org.submissions.find((p) => p.id === params.get("open"));
  const avg = (p: Submission) => average(org.reviews.filter((r) => r.submissionId === p.id));
  const list = org.submissions.filter((p) => (filter === "all" || p.status === filter) && `#${p.number} ${p.title} ${p.topic} ${p.authors.map((a) => a.name).join(" ")}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <Head title="Papers"><Button kind="soft" disabled={!list.length} onClick={() => saveCsv("papers.csv", list.map((p) => ({ number: p.number, title: p.title, type: p.type, topic: p.topic, status: p.status, authors: p.authors.map((a) => `${a.name} <${a.email}>`).join("; "), average_score: avg(p).toFixed(2), abstract: p.abstract })))}><Download size={18} aria-hidden />CSV</Button></Head>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4"><Tabs label="Status" value={filter} onChange={setFilter} items={FILTERS.map(([value, l]) => ({ value, label: `${l} ${value === "all" ? org.submissions.length : org.submissions.filter((p) => p.status === value).length}` }))} /><input type="search" aria-label="Search papers" placeholder="Search papers" value={q} onChange={(e) => setQ(e.target.value)} className="field max-w-xs" /></div>
      <ul>{list.map((p) => { const n = org.reviews.filter((r) => r.submissionId === p.id).length, a = avg(p); return (
        <li key={p.id}><button type="button" onClick={() => setParams({ open: p.id })} className="grid w-full grid-cols-[1fr_auto] items-center gap-4 rounded-3xl px-4 py-3.5 text-left transition hover:bg-card md:grid-cols-[52px_2fr_1.2fr_110px_70px_125px]"><span className="nums hidden font-bold text-muted md:block">#{p.number}</span><span className="min-w-0"><span className="block truncate font-bold">{p.title}</span><span className="block truncate text-sm text-muted">{p.authors.map((x) => x.name).join(", ")}</span></span><span className="hidden truncate text-sm font-bold md:block">{p.topic}</span><span className="nums hidden text-sm md:block">{n} of {p.reviewerIds.length} reviews</span><span className="nums hidden text-sm font-bold md:block">{a ? `${a.toFixed(1)} / 5` : ""}</span><Status value={p.status} /></button></li>
      ); })}</ul>
      {!list.length && <Empty title="No papers match" />}
      {open && <Paper key={open.id} p={open} onClose={() => setParams({})} />}
    </>
  );
}
function Paper({ p, onClose }: { p: Submission; onClose: () => void }) {
  const { me } = useBoot();
  const org = useWorkspace().data!.organizer!;
  const { run, busy } = useAct();
  const [picked, setPicked] = useState(p.reviewerIds);
  const [note, setNote] = useState(p.decisionNote);
  const own = p.ownerId === me!.id || p.authors.some((a) => a.email === me!.email);
  const reviews = org.reviews.filter((r) => r.submissionId === p.id);
  const load = (id: string) => org.submissions.filter((x) => x.status === "under_review" && x.reviewerIds.includes(id)).length;
  const pool = org.users.filter((u) => can(u.role, "review") && u.id !== p.ownerId && !p.authors.some((a) => a.email === u.email)).sort((a, b) => Number(b.expertise.includes(p.topic)) - Number(a.expertise.includes(p.topic)) || load(a.id) - load(b.id));
  const decide = async (decision: string, done: string) => { if (await run("POST", `/submissions/${p.id}/decision`, { decision, note }, done)) onClose(); };
  return (
    <Modal open wide onClose={onClose} title={p.title}>
      <div className="-mt-3 mb-4 flex flex-wrap items-center gap-3 text-muted"><span>#{p.number}, {p.type}, {p.topic}</span><Status value={p.status} /></div>
      <p className="mb-3 font-semibold">{p.authors.map((a) => [a.name, a.affiliation].filter(Boolean).join(", ")).join("; ")}</p>
      <Paragraphs text={p.abstract} />
      <div className="mt-4 flex flex-wrap gap-2">{p.fileId && <FileButton id={p.fileId} name={p.fileName} />}{p.cameraReadyId && <FileButton id={p.cameraReadyId} name={`Final: ${p.cameraReadyName}`} />}</div>
      {own ? <p className="mt-6 rounded-3xl bg-wait/10 p-5 font-semibold text-wait">You are an author of this paper, so another organizer or chair must handle its review.</p> : (
        <>
          {(p.status === "submitted" || p.status === "under_review") && (
            <section className="mt-8"><h3 className="text-xl font-bold">Reviewers</h3>
              {pool.length ? <><ul className="my-3 max-h-60 space-y-1 overflow-y-auto">{pool.map((u) => { const done = reviews.some((r) => r.reviewerId === u.id); return <li key={u.id}><label className="flex cursor-pointer items-center gap-3 rounded-2xl px-3 py-2.5 hover:bg-raised"><input type="checkbox" className="h-5 w-5 accent-[rgb(var(--a2))]" disabled={done} checked={picked.includes(u.id)} onChange={(e) => setPicked((l) => (e.target.checked ? [...l, u.id] : l.filter((x) => x !== u.id)))} /><span className="flex-1"><b>{u.name}</b><span className="block text-sm text-muted">{load(u.id)} in review{done && ", review sent"}</span></span>{u.expertise.includes(p.topic) && <Pill tone="good">Knows this topic</Pill>}</label></li>; })}</ul>
                <Button small busy={busy} disabled={[...picked].sort().join() === [...p.reviewerIds].sort().join()} onClick={() => void run("POST", `/submissions/${p.id}/assign`, { reviewerIds: picked }, "Reviewers saved")}>Save reviewers</Button></> : <p className="mt-2 text-muted">No reviewers yet. An administrator can add them in People.</p>}
            </section>
          )}
          {reviews.length > 0 && <section className="mt-8 space-y-3"><h3 className="text-xl font-bold">Reviews, average {average(reviews).toFixed(1)} / 5</h3>{reviews.map((r) => <ReviewCard key={r.id} r={r} who={org.users.find((u) => u.id === r.reviewerId)?.name ?? "Former reviewer"} />)}</section>}
          {p.status !== "withdrawn" && (
            <section className="mt-8 border-t border-line pt-6"><h3 className="mb-3 text-xl font-bold">Decision</h3>
              {p.decidedAt ? <Button kind="soft" busy={busy} onClick={() => void decide("under_review", "Paper reopened")}>Reopen this paper</Button> : <><textarea aria-label="Message to the authors" placeholder="Message to the authors (optional)" rows={3} className="field mb-3" value={note} onChange={(e) => setNote(e.target.value)} /><p className="mb-4 text-sm text-muted">The authors see your message and the reviews as soon as you decide.</p><div className="flex flex-wrap gap-2"><Button busy={busy} onClick={() => void decide("accepted", `#${p.number} accepted`)}>Accept</Button><Button kind="danger" busy={busy} onClick={() => void decide("rejected", `#${p.number} rejected`)}>Reject</Button></div></>}
            </section>
          )}
        </>
      )}
    </Modal>
  );
}
