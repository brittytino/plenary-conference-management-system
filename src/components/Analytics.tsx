import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useBoot } from "@/lib/api";
import { base } from "@/lib/base";

type Win = Window & { dataLayer?: unknown[]; umami?: { track(f: (p: object) => object): void } };
const PRIVATE = /^\/(dashboard|reset|signin|verify)\b/;

/** Counts visits to public pages, with whatever the administrators set up. Addresses are sent without their query and hash. */
export function Analytics() {
  const { analytics } = useBoot();
  const { pathname } = useLocation();
  const key = JSON.stringify(analytics);
  useEffect(() => {
    if (PRIVATE.test(pathname)) return;
    const w = window as Win, path = base + pathname, url = location.origin + path;
    const timers: ReturnType<typeof setInterval>[] = [];
    for (const a of JSON.parse(key) as typeof analytics) {
      if (a.id === "google-analytics" && !w.dataLayer) {
        const g = gtag(w);
        g("consent", "default", { analytics_storage: "denied", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
        g("js", new Date());
        g("config", a.key, { send_page_view: false });
      }
      if (a.src && ![...document.scripts].some((s) => s.dataset.plugin === a.id)) {
        const s = Object.assign(document.createElement("script"), { src: a.src, async: true });
        for (const [k, v] of Object.entries({ ...a.attributes, "data-plugin": a.id })) s.setAttribute(k, v);
        document.head.append(s);
      }
      if (a.id === "plausible" && a.endpoint) void fetch(a.endpoint, { method: "POST", headers: { "Content-Type": "text/plain" }, keepalive: true, credentials: "omit", body: JSON.stringify({ n: "pageview", d: a.key, u: url, r: document.referrer || null }) }).catch(() => undefined);
      else if (a.id === "google-analytics") { const g = gtag(w); g("set", { page_location: url }); g("event", "page_view", { page_location: url, page_title: document.title }); }
      else if (a.id === "umami") {
        let tries = 0;
        const t = setInterval(() => { if (w.umami) w.umami.track((p) => ({ ...p, url: path })); if (w.umami || ++tries > 50) clearInterval(t); }, 200);
        timers.push(t);
      }
    }
    dispatchEvent(new CustomEvent("plenary:page", { detail: { url } }));
    return () => timers.forEach(clearInterval);
  }, [pathname, key]);
  return null;
}
/** Google reads the `arguments` object itself, so this cannot be an arrow function. */
function gtag(w: Win) {
  w.dataLayer ??= [];
  // eslint-disable-next-line prefer-rest-params
  return function (..._args: unknown[]) { w.dataLayer!.push(arguments); };
}
