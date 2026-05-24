"use client";

import { useEffect } from "react";
import Lenis from "lenis";

/**
 * Mounts Lenis momentum-smoothed scroll site-wide.
 *
 * Lenis runs a single RAF loop that interpolates window.scrollY toward the
 * native scroll target, giving every scroll-linked animation (Framer Motion
 * useScroll, the scroll-scrubbed videos, the gradient scrims, the progress
 * rail) a much smoother input signal — fewer jagged steps, no janky frame
 * skips on trackpad flicks.
 *
 * Respects prefers-reduced-motion: if the user has reduced motion enabled,
 * Lenis is not mounted and native scroll is used.
 */
export default function SmoothScroll() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const lenis = new Lenis({
      lerp: 0.18,
      duration: 0.8,
      smoothWheel: true,
      wheelMultiplier: 1.0,
      touchMultiplier: 1.4,
      syncTouch: false,
    });

    let rafId;
    function raf(time) {
      lenis.raf(time);
      rafId = requestAnimationFrame(raf);
    }
    rafId = requestAnimationFrame(raf);

    return () => {
      cancelAnimationFrame(rafId);
      lenis.destroy();
    };
  }, []);

  return null;
}
