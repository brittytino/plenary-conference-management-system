import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/util";

/** Leans toward the pointer in 3D. Touch and reduced-motion users get a flat card. */
export function Tilt({ children, className }: { children: ReactNode; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={el}
      className={cn("transition-transform duration-300 ease-out [transform-style:preserve-3d]", className)}
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const r = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        el.current!.style.transform = `perspective(900px) rotateX(${-y * 7}deg) rotateY(${x * 7}deg)`;
      }}
      onPointerLeave={() => { el.current!.style.transform = ""; }}
    >{children}</div>
  );
}
