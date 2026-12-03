"use client";
import { useEffect, useRef, useState } from "react";

/**
 * 0 to 1 as the element travels from `from` (fraction of viewport height its
 * top starts at) to `to`. Returns 1 for readers who prefer reduced motion.
 */
export function useScrollProgress<T extends HTMLElement>(from = 1, to = 0.3) {
  const ref = useRef<T>(null);
  const [p, setP] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setP(1);
      return;
    }
    let raf = 0;
    const calc = () => {
      raf = 0;
      const el = ref.current;
      if (!el) return;
      const vh = window.innerHeight;
      const top = el.getBoundingClientRect().top;
      const v = (vh * from - top) / (vh * (from - to));
      setP(Math.min(1, Math.max(0, v)));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(calc);
    };
    calc();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [from, to]);
  return [ref, p] as const;
}
