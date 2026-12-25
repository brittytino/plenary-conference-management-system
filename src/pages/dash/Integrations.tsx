import type { Integrations, IntegrationView } from "@shared/integrations";
import type { PluginInfo } from "@shared/plugins/index";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Spinner } from "@/App";
import { Button, ConfirmButton, Empty, Form, Modal, Pill, type Field, type Values } from "@/components/ui";
import { api, isDemo, useAct, useBoot } from "@/lib/api";
import { conference } from "@/lib/base";
import { fmtStamp } from "@/lib/util";
import { Head } from "./Dashboard";

const GROUPS = [
  { kind: "email", title: "Email", text: "Sends confirmations, decisions and password links. If one provider fails, the next one takes over." },
  { kind: "message", title: "SMS and WhatsApp", text: "Sends short updates to people who give their number and agree to it. If one provider fails, the next one takes over. These services charge for each message." },
  { kind: "payment", title: "Online payments", text: "Attendees choose between all providers that are on. UPI codes and bank transfer need no provider and are in the settings." },
  { kind: "signin", title: "Sign in with other accounts", text: "Adds buttons to the sign-in page, next to email and password. This applies to every conference on the server." },
  { kind: "alert", title: "Alerts and automation", text: "Tells your team or your own systems about registrations, papers and messages." },
  { kind: "captcha", title: "Spam protection", text: "Checks that a person fills in the sign-up, contact and password forms. One provider is enough." },
  { kind: "analytics", title: "Visitor statistics", text: "Counts visits to the public pages. The dashboard and personal links are never tracked." },
] as const;
type Level = "conference" | "server";
interface Open { plugin: PluginInfo; level: Level | null }

export function IntegrationsPage() {
  const { data, error, refetch } = useQuery({ queryKey: ["integrations"], queryFn: () => api<Integrations>("GET", "/integrations") });
  const [open, setOpen] = useState<Open | null>(null);
  if (!data) return <><Head title="Integrations" />{error ? <Empty title={error.message}><Button onClick={() => refetch()}>Try again</Button></Empty> : <Spinner />}</>;
  return (
    <>
      <Head title="Integrations" />
      <p className="-mt-2 mb-6 max-w-[68ch] text-lg text-muted">Connect the services you already use, with your own accounts and keys.</p>
      {isDemo() && <p className="mb-6 max-w-3xl rounded-3xl bg-tile px-6 py-4 font-semibold">The demo does not contact any service and does not keep keys. Please do not enter real ones.</p>}
      {!data.canSave && <p className="mb-6 max-w-3xl rounded-3xl bg-wait/10 px-6 py-4 font-semibold text-wait">Add a SECRET_KEY to the server's .env file and restart it. It encrypts the keys you enter here. Create one with: openssl rand -hex 32</p>}
      {!isDemo() && !data.origin && <p className="mb-6 max-w-3xl rounded-3xl bg-wait/10 px-6 py-4 font-semibold text-wait">Set SITE_URL in the server's .env file. Email, messages, online payments and signing in need it for their links.</p>}
      {GROUPS.map((g) => (
        <section key={g.kind} aria-labelledby={`g-${g.kind}`} className="mb-12">
          <h2 id={`g-${g.kind}`} className="text-2xl font-bold">{g.title}</h2>
          <p className="mb-5 mt-1 max-w-[68ch] text-muted">{g.text}</p>
          <ul className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">{data.plugins.filter((p) => p.kind === g.kind).map((p) => ({ p, rows: data.list.filter((x) => x.plugin === p.id) })).sort((a, b) => Number(b.rows.length > 0) - Number(a.rows.length > 0)).map(({ p, rows }) => <Card key={p.id} plugin={p} rows={rows} data={data} onOpen={(level) => setOpen({ plugin: p, level })} />)}</ul>
        </section>
      ))}
      <Modal open={Boolean(open)} onClose={() => setOpen(null)} title={open?.plugin.name ?? ""}>{open && <Setup key={`${open.plugin.id}${open.level}`} {...open} data={data} onDone={() => setOpen(null)} />}</Modal>
    </>
  );
}

const scope: Record<IntegrationView["level"], string> = { conference: "This conference", server: "Every conference", env: "Every conference, set in the server's .env file" };
function Card({ plugin: p, rows, data, onOpen }: { plugin: PluginInfo; rows: IntegrationView[]; data: Integrations; onOpen: (level: Level | null) => void }) {
  const { me } = useBoot();
  const { run } = useAct();
  const locked = p.siteOnly && !me!.admin;
  const queue = (p.kind === "email" || p.kind === "message") && data.list.filter((x) => x.on && data.plugins.find((y) => y.id === x.plugin)?.kind === p.kind);
  return (
    <li className="card flex flex-col p-6">
      <h3 className="text-xl font-bold">{p.name}</h3>
      <p className="mt-1 text-muted">{p.about}</p>
      {rows.map((r) => {
        const peers = queue ? queue.filter((x) => x.level === r.level) : [];
        return (
          <div key={r.level} className="mt-4 rounded-2xl bg-raised p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-bold">{scope[r.level]}</span><Pill tone={r.problem ? "bad" : r.on ? "good" : "plain"}>{r.problem ? "Problem" : r.on ? "On" : "Off"}</Pill></div>
            {r.problem && <p className="mt-2 break-words text-sm font-semibold text-bad">{r.problem.text} <span className="font-medium">({fmtStamp(r.problem.at)})</span></p>}
            {r.level !== "env" && (r.level === "conference" || me!.admin) && !locked && <div className="mt-3 flex flex-wrap gap-2"><Button small onClick={() => onOpen(r.level as Level)}>Edit</Button>{p.kind !== "analytics" && <TestButton id={p.id} level={r.level} />}{r.on && peers.length > 1 && peers[0]!.plugin !== p.id && <Button small kind="soft" onClick={() => void run("POST", `/integrations/${p.id}/first`, { level: r.level }, `${p.name} is now used first`)}>Use first</Button>}</div>}
          </div>
        );
      })}
      <div className="mt-auto pt-5">{locked ? <p className="text-sm font-semibold text-muted">Only a site administrator can set this up.</p> : rows.some((r) => r.level !== "env" && (r.level === "conference" || me!.admin)) ? null : <Button small kind="soft" disabled={!data.canSave} onClick={() => onOpen(null)}>Set up<span className="sr-only"> {p.name}</span></Button>}</div>
    </li>
  );
}
function TestButton({ id, level }: { id: string; level: string }) {
  const { run, busy } = useAct();
  return <Button small kind="soft" busy={busy} onClick={async () => { const r = await run<{ message: string }>("POST", `/integrations/${id}/test`, { level }); if (r) toast.success(r.message); }}>{busy ? "Testing…" : "Test"}</Button>;
}

function Setup({ plugin: p, level, data, onDone }: Open & { data: Integrations; onDone: () => void }) {
  const { me } = useBoot();
  const { run } = useAct();
  const qc = useQueryClient();
  const row = level ? data.list.find((x) => x.plugin === p.id && x.level === level) : undefined;
  const [scopeNow, setScope] = useState<Level>(level ?? (me!.admin ? "server" : "conference"));
  const defaults = Object.fromEntries(p.fields.map((f) => [f.key, f.default ?? (f.type === "checks" ? [] : "")]));
  const fields: Field[] = [
    ...(me!.admin && !row && p.kind !== "signin" ? [{ key: "$level", label: "Use it for", type: "select" as const, options: [{ value: "server", label: "Every conference on this server" }, { value: "conference", label: "This conference only" }], hint: p.kind === "email" ? "Password links for people in several conferences only go through a provider for every conference" : undefined }] : []),
    ...p.fields.map((f): Field => {
      const saved = f.secret && row?.has.includes(f.key);
      return { key: f.key, label: f.label, type: f.secret ? "password" : f.type, options: f.options, half: f.half, required: f.required && !saved, autoComplete: "off", hint: saved ? "Saved. Leave it empty to keep it." : f.hint };
    }),
    { key: "$on", label: "Switched on", type: "check" },
  ];
  const hook = p.webhook && `${data.origin || location.origin}/api${scopeNow === "conference" ? conference : ""}/webhooks/${p.id}`;
  return (
    <>
      {p.help && <p className="-mt-2 mb-5"><a href={p.help} target="_blank" rel="noreferrer" className="font-bold underline underline-offset-4">Where to find these details</a></p>}
      {p.kind === "signin" && <div className="mb-6 rounded-2xl bg-raised p-4"><p className="font-bold">Redirect address</p><p className="mt-1 text-sm text-muted">Add this address at the provider, exactly as it is here.</p><p className="mt-2 select-all break-all text-sm font-semibold">{data.origin || location.origin}/signin/callback</p></div>}
      {p.currencies && <p className="mb-5 text-muted">Shown for tickets in {p.currencies.join(", ")}.</p>}
      <Form fields={fields} initial={{ ...defaults, ...(row?.values ?? {}), $on: row?.on ?? true, $level: scopeNow } as Values} submit="Save" onValues={(v) => { if (v.$level) setScope(v.$level as Level); }}
        onSubmit={async ({ $on, $level, ...values }) => {
          await api("PUT", `/integrations/${p.id}`, { level: level ?? $level ?? "server", on: $on, values });
          await qc.invalidateQueries();
          toast.success(p.kind === "analytics" ? "Saved" : "Saved. Test it to be sure it works.");
          onDone();
        }}
        footer={row && <ConfirmButton title={`Remove ${p.name}?`} body="Its settings and keys are deleted from this server." action="Remove" onConfirm={async () => { if (await run("DELETE", `/integrations/${p.id}/${row.level}`, undefined, `${p.name} removed`)) onDone(); }}>Remove</ConfirmButton>}>
        {hook && (p.webhook?.event ? <div className="rounded-2xl bg-raised p-4"><p className="font-bold">Webhook</p><p className="mt-1 text-sm text-muted">Add this address in your {p.name} account, with the event <b className="text-ink">{p.webhook.event}</b>. It confirms payments even when someone closes the page too early.</p><p className="mt-2 select-all break-all text-sm font-semibold">{hook}</p></div> : <p className="text-sm text-muted">{p.name} reports payments by itself. You do not need to add a webhook.</p>)}
      </Form>
    </>
  );
}
