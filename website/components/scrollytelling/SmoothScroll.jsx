"use client";

import { useEffect } from "react";
import Lenis from "lenis";

/**
 * Momentum-smoothed scroll via Lenis. Runs only while the user is actively
 * scrolling — the RAF loop starts on the first scroll input and stops a
 * short delay after motion settles. Saves a continuous RAF tick when the
 * page is idle (which is most of the time).
 *
 * Respects prefers-reduced-motion: not mounted if the user has reduced
 * motion enabled.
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
    let running = false;
    let idleTimer;

    function tick(time) {
      lenis.raf(time);
      rafId = requestAnimationFrame(tick);
    }

    function start() {
      if (running) return;
      running = true;
      rafId = requestAnimationFrame(tick);
    }

    function stop() {
      if (!running) return;
      running = false;
      cancelAnimationFrame(rafId);
    }

    function pingActivity() {
      start();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(stop, 220); // 220ms after last input
    }

    lenis.on("scroll", pingActivity);
    // Also start on direct input events so the first scroll feels instant.
    window.addEventListener("wheel", pingActivity, { passive: true });
    window.addEventListener("touchstart", pingActivity, { passive: true });
    window.addEventListener("touchmove", pingActivity, { passive: true });
    window.addEventListener("keydown", (e) => {
      if (
        ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "].includes(e.key)
      ) {
        pingActivity();
      }
    });

    return () => {
      stop();
      clearTimeout(idleTimer);
      lenis.destroy();
    };
  }, []);

  return null;
}
