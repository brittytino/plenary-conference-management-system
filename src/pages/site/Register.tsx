import { useEffect, useState } from "react";
import { quote, saleState, type Quote } from "@shared/pricing";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { Registration } from "@shared/schema";
import { PageHead } from "@/components/SiteLayout";
import { Button, Form, LinkButton } from "@/components/ui";
import { api, isDemo, useBoot, useWorkspace } from "@/lib/api";
import { fmtMoney, fmtRange, todayIn, usePageTitle } from "@/lib/util";
import { texts, TicketCards } from "./shared";

export function Register() {
  const { settings: s, content: c, me, texting } = useBoot();
  const { data: work } = useWorkspace();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [done, setDone] = useState<Registration | null>(null);
  const ticket = c.tickets.find((t) => t.id === params.get("ticket") && saleState(t, todayIn(s.timezone)) === "open");
  const [coupon, setCoupon] = useState("");
  const [offer, setOffer] = useState<{ q: Quote; code: string } | null>(null);
  const [couponError, setCouponError] = useState("");
  useEffect(() => { setOffer(null); setCouponError(""); }, [ticket?.id]);
  const q = ticket && (offer?.q ?? quote(ticket, null, s));
  const policies = c.pages.filter((p) => /privacy|refund|conduct|terms/.test(p.slug));
  async function apply() {
    setCouponError("");
    try { setOffer({ q: await api<Quote>("POST", "/quote", { ticketId: ticket!.id, coupon }), code: coupon }); } catch (e) { setOffer(null); setCouponError((e as Error).message); }
  }
  usePageTitle("Register", s.name);
  if (done || work?.registration) {
    const r = done ?? work!.registration!;
    return <><PageHead title={r.status === "confirmed" ? "You are registered" : "Registration received"}>{r.status === "confirmed" ? "Your ticket is ready in your dashboard." : s.paymentInstructions}</PageHead><div className="wrap"><LinkButton to="/dashboard/ticket">Open my ticket</LinkButton></div></>;
  }
  const next = `?next=${encodeURIComponent(`/register${ticket ? `?ticket=${ticket.id}` : ""}`)}`;
  return (
    <>
      <PageHead title="Register">{fmtRange(s.startDate, s.endDate)}, {s.city}. Choose a ticket to begin.</PageHead>
      <div className="wrap"><TicketCards value={ticket?.id} onPick={(id) => { setParams({ ticket: id }, { replace: true, preventScrollReset: true }); setTimeout(() => document.getElementById("details")?.scrollIntoView({ block: "start" }), 50); }} /></div>
      {ticket && s.registrationOpen && (
        <section id="details" className="wrap scroll-mt-24 pt-10"><div className="card max-w-3xl p-7 sm:p-9">
          <h2 className="text-2xl font-bold">{ticket.name}</h2>
          <dl className="nums mt-4 max-w-sm space-y-1.5 border-b border-line pb-5">{q!.discount > 0 && <><div className="flex justify-between"><dt>Price</dt><dd>{fmtMoney(q!.list, q!.currency)}</dd></div><div className="flex justify-between text-good"><dt>Discount</dt><dd>−{fmtMoney(q!.discount, q!.currency)}</dd></div></>}{q!.taxes.map((t) => <div key={t.label} className="flex justify-between text-muted"><dt>{s.pricesIncludeTax ? "Includes " : ""}{t.label} at {t.rate}%</dt><dd>{fmtMoney(t.amount, q!.currency)}</dd></div>)}<div className="flex justify-between text-xl font-extrabold"><dt>Total</dt><dd>{fmtMoney(q!.total, q!.currency)}</dd></div></dl>
          {!me ? <div className="mt-3"><p className="text-muted">You need an account, so you can come back to your ticket later.</p><div className="mt-6 flex flex-wrap gap-3"><LinkButton to={`/signup${next}`}>Create an account</LinkButton><LinkButton to={`/login${next}`} kind="soft">Sign in</LinkButton></div></div> : (
            <div className="mt-6">
              {ticket.price > 0 && <form className="mb-7" onSubmit={(e) => { e.preventDefault(); void apply(); }}><label htmlFor="coupon" className="mb-1.5 block text-sm font-bold">Discount code <span className="font-medium text-muted">(optional)</span></label><div className="flex max-w-sm gap-2"><input id="coupon" className="field uppercase" value={coupon} onChange={(e) => setCoupon(e.target.value)} aria-describedby="coupon-note" /><Button type="submit" kind="soft" disabled={!coupon.trim()}>Apply</Button></div><p id="coupon-note" role="status" className={couponError ? "mt-1.5 text-sm font-semibold text-bad" : "mt-1.5 text-sm text-good"}>{couponError || (offer && "Discount applied")}</p></form>}
              <Form initial={{ badgeName: me.name, affiliation: me.affiliation, country: me.country, phone: me.phone ?? "", textOk: me.textOk ?? false }} submit={q!.total ? "Register and see payment details" : "Register"} onSubmit={async (v) => { const r = await api<Registration>("POST", "/registrations", { ...v, ticketId: ticket.id, coupon: offer?.code ?? "" }); await qc.invalidateQueries(); setDone(r); scrollTo({ top: 0 }); }} fields={[
                { key: "badgeName", label: "Name on your badge", required: true }, { key: "affiliation", label: "Affiliation", half: true }, { key: "country", label: "Country", half: true, autoComplete: "country-name" },
                ...(texting ? texts : []),
                { key: "dietary", label: "Dietary needs" }, { key: "accessibility", label: "Access needs", type: "area", hint: "Anything that would help you take part. Only the conference team can see this." },
                ...(ticket.price > 0 ? [{ key: "billingName", label: "Name on the invoice", half: true, hint: "If your institution pays" }, { key: "billingTaxId", label: "GSTIN or tax ID", half: true }, { key: "billingAddress", label: "Billing address", type: "area" as const }] : []),
              ]}>{policies.length > 0 && <p className="text-sm text-muted">By registering you accept: {policies.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link className="font-bold text-ink underline underline-offset-2" to={`/p/${p.slug}`} target="_blank">{p.title}</Link></span>)}.</p>}</Form>
              {isDemo() && <p className="mt-5 text-sm text-muted">Demo mode: this registration is saved in your browser only.</p>}
            </div>
          )}
        </div></section>
      )}
      <p className="wrap mt-8 text-muted">Booking for a group? <Link to="/contact" className="font-bold text-ink underline underline-offset-4">Write to us</Link>.</p>
    </>
  );
}
