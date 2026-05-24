"use client";

import { motion, useTransform } from "framer-motion";

/**
 * Character-by-character scroll-scrubbed text reveal.
 *
 * As scrollYProgress moves through the beat's range, each character
 * "assembles" into position from a slightly randomized scatter — fall-in
 * from a small y/x/rotate offset, staggered left-to-right so the eye reads
 * the word taking shape. Spaces stay un-animated to preserve word breaks.
 *
 * Layout pattern (within range = [inStart, holdStart, holdEnd, outEnd]):
 *
 *   inStart .. holdStart  : letters scrub into place, staggered
 *                            char i begins at: inStart + (i / N) * (holdStart - inStart) * 0.5
 *                            char i finishes at: charStart + (holdStart - inStart) * 0.5
 *                            (so the last letter snaps in right at holdStart)
 *   holdStart .. holdEnd  : full word held
 *   holdEnd  .. outEnd    : whole-block opacity fade-out (chars don't re-scatter)
 *
 * Seeded scatter (so the layout is stable across renders & SSR):
 *   y     ∈ [-22, +22]
 *   x     ∈ [-10, +10]
 *   rotZ  ∈ [-9°, +9°]
 *
 * The component expects `scrollYProgress` from the PARENT's useScroll —
 * sharing one scroll subscriber across the whole beat avoids spawning
 * hundreds of duplicate scroll listeners.
 */

// Deterministic pseudo-random — same input always → same output.
// Used so the scatter pattern is identical between SSR hydration and CSR.
function seeded(n) {
  const x = Math.sin(n * 12345.6789) * 43758.5453;
  return x - Math.floor(x);
}

export default function ScrubText({ text, scrollYProgress, range }) {
  const chars = Array.from(text);
  const [inStart, holdStart, holdEnd, outEnd] = range;
  const inSpan = holdStart - inStart;
  const N = chars.filter((c) => c !== " ").length || 1;
  const charDuration = inSpan * 0.55; // each char takes 55% of the in-window
  const staggerSpan = inSpan - charDuration; // remaining window is the stagger distance

  // Whole-block fade-out — one motion value, not N of them
  const wrapperOpacity = useTransform(
    scrollYProgress,
    [holdEnd, outEnd],
    [1, 0]
  );

  let visibleIdx = 0;
  return (
    <motion.span
      style={{ opacity: wrapperOpacity, display: "inline-block" }}
      className="will-change-[opacity]"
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

        // Stable scatter via the character's index as seed
        const startY = (seeded(idx * 3 + 1) - 0.5) * 44;
        const startX = (seeded(idx * 3 + 2) - 0.5) * 20;
        const startRotate = (seeded(idx * 3 + 3) - 0.5) * 18;

        return (
          <ScrubChar
            key={i}
            char={char}
            scrollYProgress={scrollYProgress}
            charStart={charStart}
            charEnd={charEnd}
            startY={startY}
            startX={startX}
            startRotate={startRotate}
          />
        );
      })}
    </motion.span>
  );
}

function ScrubChar({
  char,
  scrollYProgress,
  charStart,
  charEnd,
  startY,
  startX,
  startRotate,
}) {
  // Three transforms per char (was five). Dropped the per-char blur filter —
  // filter triggers paint not composite, was the biggest scrub cost. Dropped
  // x (subtle, costly). Kept opacity + y + rotate for the "letters falling
  // into place" feel.
  const opacity = useTransform(scrollYProgress, [charStart, charEnd], [0, 1]);
  const y = useTransform(scrollYProgress, [charStart, charEnd], [startY, 0]);
  const rotate = useTransform(
    scrollYProgress,
    [charStart, charEnd],
    [startRotate, 0]
  );

  return (
    <motion.span
      style={{
        opacity,
        y,
        rotate,
        display: "inline-block",
        willChange: "transform, opacity",
      }}
    >
      {char}
    </motion.span>
  );
}
