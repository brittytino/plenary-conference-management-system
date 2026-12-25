import { root } from "@/lib/root";
import { Star } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "@/lib/util";

export interface Point { label: string; full: string; value: number }

const Tip = ({ x, children }: { x: number; children: string }) => (
  <div role="status" className="pointer-events-none absolute -top-2 z-10 -translate-y-full whitespace-nowrap rounded-xl bg-[#10131f] px-3 py-1.5 text-[13px] font-bold text-white shadow-lg" style={{ left: `${Math.min(84, Math.max(16, x))}%`, transform: "translate(-50%, -100%)" }}>{children}</div>
);
const DataTable = ({ caption, data }: { caption: string; data: Point[] }) => (
  <table className="sr-only"><caption>{caption}</caption><tbody>{data.map((d) => <tr key={d.full}><th scope="row">{d.full}</th><td>{d.value}</td></tr>)}</tbody></table>
);

/** Rounded columns; the highest one carries the accent, as in the overview. */
export function Bars({ data, caption, unit }: { data: Point[]; caption: string; unit: string }) {
  const [on, setOn] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const top = data.findIndex((d) => d.value === max && max > 0);
  return (
    <div className="relative">
      <div className="flex h-52 items-end" onMouseLeave={() => setOn(null)} aria-hidden>
        {data.map((d, i) => (
          <div key={d.full} className="flex h-full flex-1 cursor-default flex-col justify-end" onMouseEnter={() => setOn(i)} onClick={() => setOn(i)}>
            <div className={cn("mx-auto w-[18px] rounded-full transition-opacity", i === top ? "accent !bg-[linear-gradient(180deg,rgb(var(--a1)),rgb(var(--a2)))]" : "bg-[#c9c7bd] dark:bg-[#4a5170]", on !== null && on !== i && "opacity-50")} style={{ height: d.value ? `max(18px, ${(d.value / max) * 84}%)` : 4 }}>
              {i === top && <Star size={10} className="mx-auto mt-1 fill-white text-white" />}
            </div>
            <span className="mt-3 text-center text-sm font-medium text-muted">{d.label}</span>
          </div>
        ))}
      </div>
      {on !== null && <Tip x={((on + 0.5) / data.length) * 100}>{`${data[on]!.full}: ${data[on]!.value} ${unit}`}</Tip>}
      <DataTable caption={caption} data={data} />
    </div>
  );
}

/** A single trend line for the accent card. */
export function Trend({ data, caption, unit }: { data: Point[]; caption: string; unit: string }) {
  const [on, setOn] = useState<number | null>(null);
  const id = useId();
  const max = Math.max(1, ...data.map((d) => d.value));
  const xy = data.map((d, i) => [(i / Math.max(1, data.length - 1)) * 300, 76 - (d.value / max) * 66] as const);
  const line = xy.map(([x, y], i) => {
    if (!i) return `M${x},${y}`;
    const [px, py] = xy[i - 1]!;
    const mid = (px + x) / 2;
    return `C${mid},${py} ${mid},${y} ${x},${y}`;
  }).join("");
  return (
    <div className="relative" onMouseLeave={() => setOn(null)} onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setOn(Math.max(0, Math.min(data.length - 1, Math.round(((e.clientX - r.left) / r.width) * (data.length - 1))))); }}>
      <svg viewBox="0 0 300 80" preserveAspectRatio="none" className="block h-20 w-full overflow-visible" aria-hidden>
        <defs><linearGradient id={id} x2="0" y2="1"><stop stopColor="#fff" stopOpacity=".32" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient></defs>
        <path d={`${line}L300,80L0,80Z`} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke="#fff" strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
        {on !== null && <line x1={xy[on]![0]} x2={xy[on]![0]} y1="0" y2="80" stroke="#fff" strokeOpacity=".6" vectorEffect="non-scaling-stroke" />}
      </svg>
      {on !== null && <Tip x={(on / Math.max(1, data.length - 1)) * 100}>{`${data[on]!.full}: ${data[on]!.value} ${unit}`}</Tip>}
      <DataTable caption={caption} data={data} />
    </div>
  );
}

export function Ring({ data, caption }: { data: { label: string; value: number; color: string }[]; caption: string }) {
  const [on, setOn] = useState<number | null>(null);
  const total = data.reduce((n, d) => n + d.value, 0);
  const R = 74, C = 2 * Math.PI * R;
  const parts = data.map((d, i) => ({ ...d, i, start: data.slice(0, i).reduce((n, x) => n + x.value, 0) / (total || 1) })).filter((d) => d.value);
  const gap = parts.length > 1 ? 5 : 0; // the rounded caps need room between segments
  return (
    <div className="relative aspect-square w-full max-w-[184px]">
      <svg viewBox="0 0 180 180" className="h-full w-full -rotate-90" role="img" aria-label={`${caption}: ${data.map((d) => `${d.label} ${d.value}`).join(", ")}`}>
        <circle cx="90" cy="90" r={R} fill="none" stroke="rgb(var(--raised))" strokeWidth="24" />
        {parts.map((d) => {
          const len = Math.max(0.1, (d.value / total) * C - (parts.length > 1 ? 12 + gap : 0));
          return <circle key={d.label} cx="90" cy="90" r={R} fill="none" stroke={d.color} strokeWidth={on === d.i ? 16 : 12} strokeLinecap="round" strokeDasharray={`${len} ${C}`} strokeDashoffset={-(d.start * C + (parts.length > 1 ? 6 + gap / 2 : 0))} className="transition-all" onMouseEnter={() => setOn(d.i)} onMouseLeave={() => setOn(null)} />;
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
        {on === null ? <img src={`${root}/shapes/cross.webp`} alt="" className="w-[42%]" /> : <span className="font-bold"><span className="block text-2xl nums">{Math.round((data[on]!.value / total) * 100)}%</span><span className="text-xs text-muted">{data[on]!.label}</span></span>}
      </div>
    </div>
  );
}
export const Meter = ({ value, max, label, accent }: { value: number; max: number; label: string; accent?: boolean }) => (
  <div role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={Math.max(max, 1)} className="h-3.5 overflow-hidden rounded-full bg-raised">
    <div className={cn("h-full rounded-full", accent ? "accent" : "bg-solid")} style={{ width: `${max ? Math.min(100, (value / max) * 100) : 0}%` }} />
  </div>
);
