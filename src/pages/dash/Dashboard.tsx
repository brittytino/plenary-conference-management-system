import { root } from "@/lib/root";
import * as RD from "@radix-ui/react-dialog";
import { Award, BadgeIndianRupee, Bell, CalendarDays, ContactRound, History, Expand, FileText, Gauge, Globe, IdCard, LogOut, Mail, LayoutGrid, Menu, PanelsTopLeft, Plug, ScanLine, ScrollText, Search, Settings2, Star, Ticket, UserRound, Users, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Spinner } from "@/App";
import { DarkToggle, Logo } from "@/components/SiteLayout";
import { Avatar, Button, IconButton, Modal } from "@/components/ui";
import { isDemo, useAct, useBoot, useWorkspace } from "@/lib/api";
import { cn, usePageTitle } from "@/lib/util";
import * as Mine from "./Mine";
import { Overview } from "./Overview";
import * as Papers from "./Papers";
import * as Org from "./Organize";
import { ContentPage } from "./Content";
import { Badges, Certificates, InvoicePage, LetterPage } from "./Documents";
import { ActivityPage, Reports } from "./Reports";
import { ServerPage } from "./Server";
import { IntegrationsPage } from "./Integrations";
import { conference } from "@/lib/base";
import { can, isStaff, type Cap } from "@shared/roles";

interface Item { cap?: Cap; to: string; label: string; icon: LucideIcon; end?: boolean }
const organize: Item[] = [
  { to: "/dashboard", label: "Overview", icon: Gauge, end: true },
  { to: "/dashboard/papers", label: "Papers", icon: FileText, cap: "papers" },
  { to: "/dashboard/registrations", label: "Registrations", icon: IdCard, cap: "registrations" },
  { to: "/dashboard/reports", label: "Money and reports", icon: BadgeIndianRupee, cap: "registrations" },
  { to: "/dashboard/badges", label: "Badges", icon: ContactRound, cap: "registrations" },
  { to: "/dashboard/checkin", label: "Check-in", icon: ScanLine, cap: "checkin" },
  { to: "/dashboard/people", label: "People", icon: Users, cap: "admin" },
  { to: "/dashboard/content", label: "Website content", icon: PanelsTopLeft, cap: "content" },
  { to: "/dashboard/messages", label: "Messages", icon: Mail, cap: "messages" },
  { to: "/dashboard/settings", label: "Settings", icon: Settings2, cap: "admin" },
  { to: "/dashboard/integrations", label: "Integrations", icon: Plug, cap: "admin" },
  { to: "/dashboard/activity", label: "Activity log", icon: History, cap: "admin" },
];
const reviews: Item = { to: "/dashboard/reviews", label: "My reviews", icon: Star };
const mine: Item[] = [
  { to: "/dashboard/ticket", label: "My ticket", icon: Ticket },
  { to: "/dashboard/agenda", label: "My agenda", icon: CalendarDays },
  { to: "/dashboard/submissions", label: "My submissions", icon: ScrollText },
  { to: "/dashboard/certificates", label: "Certificates", icon: Award },
];

function Rail({ items, wide, onNavigate }: { items: Item[][]; wide: boolean; onNavigate?: () => void }) {
  const { me } = useBoot();
  const { run } = useAct();
  const nav = useNavigate();
  const [tip, setTip] = useState<{ label: string; top: number } | null>(null);
  const hint = (label: string) => wide ? {} : {
    onPointerEnter: (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); setTip({ label, top: r.top + r.height / 2 }); }, onPointerLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent) => { const r = e.currentTarget.getBoundingClientRect(); setTip({ label, top: r.top + r.height / 2 }); }, onBlur: () => setTip(null),
  };
  return (
    <div className={cn("flex h-full flex-col bg-rail text-white", wide ? "w-72" : "w-[104px]")}>
      <Link to="/" aria-label="Conference website" onClick={onNavigate} className={cn("flex shrink-0 py-6", wide ? "px-9" : "justify-center")}><Logo className="h-11" /></Link>
      <nav aria-label="Dashboard" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:none]">
        {items.map((group, i) => (
          <ul key={i} className={cn("space-y-1 px-4 [@media(max-height:959px)]:space-y-0.5", i && "mt-3 border-t border-white/15 pt-3")}>
            {group.map((it) => (
              <li key={it.to}><NavLink to={it.to} end={it.end} onClick={onNavigate} aria-label={it.label} {...hint(it.label)} className={({ isActive }) => cn("relative flex h-[42px] items-center gap-4 [@media(max-height:1099px)]:h-[36px] [@media(max-height:959px)]:h-[31px] rounded-full transition", wide ? "px-5" : "justify-center", isActive ? "bg-[#a3a39d] text-[#10131f]" : "text-white/85 hover:bg-white/10")}>
                {({ isActive }) => <><it.icon size={20} aria-hidden />{wide ? <span className="font-bold">{it.label}</span> : isActive && <span className="absolute right-2.5 h-1.5 w-1.5 rounded-full bg-[#10131f]" />}</>}
              </NavLink></li>
            ))}
          </ul>
        ))}
      </nav>
      <img src={`${root}/shapes/loops.webp`} alt="" className={cn("pointer-events-none mx-auto w-[92px] shrink-0", items.flat().length > 12 ? "[@media(max-height:1099px)]:hidden" : "[@media(max-height:860px)]:hidden", !wide && "relative left-3")} />
      <div className={cn("flex shrink-0 items-center gap-1 py-5", wide ? "px-7" : "flex-col")}>
        <Link to="/dashboard/profile" onClick={onNavigate} aria-label="Profile" {...hint("Profile")} className="rounded-2xl ring-2 ring-white/80"><Avatar name={me!.name} className="h-11 w-11 rounded-2xl" /></Link>
        <IconButton label="Sign out" icon={LogOut} className="hover:bg-white/15" onClick={async () => { if (await run("POST", "/auth/logout", {})) nav("/"); }} />
      </div>
      {tip && <span className="pointer-events-none fixed left-[100px] z-50 -translate-y-1/2 rounded-xl bg-[#10131f] px-3 py-1.5 text-sm font-bold shadow-lg ring-1 ring-white/20" style={{ top: tip.top }}>{tip.label}</span>}
    </div>
  );
}

/** Title row used by every dashboard page. */
export function Head({ title, children }: { title: string; children?: ReactNode }) {
  const { settings: s, me } = useBoot();
  const { data } = useWorkspace();
  const unread = data?.notifications.filter((n) => !n.read).length ?? 0;
  const [search, setSearch] = useState(false);
  usePageTitle(title, s.name);
  const searchable = (["papers", "registrations"] as const).some((x) => can(me?.role, x));
  useEffect(() => {
    if (!searchable) return;
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === "k") { e.preventDefault(); setSearch(true); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [searchable]);
  return (
    <header className="no-print mb-7 flex flex-wrap items-center gap-x-4 gap-y-3">
      <h1 className="mr-auto text-3xl font-bold sm:text-[2.6rem]">{title}</h1>
      {(data?.conferences.length ?? 0) > 1 && <select aria-label="Conference" className="field w-auto max-w-[220px] text-sm font-bold" value={data!.conferences.find((c) => c.path === (conference || "/"))?.path ?? data!.conferences.find((c) => c.name === s.name)?.path ?? ""} onChange={(e) => location.assign(`${root}${e.target.value === "/" ? "" : e.target.value}/dashboard`)}>{data!.conferences.map((c) => <option key={c.path} value={c.path}>{c.name}</option>)}</select>}
      <Link to="/" className="hidden items-center gap-2 rounded-full bg-card px-5 py-3 text-sm font-bold hover:bg-raised xl:flex"><Globe size={17} aria-hidden />{(data?.conferences.length ?? 0) > 1 ? "Website" : s.name}</Link>
      {searchable && <button type="button" onClick={() => setSearch(true)} className="flex min-h-11 items-center gap-2.5 rounded-full px-3 font-semibold text-muted hover:bg-card"><Search size={21} className="text-ink" aria-hidden /><span className="sr-only sm:not-sr-only">Search</span></button>}
      {children && <div className="order-last flex w-full gap-2 empty:hidden sm:order-none sm:w-auto">{children}</div>}
      <div className="flex">
        <DarkToggle />
        <IconButton label="Full screen" icon={Expand} className="hidden md:grid" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => undefined))} />
        <Link to="/dashboard/notifications" aria-label={`Notifications, ${unread} unread`} className="relative grid h-11 w-11 place-items-center rounded-full hover:bg-line/60"><Bell size={20} aria-hidden />{unread > 0 && <span className="absolute right-0.5 top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-[#c9302c] px-1 text-[11px] font-bold text-white">{unread}</span>}</Link>
      </div>
      {search && <Finder onClose={() => setSearch(false)} />}
    </header>
  );
}
function Finder({ onClose }: { onClose: () => void }) {
  const { me } = useBoot();
  const org = useWorkspace().data?.organizer;
  const [q, setQ] = useState("");
  const nav = useNavigate();
  const k = q.trim().toLowerCase();
  const hits = !k || !org ? [] : [
    ...org.submissions.filter((p) => `#${p.number} ${p.title}`.toLowerCase().includes(k)).map((p) => ({ id: p.id, a: p.title, b: `Paper #${p.number}`, to: `/dashboard/papers?open=${p.id}` })),
    ...org.registrations.filter((r) => `${r.badgeName} ${r.email} ${r.code}`.toLowerCase().includes(k)).map((r) => ({ id: r.id, a: r.badgeName, b: `${r.ticketName} registration`, to: `/dashboard/registrations?q=${encodeURIComponent(r.code)}` })),
    ...org.users.filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(k)).map((u) => ({ id: u.id, a: u.name, b: u.email, to: `/dashboard/people?q=${encodeURIComponent(u.email)}` })).filter(() => can(me?.role, "admin")),
  ].slice(0, 12);
  return (
    <Modal open onClose={onClose} title="Search">
      <input autoFocus type="search" aria-label="Search papers, registrations and people" placeholder="Papers, registrations and people" className="field" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-4">{hits.map((h) => <li key={h.id}><button type="button" onClick={() => { onClose(); nav(h.to); }} className="w-full rounded-2xl px-4 py-3 text-left hover:bg-raised"><span className="block font-bold">{h.a}</span><span className="text-sm text-muted">{h.b}</span></button></li>)}</ul>
      {k && !hits.length && <p className="mt-4 text-muted">Nothing matches.</p>}
    </Modal>
  );
}

export default function Dashboard() {
  const { me } = useBoot();
  const { data, error, refetch } = useWorkspace();
  const [menu, setMenu] = useState(false);
  const { pathname } = useLocation();
  const boss = me!.role === "organizer";
  const has = (cap: Cap) => can(me!.role, cap);
  const reviewer = has("review");
  const items: Item[][] = isStaff(me!.role) ? [organize.filter((i) => !i.cap || has(i.cap)), [...mine, ...(reviewer ? [reviews] : [])], ...(me!.admin ? [[{ to: "/dashboard/server", label: "Conferences", icon: LayoutGrid }]] : [])] : [[{ to: "/dashboard", label: "Overview", icon: Gauge, end: true }, ...mine, ...(reviewer ? [reviews] : []), { to: "/dashboard/profile", label: "Profile", icon: UserRound }]];
  useEffect(() => setMenu(false), [pathname]);
  return (
    <div className="min-h-screen lg:pl-[104px] print:p-0">
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden lg:block"><Rail items={items} wide={false} /></aside>
      <div className="no-print flex items-center justify-between bg-rail px-4 py-2.5 text-white lg:hidden">
        <Link to="/" aria-label="Conference website"><Logo className="h-8" /></Link>
        <RD.Root open={menu} onOpenChange={setMenu}>
          <RD.Trigger asChild><button className="flex min-h-11 items-center gap-2 rounded-full bg-white/15 px-5 font-bold"><Menu size={18} aria-hidden />Menu</button></RD.Trigger>
          <RD.Portal><RD.Overlay className="fixed inset-0 z-50 bg-black/60" /><RD.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50"><RD.Title className="sr-only">Menu</RD.Title><Rail items={items} wide onNavigate={() => setMenu(false)} /></RD.Content></RD.Portal>
        </RD.Root>
      </div>
      {isDemo() && <p className="no-print flex flex-wrap items-center justify-center gap-x-4 bg-tile px-4 py-2 text-center text-sm font-semibold">Demo mode. Changes are saved in this browser only.<button type="button" className="font-bold underline underline-offset-2" onClick={async () => (await import("@/lib/demo-store")).resetDemo()}>Reset the demo</button>{root && <a href="/" className="font-bold underline underline-offset-2">About Plenary</a>}</p>}
      <main className="mx-auto max-w-[1400px] px-4 py-7 sm:px-8 print:max-w-none print:p-0">
        {error && !data ? <div className="py-20 text-center"><p className="mb-4 text-lg font-bold">{error.message}</p><Button onClick={() => refetch()}>Try again</Button></div> : !data ? <Spinner /> : (
          <Routes>
            <Route index element={boss ? <Overview /> : <Mine.Welcome />} />
            <Route path="ticket" element={<Mine.TicketPage />} />
            <Route path="certificates" element={<Certificates />} />
            <Route path="invoice/:id?" element={<InvoicePage />} />
            <Route path="letter" element={<LetterPage />} />
            <Route path="agenda" element={<Mine.Agenda />} />
            <Route path="notifications" element={<Mine.Notifications />} />
            <Route path="profile" element={<Mine.Profile />} />
            <Route path="submissions" element={<Papers.Submissions />} />
            <Route path="submissions/new" element={<Papers.SubmissionForm />} />
            <Route path="submissions/:id/edit" element={<Papers.SubmissionForm />} />
            {reviewer && <Route path="reviews" element={<Papers.Reviews />} />}
            {has("papers") && <Route path="papers" element={<Papers.ManagePapers />} />}
            {has("registrations") && <>
              <Route path="registrations" element={<Org.Registrations />} />
              <Route path="reports" element={<Reports />} />
              <Route path="badges" element={<Badges />} />
              <Route path="tickets" element={<ContentPage only="tickets" />} />
            </>}
            {has("checkin") && <Route path="checkin" element={<Org.CheckIn />} />}
            {has("content") && <Route path="content" element={<ContentPage />} />}
            {has("messages") && <Route path="messages" element={<Org.Messages />} />}
            {has("admin") && <>
              <Route path="people" element={<Org.People />} />
              <Route path="settings" element={<Org.SettingsPage />} />
              <Route path="integrations" element={<IntegrationsPage />} />
              <Route path="activity" element={<ActivityPage />} />
            </>}
            {me!.admin && <Route path="server" element={<ServerPage />} />}
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        )}
      </main>
    </div>
  );
}
