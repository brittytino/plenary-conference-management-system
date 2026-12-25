import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useBoot } from "@/lib/api";

interface Widget { render(el: HTMLElement, o: Record<string, unknown>): unknown; reset(id?: unknown): void }

/** The spam check of a public form. Put `box` in the form and send through `send`. */
export function useCaptcha(): { box: ReactNode; send: <T>(run: (extra: { captcha?: string }) => Promise<T>) => Promise<T> } {
  const { captcha } = useBoot();
  const el = useRef<HTMLDivElement>(null), token = useRef(""), id = useRef<unknown>(undefined);
  const [failed, setFailed] = useState(false);
  const script = captcha?.script, name = captcha?.global ?? "", siteKey = captcha?.siteKey;
  const widget = useCallback(() => (window as unknown as Record<string, Widget | undefined>)[name], [name]);
  useEffect(() => {
    if (!script || !el.current) return;
    if (![...document.scripts].some((s) => s.src === script)) document.head.append(Object.assign(document.createElement("script"), { src: script, async: true }));
    const box = el.current, start = Date.now();
    const wait = setInterval(() => {
      if (typeof widget()?.render === "function") {
        clearInterval(wait);
        // Each widget needs a fresh element, also when React mounts the form twice.
        const inner = box.appendChild(document.createElement("div"));
        try {
          id.current = widget()!.render(inner, { sitekey: siteKey, callback: (t: string) => { token.current = t; }, "expired-callback": () => { token.current = ""; } });
        } catch {
          setFailed(true);
        }
      } else if (Date.now() - start > 12_000) { clearInterval(wait); setFailed(true); }
    }, 100);
    return () => { clearInterval(wait); box.replaceChildren(); };
  }, [script, siteKey, widget]);
  return {
    box: captcha && <div><div ref={el} className="min-h-[65px]" />{failed && <p role="alert" className="font-semibold text-bad">The spam check did not load. Reload the page, or allow it in your ad blocker.</p>}</div>,
    send: async (run) => {
      try {
        return await run(captcha ? { captcha: token.current } : {});
      } catch (e) {
        // A token works once, so the next try needs a new one.
        token.current = "";
        try { widget()?.reset(id.current); } catch { /* not loaded */ }
        throw e;
      }
    },
  };
}
