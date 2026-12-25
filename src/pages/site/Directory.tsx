import { root } from "@/lib/root";
import type { ConferenceSummary, Site } from "@shared/schema";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DarkToggle, Logo } from "@/components/SiteLayout";
import { Button, Empty, Tabs } from "@/components/ui";
import { api, useBoot } from "@/lib/api";
import { fmtRange, todayIn, usePageTitle } from "@/lib/util";

/** Every listed conference on this server. Links load the page again, because each one has its own address. */
export function Directory() {
  const { settings: s, me } = useBoot();
  const { data, error, refetch } = useQuery({ queryKey: ["conferences"], queryFn: () => api<{ site: Site; conferences: ConferenceSummary[] }>("GET", "/conferences") });
  const [when, setWhen] = useState<"next" | "past">("next");
  const name = data?.site.name ?? "Conferences";
  usePageTitle("", name);
  const day = todayIn(s.timezone);
  const next = data?.conferences.filter((c) => c.endDate >= day) ?? [], past = data?.conferences.filter((c) => c.endDate < day).reverse() ?? [];
  const list = when === "next" ? next : past;
  return (
    <div className="min-h-screen pb-20">
      <header className="px-3 pt-3 sm:px-6"><div className="mx-auto flex max-w-[1240px] items-center gap-3 rounded-full bg-rail py-2 pl-5 pr-3 text-white"><p className="mr-auto flex min-h-11 items-center gap-3 text-lg font-extrabold tracking-tight"><Logo className="h-7" />{name}</p><DarkToggle className="hover:bg-white/15" /><a href={root + (me ? "/dashboard" : "/login")} className="px-3 py-2.5 font-bold hover:underline">{me ? "Dashboard" : "Sign in"}</a></div></header>
      <main className="wrap">
        <h1 className="h-page pb-8 pt-14 sm:pt-20">Conferences</h1>
        {past.length > 0 && <div className="mb-6"><Tabs label="When" value={when} onChange={setWhen} items={[{ value: "next", label: "Upcoming" }, { value: "past", label: "Past" }]} /></div>}
        {error ? <Empty title={error.message}><Button onClick={() => refetch()}>Try again</Button></Empty> : data && (
          <ul className="grid gap-5 md:grid-cols-2">{list.map((c) => (
            <li key={c.id}><a href={root + c.path} data-theme={c.theme} className="accent relative flex min-h-[270px] flex-col overflow-hidden rounded-card p-8 text-white transition hover:-translate-y-1">
              <p className="font-bold">{fmtRange(c.startDate, c.endDate)}</p><h2 className="mt-2 max-w-[80%] text-4xl font-extrabold leading-tight">{c.name}</h2><p className="mt-2 max-w-[75%] font-medium">{c.edition}</p><p className="mt-auto pt-6 font-bold">{[c.city, c.country].filter(Boolean).join(", ")}</p>
            </a></li>
          ))}</ul>
        )}
        {data && !list.length && <Empty title={when === "next" ? "No upcoming conferences" : "No past conferences"} />}
      </main>
    </div>
  );
}
