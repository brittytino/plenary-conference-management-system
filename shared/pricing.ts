import type { Coupon, Settings, Ticket } from "./schema.js";

/** Decimal places of a currency: 2 for INR and USD, 0 for JPY. */
export const decimals = (currency: string) => new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
export const toMinor = (amount: number, currency: string) => Math.round(amount * 10 ** decimals(currency));
const fromMinor = (n: number, currency: string) => n / 10 ** decimals(currency);

/** Reads "CGST 9" or "VAT 7.5%" as a label and a percentage. */
export function parseTax(line: string): { label: string; rate: number } | null {
  const m = /^(.*\S)\s+(\d{1,2}(?:\.\d{1,3})?)\s*%?$/.exec(line.trim());
  return m ? { label: m[1]!, rate: Number(m[2]) } : null;
}

export interface Quote {
  currency: string;
  list: number;
  discount: number;
  /** Amount before tax. */
  net: number;
  taxes: { label: string; rate: number; amount: number }[];
  total: number;
}
export function quote(t: Pick<Ticket, "price" | "currency">, coupon: Pick<Coupon, "percent"> | null, s: Settings): Quote {
  const currency = t.currency || s.currency;
  const list = toMinor(t.price, currency);
  const discount = coupon ? Math.round((list * coupon.percent) / 100) : 0;
  const due = list - discount;
  const rates = s.taxLines.map(parseTax).filter((x) => x !== null);
  const sum = rates.reduce((n, r) => n + r.rate, 0);
  let taxes: { label: string; rate: number; amount: number }[];
  if (s.pricesIncludeTax) taxes = rates.map((r) => ({ ...r, amount: Math.round((due * r.rate) / (100 + sum)) }));
  else taxes = rates.map((r) => ({ ...r, amount: Math.round((due * r.rate) / 100) }));
  const tax = taxes.reduce((n, x) => n + x.amount, 0);
  const net = s.pricesIncludeTax ? due - tax : due;
  const f = (n: number) => fromMinor(n, currency);
  return { currency, list: f(list), discount: f(discount), net: f(net), taxes: due ? taxes.map((x) => ({ ...x, amount: f(x.amount) })) : [], total: f(net + tax) };
}

export type Sale = "open" | "soon" | "ended" | "sold_out" | "off";
export function saleState(t: Ticket, today: string): Sale {
  if (!t.active) return "off";
  if (t.from && today < t.from) return "soon";
  if (t.until && today > t.until) return "ended";
  return t.remaining === 0 ? "sold_out" : "open";
}
