"use client";

import { useEffect } from "react";
import Lenis from "lenis";

/** Lenis smooth scrolling, disabled for reduced-motion users. */
export function SmoothScroll() {
  useEffect(() => {
    // Native touch scrolling is smoother and more battery-friendly on phones.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(max-width: 767px)").matches) return;
    const lenis = new Lenis({ duration: 0.9, smoothWheel: true, touchMultiplier: 1.2 });
    let frame = 0;
    const raf = (time: number) => {
      lenis.raf(time);
      frame = requestAnimationFrame(raf);
    };
    frame = requestAnimationFrame(raf);
    return () => {
      cancelAnimationFrame(frame);
      lenis.destroy();
    };
  }, []);
  return null;
}
