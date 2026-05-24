"use client";

import { motion, useTransform } from "framer-motion";

/**
 * Character-by-character scroll-scrubbed text reveal.
 *
 * Each character fades in (opacity 0 → 1) at its own staggered scroll
 * window, then the whole block fades out together. ONE transform per
 * char (opacity only) — keeps the cinematic letter-assemble feel
 * without the per-char y/rotate/blur transforms that were tanking
 * scroll performance.
 *
 * Receives scrollYProgress from the parent (one shared subscriber).
 */

export default function ScrubText({ text, scrollYProgress, range }) {
  const chars = Array.from(text);
  const [inStart, holdStart, holdEnd, outEnd] = range;
  const inSpan = holdStart - inStart;
  const N = chars.filter((c) => c !== " ").length || 1;
  const charDuration = inSpan * 0.6;
  const staggerSpan = inSpan - charDuration;

  const wrapperOpacity = useTransform(
    scrollYProgress,
    [holdEnd, outEnd],
    [1, 0]
  );

  let visibleIdx = 0;
  return (
    <motion.span
      style={{ opacity: wrapperOpacity, display: "inline-block" }}
    >
      {chars.map((char, i) => {
        if (char === " ") {
          return (
            <span key={i} aria-hidden="true">
              &nbsp;
            </span>
          );
        }
        const idx = visibleIdx++;
        const charStart = inStart + (idx / N) * staggerSpan;
        const charEnd = charStart + charDuration;
        return (
          <ScrubChar
            key={i}
            char={char}
            scrollYProgress={scrollYProgress}
            charStart={charStart}
            charEnd={charEnd}
          />
        );
      })}
    </motion.span>
  );
}

function ScrubChar({ char, scrollYProgress, charStart, charEnd }) {
  // ONE motion value per char. Opacity only. Letters appear in stagger
  // — visually still reads as "letters assembling" but at a fraction
  // of the per-frame cost of opacity + y + rotate + blur.
  const opacity = useTransform(scrollYProgress, [charStart, charEnd], [0, 1]);
  return (
    <motion.span
      style={{ opacity, display: "inline-block" }}
    >
      {char}
    </motion.span>
  );
}
