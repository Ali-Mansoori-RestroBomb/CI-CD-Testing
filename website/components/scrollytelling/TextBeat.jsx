"use client";

import { motion, useScroll, useTransform } from "framer-motion";

/**
 * A single staged text reveal inside a pinned scene.
 *
 * The beat has a 4-point scroll progress window:
 *   range = [inStart, holdStart, holdEnd, outEnd]
 *
 * - inStart  → holdStart : fade-in (opacity 0→1, scale 0.95→1.0, y +20 → 0)
 * - holdStart → holdEnd  : fully visible, completely held
 * - holdEnd  → outEnd    : fade-out (opacity 1→0, scale 1.0→1.04, y 0 → -20)
 *
 * Multiple TextBeats inside one PinnedScene with overlapping or sequential
 * ranges create the multi-act-per-scene feeling that makes scrollytelling
 * different from "video on scroll".
 */

const SIZE_CLASS = {
  huge: "text-5xl sm:text-7xl lg:text-9xl leading-[0.95] tracking-tight",
  large: "text-3xl sm:text-5xl lg:text-7xl leading-[1.05] tracking-tight",
  medium: "text-xl sm:text-2xl lg:text-3xl leading-tight",
};

const POSITION_CLASS = {
  center: "items-center",
  lower: "items-end pb-[12vh]",
  upper: "items-start pt-[16vh]",
};

const TONE_CLASS = {
  primary: "text-text-primary",
  diegetic: "text-amber-300 italic font-medium",
  accent: "text-amber-500",
};

export default function TextBeat({ beat, target }) {
  const { scrollYProgress } = useScroll({
    target,
    offset: ["start end", "end start"],
  });

  const [inStart, holdStart, holdEnd, outEnd] = beat.range;

  const opacity = useTransform(
    scrollYProgress,
    [inStart, holdStart, holdEnd, outEnd],
    [0, 1, 1, 0]
  );
  const y = useTransform(
    scrollYProgress,
    [inStart, holdStart, holdEnd, outEnd],
    [24, 0, 0, -24]
  );
  const scale = useTransform(
    scrollYProgress,
    [inStart, holdStart, holdEnd, outEnd],
    [0.96, 1.0, 1.0, 1.04]
  );

  const isDiegetic = beat.tone === "diegetic";
  const fontClass = isDiegetic ? "font-body" : "font-display uppercase";
  const sizeClass = SIZE_CLASS[beat.size] || SIZE_CLASS.large;
  const positionClass = POSITION_CLASS[beat.position] || POSITION_CLASS.center;
  const toneClass = TONE_CLASS[beat.tone] || TONE_CLASS.primary;

  return (
    <motion.div
      style={{ opacity }}
      className={`absolute inset-0 flex justify-center ${positionClass} pointer-events-none px-6`}
    >
      <motion.p
        style={{ y, scale }}
        className={`${fontClass} ${sizeClass} ${toneClass} text-center max-w-5xl drop-shadow-[0_2px_24px_rgba(0,0,0,0.85)]`}
      >
        {beat.text}
      </motion.p>
    </motion.div>
  );
}
