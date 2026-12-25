import { root } from "@/lib/root";
import * as RD from "@radix-ui/react-dialog";
import { Menu, Moon, Sun, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { isDemo, useBoot } from "@/lib/api";
import { cn, fmtRange } from "@/lib/util";
import { IconButton, LinkButton } from "./ui";

export function Logo({ className }: { className?: string }) {
  const id = useId(); // a shared id breaks when the first copy is inside a hidden element
  return (
  <svg viewBox="0 0 40 52" className={className} aria-hidden>
    <defs><linearGradient id={id} x2="1" y2=".6"><stop stopColor="rgb(var(--a1))" /><stop offset="1" stopColor="rgb(var(--a2))" /></linearGradient></defs>
    <path d="M9 44V19a11 11 0 1 1 11 11h-2" fill="none" stroke={`url(#${id})`} strokeWidth="11" strokeLinecap="round" />
  </svg>
  );
}
export function DarkToggle({ className }: { className?: string }) {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  return (
    <IconButton className={className} label={dark ? "Use light mode" : "Use dark mode"} icon={dark ? Sun : Moon} onClick={() => {
      document.documentElement.classList.toggle("dark", !dark);
      try { localStorage.setItem("plenary-dark", dark ? "0" : "1"); } catch { /* storage is blocked */ }
      setDark(!dark);
    }} />
  );
}
const allLinks = [["Schedule", "/schedule"], ["Speakers", "/speakers"], ["Call for papers", "/call-for-papers"], ["Venue", "/venue"], ["Papers", "/papers"], ["News", "/news"], ["About", "/about"]] as const;
const fixed = [["Committee", "/committee"], ["Contact", "/contact"], ["Verify a certificate", "/verify"]] as const;

export function SiteLayout() {
  const { settings: s, me, papers, content, site } = useBoot();
  const links = allLinks.filter(([, to]) => to !== "/papers" || papers.length > 0);
  const more = [...fixed, ...content.pages.map((p) => [p.title, `/p/${p.slug}`] as const)];
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  const account = me ? "/dashboard" : "/login";
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="sr-only z-50 rounded-full bg-solid px-5 py-3 text-onsolid focus:not-sr-only focus:fixed focus:left-4 focus:top-4">Skip to content</a>
      <header className="no-print sticky top-0 z-40 px-3 pt-3 sm:px-6">
        <div className="mx-auto flex max-w-[1240px] items-center gap-3 rounded-full bg-rail py-2 pl-5 pr-2 text-white">
          <Link to="/" className="mr-auto flex min-h-11 items-center gap-3 text-lg font-extrabold tracking-tight"><Logo className="h-7" />{s.name}</Link>
          <nav aria-label="Main" className="hidden lg:block">
            <ul className="flex">{links.map(([l, to]) => <li key={to}><NavLink to={to} className={({ isActive }) => cn("block rounded-full px-3 py-2.5 text-[15px] font-semibold transition", isActive ? "bg-white/20" : "text-white/80 hover:text-white")}>{l}</NavLink></li>)}</ul>
          </nav>
          <DarkToggle className="hidden hover:bg-white/15 sm:grid" />
          <Link to={account} className="hidden px-2 py-2.5 text-[15px] font-bold hover:underline sm:block">{me ? "Dashboard" : "Sign in"}</Link>
          <LinkButton to="/register" kind="accent" small className="min-h-11 px-5">Register</LinkButton>
          <RD.Root open={open} onOpenChange={setOpen}>
            <RD.Trigger asChild><button className="grid h-11 w-11 place-items-center rounded-full bg-white/15 lg:hidden" aria-label="Open menu"><Menu size={20} /></button></RD.Trigger>
            <RD.Portal>
              <RD.Content aria-describedby={undefined} className="fixed inset-0 z-50 overflow-y-auto bg-[#10131f] p-6 text-white">
                <div className="mb-6 flex items-center justify-between"><RD.Title className="text-lg font-extrabold">{s.name}</RD.Title><RD.Close className="grid h-11 w-11 place-items-center rounded-full bg-white/15" aria-label="Close menu"><X size={20} /></RD.Close></div>
                <nav aria-label="Menu"><ul>{[...links, ...more, [me ? "Dashboard" : "Sign in", account] as const].map(([l, to]) => <li key={to}><Link to={to} onClick={() => setOpen(false)} className="block border-b border-white/15 py-3.5 text-2xl font-bold">{l}</Link></li>)}</ul></nav>
                <DarkToggle className="mt-5 bg-white/15 hover:bg-white/25" />
              </RD.Content>
            </RD.Portal>
          </RD.Root>
        </div>
      </header>
      <main id="main" className="flex-1 pb-20"><Outlet /></main>
      <footer className="no-print bg-[#10131f] py-14 text-white dark:bg-rail">
        <div className="wrap grid gap-10 sm:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <p className="flex items-center gap-3 text-xl font-extrabold"><Logo className="h-8" />{s.name}</p>
            <p className="mt-3 max-w-xs text-white/75">{fmtRange(s.startDate, s.endDate)}<br />{s.venueName}, {s.city}</p>
            {isDemo() && <p className="mt-4 max-w-xs text-sm text-white/75">This is a demo with fictional content. Anything you enter stays in this browser.</p>}
          </div>
          <ul className="space-y-2.5 font-semibold">{links.map(([l, to]) => <li key={to}><Link className="hover:underline" to={to}>{l}</Link></li>)}</ul>
          <ul className="space-y-2.5 font-semibold">
            {more.map(([l, to]) => <li key={to}><Link className="hover:underline" to={to}>{l}</Link></li>)}
            <li><a className="hover:underline" href={`mailto:${s.contactEmail}`}>{s.contactEmail}</a></li>
            {site.listed > 1 && <li><a className="hover:underline" href={`${root}/conferences`}>All conferences</a></li>}
            {s.website && <li><a className="hover:underline" href={s.website}>Website</a></li>}
            {s.linkedin && <li><a className="hover:underline" href={s.linkedin}>LinkedIn</a></li>}
          </ul>
        </div>
      </footer>
    </div>
  );
}
export const PageHead = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <div className="wrap pb-10 pt-14 sm:pt-20"><h1 className="h-page">{title}</h1>{children && <div className="mt-4 max-w-2xl text-lg text-muted">{children}</div>}</div>
);
