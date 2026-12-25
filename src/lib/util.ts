import type { Session, Settings } from "@shared/schema";
import { clsx, type ClassValue } from "clsx";
import { useEffect } from "react";
import { twMerge } from "tailwind-merge";
import { api } from "./api";

export const cn = (...c: ClassValue[]) => twMerge(clsx(c));

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
export const fmtDay = (d: string, o: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" }) =>
  new Intl.DateTimeFormat("en-GB", { ...o, timeZone: "UTC" }).format(utc(d));
export const fmtStamp = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
export function fmtRange(a: string, b: string) {
  if (a === b) return fmtDay(a);
  if (a.slice(0, 7) === b.slice(0, 7)) return `${fmtDay(a, { day: "numeric" })}–${fmtDay(b)}`;
  return `${fmtDay(a, { day: "numeric", month: "long" })} – ${fmtDay(b)}`;
}
/** Rupees use Indian digit grouping: ₹1,25,000. */
export const fmtMoney = (n: number, currency: string, free = true) =>
  n === 0 && free ? "Free" : new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en", { style: "currency", currency, ...(Number.isInteger(n) && free ? { maximumFractionDigits: 0 } : {}) }).format(n);
export const todayIn = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, dateStyle: "short" }).format(new Date());
export const daysUntil = (day: string, tz: string) => Math.round((utc(day).getTime() - utc(todayIn(tz)).getTime()) / 864e5);
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
export const canSubmit = (s: Settings) => s.submissionsOpen && todayIn(s.timezone) <= s.submissionDeadline;
export const days = (l: Session[]) => [...new Set(l.map((s) => s.date))];

export function usePageTitle(title: string, site: string) {
  useEffect(() => {
    document.title = title ? `${title} · ${site}` : site;
  }, [title, site]);
}

/** Converts a wall-clock time in a time zone to an absolute date. */
export function zoned(date: string, time: string, tz: string) {
  const guess = Date.parse(`${date}T${time}:00Z`);
  const offset = (t: number) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
        .formatToParts(t)
        .map((x) => [x.type, Number(x.value)]),
    ) as Record<string, number>;
    return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  return new Date(guess - offset(guess - offset(guess)));
}

export function save(name: string, data: BlobPart, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
export function saveIcs(sessions: Session[], s: Settings) {
  const esc = (t: string) => t.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
  // Calendar lines are limited to 75 bytes, so long ones continue on the next line.
  const fold = (l: string) => {
    let out = "", size = 0;
    for (const ch of l) {
      const n = new TextEncoder().encode(ch).length;
      if (size + n > 73) { out += "\r\n "; size = 1; }
      out += ch; size += n;
    }
    return out;
  };
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Plenary//EN"];
  for (const x of sessions)
    lines.push(
      "BEGIN:VEVENT", `UID:${x.id}@plenary`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(zoned(x.date, x.start, s.timezone))}`, `DTEND:${stamp(zoned(x.date, x.end, s.timezone))}`,
      `SUMMARY:${esc(x.title)}`, `LOCATION:${esc([x.room, s.venueName].filter(Boolean).join(", "))}`, `DESCRIPTION:${esc(x.description)}`, "END:VEVENT",
    );
  save("schedule.ics", [...lines, "END:VCALENDAR", ""].map(fold).join("\r\n"), "text/calendar");
}
export function saveCsv(name: string, rows: Record<string, unknown>[]) {
  const cell = (v: unknown) => {
    let t = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; // stops spreadsheets running user text as a formula
    return `"${t.replace(/"/g, '""')}"`;
  };
  const keys = Object.keys(rows[0] ?? {});
  save(name, "\ufeff" + [keys, ...rows.map((r) => keys.map((k) => r[k]))].map((r) => r.map(cell).join(",")).join("\r\n"), "text/csv");
}
export async function readPdf(file: File) {
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) throw new Error("Choose a PDF file");
  if (file.size > 3 * 1024 * 1024) throw new Error("The PDF must be 3 MB or smaller");
  const url = await new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = () => fail(new Error("The file could not be read"));
    r.readAsDataURL(file);
  });
  return { name: file.name, data: url.slice(url.indexOf(",") + 1) };
}
export async function openFile(id: string) {
  const f = await api<{ name: string; data: string }>("GET", `/files/${id}`);
  save(f.name, Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)), "application/pdf");
}
