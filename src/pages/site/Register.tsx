import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { Registration } from "@shared/schema";
import { PageHead } from "@/components/SiteLayout";
import { Form, LinkButton } from "@/components/ui";
import { api, isDemo, useBoot, useWorkspace } from "@/lib/api";
import { fmtMoney, fmtRange, usePageTitle } from "@/lib/util";
import { TicketCards } from "./shared";

export function Register() {
  const { settings: s, content: c, me } = useBoot();
  const { data: work } = useWorkspace();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [done, setDone] = useState<Registration | null>(null);
  const ticket = c.tickets.find((t) => t.id === params.get("ticket") && t.active && t.remaining !== 0);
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
          <h2 className="text-2xl font-bold">{ticket.name} ticket, {fmtMoney(ticket.price, s.currency)}</h2>
          {!me ? <div className="mt-3"><p className="text-muted">You need an account, so you can come back to your ticket later.</p><div className="mt-6 flex flex-wrap gap-3"><LinkButton to={`/signup${next}`}>Create an account</LinkButton><LinkButton to={`/login${next}`} kind="soft">Sign in</LinkButton></div></div> : (
            <div className="mt-6">
              <Form initial={{ badgeName: me.name, affiliation: me.affiliation, country: me.country }} submit={ticket.price ? "Register and see payment details" : "Register"} onSubmit={async (v) => { const r = await api<Registration>("POST", "/registrations", { ...v, ticketId: ticket.id }); await qc.invalidateQueries(); setDone(r); scrollTo({ top: 0 }); }} fields={[
                { key: "badgeName", label: "Name on your badge", required: true }, { key: "affiliation", label: "Affiliation", half: true }, { key: "country", label: "Country", half: true, autoComplete: "country-name" },
                { key: "dietary", label: "Dietary needs" }, { key: "accessibility", label: "Access needs", type: "area", hint: "Anything that would help you take part. Only the organizers can see this." },
              ]} />
              {isDemo() && <p className="mt-5 text-sm text-muted">Demo mode: this registration is saved in your browser only.</p>}
            </div>
          )}
        </div></section>
      )}
      <p className="wrap mt-8 text-muted">Booking for a group? <Link to="/contact" className="font-bold text-ink underline underline-offset-4">Write to us</Link>.</p>
    </>
  );
}
