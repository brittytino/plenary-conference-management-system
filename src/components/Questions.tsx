import type { PublicQuestion } from "@shared/schema";
import { can } from "@shared/roles";
import { useQuery } from "@tanstack/react-query";
import { ChevronUp } from "lucide-react";
import { useState } from "react";
import { Button, Pill } from "./ui";
import { api, useAct, useBoot } from "@/lib/api";
import { cn } from "@/lib/util";

/** Audience questions for one session. The most wanted ones rise to the top. */
export function Questions({ id }: { id: string }) {
  const { me } = useBoot();
  const { data } = useQuery({ queryKey: ["questions", id], queryFn: () => api<PublicQuestion[]>("GET", `/questions/${id}`), refetchInterval: 8000 });
  const { run, busy } = useAct();
  const [text, setText] = useState("");
  const staff = can(me?.role, "content");
  return (
    <section className="mt-6 border-t border-line pt-6">
      <h3 className="text-lg font-bold">Questions for the speaker</h3>
      <form className="mt-3 flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (await run("POST", `/questions/${id}`, { text }, "Question sent")) setText(""); }}><input aria-label="Your question" placeholder="Ask a question" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} className="field" /><Button type="submit" small busy={busy} disabled={text.trim().length < 3} className="min-h-11">Ask</Button></form>
      <ul className="mt-3 space-y-2">{data?.map((q) => (
        <li key={q.id} className={cn("flex items-start gap-3 rounded-2xl bg-raised p-3", q.answered && "opacity-70")}>
          <button type="button" aria-pressed={q.voted} aria-label={`Vote for this question, ${q.votes} votes`} onClick={() => void run("POST", `/questions/${q.id}/vote`, {})} className={cn("grid w-12 shrink-0 place-items-center rounded-xl py-1.5 font-bold", q.voted ? "bg-solid text-onsolid" : "bg-tile")}><ChevronUp size={18} aria-hidden /><span className="nums">{q.votes}</span></button>
          <div className="flex-1"><p className="font-semibold">{q.text}</p><p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">{q.name}{q.answered && <Pill tone="good">Answered</Pill>}{staff && <button type="button" className="font-bold text-ink underline underline-offset-2" onClick={() => void run("POST", `/questions/${q.id}/answered`, {})}>{q.answered ? "Reopen" : "Mark as answered"}</button>}{(staff || q.mine) && <button type="button" className="font-bold text-bad underline underline-offset-2" onClick={() => void run("POST", `/questions/${q.id}/delete`, {})}>Delete</button>}</p></div>
        </li>
      ))}</ul>
      {data?.length === 0 && <p className="mt-3 text-muted">No questions yet.</p>}
    </section>
  );
}
