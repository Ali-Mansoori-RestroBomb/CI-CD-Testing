"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Animated scene counter pinned in the bottom-left of the viewport.
 *
 * Uses ONE IntersectionObserver watching all 8 `#scene-NN` sections —
 * fires only when a scene enters/leaves the viewport (a few times per scroll
 * session). Previously this subscribed to scrollYProgress and ran a callback
 * on every Lenis frame (60 calls/sec while scrolling) just to compute which
 * scene was active. The Observer-based version is essentially free per frame.
 *
 * The opacity fade-out before the finale is now a plain CSS transition
 * triggered by `data-visible="false"` on the wrapper.
 */
const TOTAL_SCENES = 8;

export default function SceneCounter() {
  const [active, setActive] = useState(1);
  const [hidden, setHidden] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Active scene: watch the 8 PinnedScene sections; whichever is most in
    // view wins. Threshold 0.4 means "scene fills at least 40% of viewport".
    const sceneEls = Array.from({ length: TOTAL_SCENES }, (_, i) =>
      document.getElementById(`scene-${String(i + 1).padStart(2, "0")}`)
    ).filter(Boolean);

    let currentRatios = new Array(sceneEls.length).fill(0);

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const idx = sceneEls.indexOf(entry.target);
          if (idx === -1) return;
          currentRatios[idx] = entry.intersectionRatio;
        });
        // Pick the scene with the highest current intersection ratio.
        let best = 0;
        let bestRatio = 0;
        currentRatios.forEach((r, i) => {
          if (r > bestRatio) {
            bestRatio = r;
            best = i;
          }
        });
        if (bestRatio > 0) setActive(best + 1);
      },
      {
        threshold: [0, 0.2, 0.4, 0.6, 0.8, 1.0],
      }
    );
    sceneEls.forEach((el) => observer.observe(el));

    // Hide once user is near the finale — watch the finale section's top.
    const finale = document.getElementById("finale");
    let finaleObserver;
    if (finale) {
      finaleObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((e) => setHidden(e.isIntersecting));
        },
        { rootMargin: "0px 0px -20% 0px" }
      );
      finaleObserver.observe(finale);
    }

    return () => {
      observer.disconnect();
      finaleObserver?.disconnect();
    };
  }, []);

  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-visible={!hidden}
      className="fixed bottom-6 left-6 z-[70] pointer-events-none flex items-baseline gap-1 select-none transition-opacity duration-300 data-[visible=true]:opacity-100 data-[visible=false]:opacity-0"
    >
      <span
        key={active}
        className="font-display text-4xl lg:text-5xl text-white leading-none tabular-nums animate-fade-up"
        style={{
          textShadow: "0 1px 0 rgba(0,0,0,0.95), 0 2px 16px rgba(0,0,0,0.9)",
        }}
      >
        {String(active).padStart(2, "0")}
      </span>
      <span
        className="font-display text-sm lg:text-base text-white/60 leading-none tabular-nums"
        style={{ textShadow: "0 1px 0 rgba(0,0,0,0.85)" }}
      >
        / {String(TOTAL_SCENES).padStart(2, "0")}
      </span>
    </div>
  );
}
