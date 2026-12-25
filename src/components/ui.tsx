import { root } from "@/lib/root";
import type { SubmissionStatus } from "@shared/schema";
import * as RD from "@radix-ui/react-dialog";
import { ArrowUpRight, Check, Clock, X, type LucideIcon } from "lucide-react";
import { useId, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/util";

const kinds = {
  solid: "bg-solid text-onsolid hover:opacity-85",
  accent: "accent text-white hover:brightness-110",
  soft: "bg-raised text-ink hover:bg-line/60",
  danger: "bg-bad/10 text-bad hover:bg-bad/20",
  ghost: "text-ink hover:bg-line/50",
};
type Kind = keyof typeof kinds;
const btn = (kind: Kind, small?: boolean) =>
  cn("inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-bold transition disabled:opacity-50", small ? "min-h-9 px-4 text-sm" : "min-h-12 px-6 text-[15px]", kinds[kind]);

export function Button({ kind = "solid", small, busy, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; small?: boolean; busy?: boolean }) {
  return <button type="button" {...p} disabled={p.disabled || busy} aria-busy={busy} className={cn(btn(kind, small), className)} />;
}
export function LinkButton({ to, kind = "solid", small, className, children }: { to: string; kind?: Kind; small?: boolean; className?: string; children: ReactNode }) {
  const cls = cn(btn(kind, small), className);
  return /^https?:|\.\w+$/.test(to) ? <a href={to.startsWith("/") ? root + to : to} className={cls} {...(to.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : { download: true })}>{children}</a> : <Link to={to} className={cls}>{children}</Link>;
}
export const TextLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="inline-flex items-center gap-1 font-bold underline decoration-line decoration-2 underline-offset-4 hover:decoration-a2">
    {children} <ArrowUpRight size={16} aria-hidden />
  </Link>
);
export const IconButton = ({ label, icon: Icon, className, ...p }: { label: string; icon: LucideIcon } & ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" aria-label={label} title={label} {...p} className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full transition hover:bg-line/60 disabled:opacity-40", className)}>
    <Icon size={20} aria-hidden />
  </button>
);

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  return (
    <RD.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <RD.Portal>
        <RD.Overlay className="fixed inset-0 z-50 bg-[#10131f]/60" />
        <RD.Content aria-describedby={undefined} className={cn("rise fixed inset-x-3 top-[4vh] z-50 mx-auto max-h-[92vh] overflow-y-auto rounded-card bg-card p-6 sm:p-8", wide ? "max-w-3xl" : "max-w-xl")}>
          <div className="mb-5 flex items-start justify-between gap-4">
            <RD.Title className="text-2xl font-bold">{title}</RD.Title>
            <RD.Close asChild><IconButton label="Close" icon={X} className="-mr-2 -mt-2" /></RD.Close>
          </div>
          {children}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}
/** A button that asks once more before doing something that is hard to undo. */
export function ConfirmButton({ children, title, body, action, onConfirm, kind = "danger", small = true }: { children: ReactNode; title: string; body: string; action: string; onConfirm: () => void; kind?: Kind; small?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button kind={kind} small={small} onClick={() => setOpen(true)}>{children}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={title}>
        <p className="text-muted">{body}</p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button kind="soft" onClick={() => setOpen(false)}>Go back</Button>
          <Button kind="danger" onClick={() => { setOpen(false); onConfirm(); }}>{action}</Button>
        </div>
      </Modal>
    </>
  );
}

const tones = { good: "bg-good/10 text-good", bad: "bg-bad/10 text-bad", wait: "bg-wait/10 text-wait", plain: "bg-line/60 text-ink" };
export function Pill({ tone = "plain", children, icon: Icon }: { tone?: keyof typeof tones; children: ReactNode; icon?: LucideIcon }) {
  return <span className={cn("inline-flex items-center gap-1 justify-self-start whitespace-nowrap rounded-full px-3 py-1 text-[13px] font-bold", tones[tone])}>{Icon && <Icon size={13} strokeWidth={3} aria-hidden />}{children}</span>;
}
const statuses = {
  submitted: ["plain", "Submitted", Clock], under_review: ["wait", "In review", Clock], accepted: ["good", "Accepted", Check], rejected: ["bad", "Rejected", X], withdrawn: ["plain", "Withdrawn", X],
  pending: ["wait", "Awaiting payment", Clock], confirmed: ["good", "Confirmed", Check], cancelled: ["plain", "Cancelled", X],
} as const;
export function Status({ value }: { value: SubmissionStatus | "pending" | "confirmed" | "cancelled" }) {
  const [tone, label, icon] = statuses[value];
  return <Pill tone={tone} icon={icon}>{label}</Pill>;
}
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="card px-6 py-14 text-center"><p className="text-lg font-bold">{title}</p>{children && <div className="mx-auto mt-2 max-w-md text-muted">{children}</div>}</div>
);
export const Paragraphs = ({ text, className }: { text: string; className?: string }) => (
  <div className={cn("max-w-[68ch] space-y-4 leading-relaxed", className)}>{text.split(/\n{2,}/).filter(Boolean).map((p, i) => <p key={i} className="whitespace-pre-line">{p}</p>)}</div>
);

const hues = [["#f4775a", "#e0408a"], ["#f7a93b", "#ef6a45"], ["#6f7cf0", "#b45be0"], ["#2f9e8f", "#4b57c9"], ["#e0559b", "#7a46dc"]] as const;
export function Avatar({ name, photo, className }: { name: string; photo?: string; className?: string }) {
  const [a, b] = hues[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % hues.length]!;
  const words = name.split(/\s+/).filter(Boolean);
  const initials = ((words[0]?.[0] ?? "") + (words.length > 1 ? words.at(-1)![0] : "")).toUpperCase();
  if (photo) return <img src={photo} alt="" loading="lazy" className={cn("h-10 w-10 shrink-0 rounded-xl object-cover", className)} />;
  return <span aria-hidden className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl text-sm font-extrabold text-[#10131f]", className)} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>{initials}</span>;
}
export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange: (v: T) => void; items: readonly { value: T; label: ReactNode }[]; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex gap-6 overflow-x-auto">
      {items.map((i) => (
        <button key={i.value} type="button" aria-pressed={value === i.value} onClick={() => onChange(i.value)} className={cn("whitespace-nowrap border-b-[3px] pb-2.5 pt-1 font-bold transition", value === i.value ? "border-ink" : "border-transparent text-muted hover:text-ink")}>{i.label}</button>
      ))}
    </div>
  );
}

/* ---------- forms ---------- */

export type Values = Record<string, unknown>;
export interface Field {
  key: string;
  label: string;
  type?: "text" | "email" | "tel" | "password" | "url" | "number" | "date" | "time" | "area" | "check" | "select" | "lines" | "checks";
  options?: readonly (string | { value: string; label: string })[];
  hint?: string;
  half?: boolean;
  required?: boolean;
  autoComplete?: string;
  placeholder?: string;
}
const opt = (o: string | { value: string; label: string }) => (typeof o === "string" ? { value: o, label: o } : o);

function Input({ f, value, set, error }: { f: Field; value: unknown; set: (v: unknown) => void; error?: string }) {
  const id = useId();
  const note = error ?? f.hint;
  const aria = { id, "aria-invalid": Boolean(error), "aria-describedby": note ? `${id}-n` : undefined, required: f.required };
  const cls = cn("field", error && "border-bad");
  const text = (value ?? "") as string;
  const help = note && <span id={`${id}-n`} className={cn("mt-1.5 block text-sm", error ? "font-semibold text-bad" : "text-muted")}>{note}</span>;
  if (f.type === "check")
    return (
      <div className="flex min-h-11 items-center gap-3">
        <input type="checkbox" {...aria} checked={Boolean(value)} onChange={(e) => set(e.target.checked)} className="h-5 w-5 shrink-0 accent-[rgb(var(--a2))]" />
        <label htmlFor={id} className="font-semibold">{f.label}{help}</label>
      </div>
    );
  if (f.type === "checks") {
    const cur = (value ?? []) as string[];
    return (
      <fieldset>
        <legend className="mb-1.5 text-sm font-bold">{f.label}</legend>
        <div className="flex max-h-52 flex-wrap gap-2 overflow-y-auto">
          {(f.options ?? []).map(opt).map((o) => (
            <label key={o.value} className={cn("flex cursor-pointer items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-semibold", cur.includes(o.value) ? "border-ink bg-raised" : "border-line")}>
              <input type="checkbox" className="accent-[rgb(var(--a2))]" checked={cur.includes(o.value)} onChange={(e) => set(e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value))} />{o.label}
            </label>
          ))}
        </div>
        {help}
      </fieldset>
    );
  }
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-bold">{f.label}{!f.required && f.type !== "select" && f.type !== "lines" && <span className="font-medium text-muted"> (optional)</span>}</label>
      {f.type === "area" ? (
        <textarea {...aria} rows={5} className={cls} value={text} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} />
      ) : f.type === "lines" ? (
        <textarea {...aria} rows={4} className={cls} value={Array.isArray(value) ? value.join("\n") : text} onChange={(e) => set(e.target.value.split("\n"))} />
      ) : f.type === "select" ? (
        <select {...aria} className={cls} value={text} onChange={(e) => set(e.target.value)}>{(f.options ?? []).map(opt).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      ) : (
        <input {...aria} type={f.type === "url" ? "text" : f.type ?? "text"} inputMode={f.type === "url" ? "url" : undefined} step={f.type === "number" ? "any" : undefined} min={f.type === "number" ? 0 : undefined} autoComplete={f.autoComplete} placeholder={f.placeholder} className={cls} value={text} onChange={(e) => set(e.target.value)} />
      )}
      {help}
    </div>
  );
}

export const Inputs = ({ fields, values, errors, onChange }: { fields: Field[]; values: Values; errors: Record<string, string>; onChange: (key: string, v: unknown) => void }) => (
  <div className="grid gap-5 sm:grid-cols-2">
    {fields.map((f) => <div key={f.key} className={f.half ? "" : "sm:col-span-2"}><Input f={f} value={values[f.key]} set={(v) => onChange(f.key, v)} error={errors[f.key]} /></div>)}
  </div>
);
/** Drops blank lines from "one per line" fields before sending. */
export const clean = (v: Values): Values => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Array.isArray(x) && x.every((y) => typeof y === "string") ? x.map((y) => (y as string).trim()).filter(Boolean) : x]));

export function Form({ fields, initial = {}, submit, onSubmit, onValues, children, footer }: { fields: Field[]; initial?: Values; submit: string; onValues?: (v: Values) => void; onSubmit: (v: Values) => Promise<unknown>; children?: ReactNode; footer?: ReactNode }) {
  const [values, setValues] = useState<Values>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  async function go(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setProblem("");
    try {
      await onSubmit(clean(values));
    } catch (err) {
      const byField: Record<string, string> = {};
      if (err instanceof ApiError) for (const [k, m] of Object.entries(err.fields)) byField[k.split(".")[0]!] ??= m;
      setErrors(byField);
      if (!Object.keys(byField).some((k) => fields.some((f) => f.key === k))) setProblem((err as Error).message);
      else setProblem("Check the highlighted fields");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={go} className="space-y-6">
      <Inputs fields={fields} values={values} errors={errors} onChange={(k, v) => { const next = { ...values, [k]: v }; setValues(next); onValues?.(next); }} />
      {children}
      {problem && <p role="alert" className="rounded-2xl bg-bad/10 px-4 py-3 font-semibold text-bad">{problem}</p>}
      <div className="flex flex-wrap items-center gap-4"><Button type="submit" busy={busy}>{busy ? "Working…" : submit}</Button>{footer}</div>
    </form>
  );
}
