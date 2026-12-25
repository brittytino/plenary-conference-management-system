import { root } from "@/lib/root";
import type { Settings } from "@shared/schema";
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

const Scene = lazy(() => import("./Scene"));

/** Falls back to the still image if WebGL fails for any reason. */
class Guard extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}
const canRender = () => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  try { return Boolean(document.createElement("canvas").getContext("webgl2")); } catch { return false; }
};
export function Hero3D({ theme, image = `${root}/shapes/hero-${theme}.webp` }: { theme: Settings["theme"]; image?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(true);
  const [live] = useState(canRender);
  useEffect(() => {
    const o = new IntersectionObserver(([e]) => setActive(e!.isIntersecting));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  const still = <img src={image} alt="" className="h-full w-full object-contain" />;
  return <div ref={box} className="h-full w-full" aria-hidden>{live ? <Guard fallback={still}><Suspense fallback={null}><Scene theme={theme} active={active} /></Suspense></Guard> : still}</div>;
}
