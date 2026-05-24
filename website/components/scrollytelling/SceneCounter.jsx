"use client";

import { motion, useScroll, useTransform, useMotionValueEvent } from "framer-motion";
import { useState } from "react";

/**
 * Animated scene counter pinned in the bottom-left of the viewport.
 *
 * Reads global scroll progress, computes which scene we're currently inside,
 * and renders that number as a big condensed glyph ("03") next to the total
 * scene count ("/ 08"). Updates with a tiny scale + opacity beat when the
 * scene changes — gives users a sense of progress through the story.
 *
 * sceneRanges: array of [startProgress, endProgress] pairs in document scroll.
 * Roughly: 8 scenes + smash-cut + finale ≈ 11 sections, but we only count
 * the 8 cinematic scenes for the counter.
 */
const TOTAL_SCENES = 8;

export default function SceneCounter() {
  const { scrollYProgress } = useScroll();
  const [active, setActive] = useState(1);

  // Approximate mapping: home page is roughly
  //   [0]  start
  //   ~[0.04] Nav
  //   [0.04 .. 0.78] 8 video/still scenes (each ~0.0925 of page)
  //   [0.78 .. 0.83] smash-cut
  //   [0.83 .. 1.0]  finale + crawlable + footer
  //
  // We bucket scrollYProgress 0.04 .. 0.78 into 8 buckets.
  useMotionValueEvent(scrollYProgress, "change", (latest) => {
    if (latest < 0.04) {
      setActive(1);
    } else if (latest > 0.78) {
      setActive(TOTAL_SCENES);
    } else {
      const bucket = Math.floor(((latest - 0.04) / (0.78 - 0.04)) * TOTAL_SCENES);
      setActive(Math.min(TOTAL_SCENES, Math.max(1, bucket + 1)));
    }
  });

  // Hide once user reaches the finale (don't compete with the form)
  const opacity = useTransform(scrollYProgress, [0.82, 0.88], [1, 0]);

  return (
    <motion.div
      style={{ opacity }}
      aria-hidden="true"
      className="fixed bottom-6 left-6 z-[70] pointer-events-none flex items-baseline gap-1 select-none"
    >
      <motion.span
        key={active}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        className="font-display text-4xl lg:text-5xl text-white leading-none tabular-nums"
        style={{
          textShadow: "0 1px 0 rgba(0,0,0,0.95), 0 2px 16px rgba(0,0,0,0.9)",
        }}
      >
        {String(active).padStart(2, "0")}
      </motion.span>
      <span
        className="font-display text-sm lg:text-base text-white/60 leading-none tabular-nums"
        style={{ textShadow: "0 1px 0 rgba(0,0,0,0.85)" }}
      >
        / {String(TOTAL_SCENES).padStart(2, "0")}
      </span>
    </motion.div>
  );
}
