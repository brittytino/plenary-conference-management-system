import { root } from "@/lib/root";
import type { SiteAdmin } from "@shared/schema";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Spinner } from "@/App";
import { Avatar, Button, ConfirmButton, Empty, Form, Modal, Pill, type Values } from "@/components/ui";
import { api, useAct, useBoot } from "@/lib/api";
import { fmtRange, plural } from "@/lib/util";
import { conference } from "@/lib/base";
import { Head } from "./Dashboard";

const slugify = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");

/** For site administrators: every conference on this server. */
export function ServerPage() {
  const { me } = useBoot();
  const qc = useQueryClient();
  const { run } = useAct();
  const { data, error, refetch } = useQuery({ queryKey: ["site"], queryFn: () => api<SiteAdmin>("GET", "/site") });
  const [open, setOpen] = useState<"new" | "admin" | "" | SiteAdmin["conferences"][number]>("");
  const [remove, setRemove] = useState<SiteAdmin["conferences"][number] | null>(null);
  if (!data) return <><Head title="Conferences" />{error ? <Empty title={error.message}><Button onClick={() => refetch()}>Try again</Button></Empty> : <Spinner />}</>;
  const done = async (text: string) => { await qc.invalidateQueries(); toast.success(text); setOpen(""); setRemove(null); };
  const listed = { key: "listed", label: "Show on the public list of conferences", type: "check" as const, hint: "Without this, people need the link" };
  return (
    <>
      <Head title="Conferences"><Button onClick={() => setOpen("new")}>New conference</Button></Head>
      <ul className="grid gap-5 xl:grid-cols-2">{data.conferences.map((c) => (
        <li key={c.id} className="card flex flex-col p-7">
          <div className="flex items-start justify-between gap-3"><h2 className="text-2xl font-bold">{c.name}</h2><Pill tone={c.listed ? "good" : "wait"}>{c.listed ? "Public" : "Unlisted"}</Pill></div>
          <p className="mt-1 text-muted">{fmtRange(c.startDate, c.endDate)}{c.city && `, ${c.city}`}</p>
          <p className="nums mt-4 font-semibold">{plural(c.people, "person", "people")}, {plural(c.registrations, "registration")}, {plural(c.papers, "paper")}</p>
          <p className="mt-1 break-all text-sm text-muted">{location.host}{root}{c.path}</p>
          <div className="mt-6 flex flex-wrap gap-2"><a href={`${root}${c.path === "/" ? "" : c.path}/dashboard`} className="inline-flex min-h-9 items-center rounded-full bg-solid px-4 text-sm font-bold text-onsolid">Open dashboard</a><Button small kind="soft" onClick={() => setOpen(c)}>Address and visibility</Button>{c.id !== "main" && <Button small kind="danger" onClick={() => setRemove(c)}>Delete</Button>}</div>
        </li>
      ))}</ul>
      <div className="mt-6 grid gap-5 xl:grid-cols-2">
        <section className="card p-7"><h2 className="mb-5 text-xl font-bold">Home page of this server</h2><Form key={`${data.site.name}${data.site.home}`} submit="Save" initial={data.site as unknown as Values} onSubmit={async (v) => { await api("PUT", "/site", v); await done("Saved"); }} fields={[{ key: "home", label: "Show", type: "select", options: [{ value: "conference", label: "The first conference" }, { value: "directory", label: "A list of all public conferences" }] }, { key: "name", label: "Name of the list", required: true, hint: "Such as your institution" }]} /></section>
        <section className="card p-7"><div className="flex items-center justify-between gap-3"><h2 className="text-xl font-bold">Site administrators</h2><Button small onClick={() => setOpen("admin")}>Add</Button></div><p className="mb-3 mt-1 text-muted">They can manage every conference on this server.</p>
          <ul>{data.admins.map((a) => <li key={a.id} className="flex flex-wrap items-center gap-3 py-2"><Avatar name={a.name} /><div className="min-w-0 flex-1"><p className="font-bold">{a.name}{a.id === me!.id && " (you)"}</p><p className="truncate text-sm text-muted">{a.email}</p></div>{a.id !== me!.id && <ConfirmButton title={`Remove ${a.name}?`} body="They keep the roles they have in each conference." action="Remove" onConfirm={() => void run("DELETE", `/site/admins/${a.id}`, undefined, "Access removed")}>Remove</ConfirmButton>}</li>)}</ul>
        </section>
      </div>
      <p className="mt-6 text-sm text-muted">Plenary {__APP_VERSION__}</p>
      <Modal open={open === "new"} onClose={() => setOpen("")} title="New conference"><NewConference data={data} /></Modal>
      <Modal open={open === "admin"} onClose={() => setOpen("")} title="Add a site administrator"><Form submit="Add" fields={[{ key: "email", label: "Email of an existing account", type: "email", required: true }]} onSubmit={async (v) => { await api("POST", "/site/admins", v); await done("Administrator added"); }} /></Modal>
      <Modal open={typeof open === "object"} onClose={() => setOpen("")} title="Address and visibility">{typeof open === "object" && <Form submit="Save" initial={{ slug: open.slug, listed: open.listed }} fields={[...(open.id === "main" ? [] : [{ key: "slug", label: "Address", required: true, hint: `${location.host}${root}/e/… Old links stop working when you change this.` }]), listed]} onSubmit={async (v) => { await api("PATCH", `/site/conferences/${open.id}`, open.id === "main" ? { listed: v.listed } : v); await done("Saved"); }} />}</Modal>
      <Modal open={Boolean(remove)} onClose={() => setRemove(null)} title={`Delete ${remove?.name}?`}><p className="mb-5 text-muted">Its website, registrations, papers and reviews are deleted for good. Accounts stay.</p><Form submit="Delete conference" fields={[{ key: "slug", label: `Type ${remove?.slug} to confirm`, required: true, autoComplete: "off" }]} onSubmit={async (v) => { await api("POST", `/site/conferences/${remove!.id}/delete`, v); if (remove!.path === conference) location.assign(`${root}/dashboard/server`); else await done("Conference deleted"); }} /></Modal>
    </>
  );
}
function NewConference({ data }: { data: SiteAdmin }) {
  const [name, setName] = useState("");
  return (
    <Form submit="Create" initial={{ copyFrom: "", listed: false }} onValues={(v) => setName(String(v.name ?? ""))}
      onSubmit={async (v) => { const x = await api<{ path: string }>("POST", "/site/conferences", { ...v, slug: v.slug || slugify(name) }); location.assign(`${root}${x.path}/dashboard`); }}
      fields={[{ key: "name", label: "Name", required: true }, { key: "slug", label: "Address", hint: `${location.host}${root}/e/${slugify(name) || "your-conference"} unless you choose another` },
        { key: "copyFrom", label: "Start from", type: "select", options: [{ value: "", label: "An empty conference" }, ...data.conferences.map((c) => ({ value: c.id, label: `A copy of ${c.name}` }))], hint: "A copy takes over settings, tickets, committee, sponsors, places to stay and pages" },
        { key: "listed", label: "Show on the public list of conferences", type: "check", hint: "You can do this later" }]} />
  );
}
