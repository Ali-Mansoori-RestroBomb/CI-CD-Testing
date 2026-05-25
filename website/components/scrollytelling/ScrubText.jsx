"use client";

import { motion, useTransform, useMotionTemplate } from "framer-motion";

/**
 * Scroll-scrubbed text reveal using a single clip-path sweep.
 *
 * Visual effect: text is revealed left-to-right with a smooth wipe (looks
 * like letters appearing in sequence). Implementation cost: ONE motion
 * value for the reveal + ONE for the fade-out wrapper. Was previously N
 * motion values per character (one per letter); for a 50-char phrase that
 * was 50 motion values per beat × N beats per scene = 100s per scene.
 *
 * Trade-off vs per-char: slightly less "physical letter" feel (no per-letter
 * y-translate or rotation), but smooth at any scroll speed on any hardware.
 *
 * Receives scrollYProgress from the parent (one shared subscriber per scene).
 */
export default function ScrubText({ text, scrollYProgress, range }) {
  const [inStart, holdStart, holdEnd, outEnd] = range;

  // Sweep from full hidden (inset 100% on the right) to fully visible (0%)
  // across the in-window. Just one transform driving clip-path.
  const revealPct = useTransform(
    scrollYProgress,
    [inStart, holdStart],
    [100, 0]
  );
  const clipPath = useMotionTemplate`inset(0 ${revealPct}% 0 0)`;

  // Whole-block fade for the out-window.
  const wrapperOpacity = useTransform(
    scrollYProgress,
    [holdEnd, outEnd],
    [1, 0]
  );

  return (
    <motion.span
      style={{
        opacity: wrapperOpacity,
        clipPath,
        WebkitClipPath: clipPath,
        display: "inline-block",
        willChange: "clip-path, opacity",
      }}
    >
      {text}
    </motion.span>
  );
}
