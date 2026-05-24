"use client";

import { motion, useScroll, useTransform } from "framer-motion";

/**
 * A single staged text reveal inside a pinned scene.
 *
 * The beat has a 4-point scroll progress window:
 *   range = [inStart, holdStart, holdEnd, outEnd]
 *
 * - inStart  → holdStart : fade-in (opacity 0→1, scale 0.95→1.0, y +24 → 0)
 * - holdStart → holdEnd  : fully visible, completely held
 * - holdEnd  → outEnd    : fade-out (opacity 1→0, scale 1.0→1.04, y 0 → -24)
 *
 * A position-aware gradient scrim fades in WITH the text so the copy stays
 * readable over any frame of the underlying video.
 */

const SIZE_CLASS = {
  huge: "text-5xl sm:text-7xl lg:text-[8.5rem] leading-[0.92] tracking-tight",
  large: "text-3xl sm:text-5xl lg:text-7xl leading-[1.02] tracking-tight",
  medium: "text-xl sm:text-2xl lg:text-3xl leading-tight",
};

const POSITION_CLASS = {
  center: "items-center",
  lower: "items-end pb-[14vh] sm:pb-[16vh]",
  upper: "items-start pt-[14vh] sm:pt-[16vh]",
};

const TONE_CLASS = {
  primary: "text-white",
  diegetic: "text-amber-200 italic font-medium",
  accent: "text-amber-400",
};

// Per-position gradient scrim — covers ~45% of viewport, fades to transparent
// toward the opposite edge. Strong dark color so any video frame underneath
// becomes near-black at the text position.
const SCRIM_CLASS = {
  center:
    "bg-[radial-gradient(ellipse_60%_40%_at_center,rgba(0,0,0,0.78)_0%,rgba(0,0,0,0.55)_45%,rgba(0,0,0,0)_85%)]",
  lower:
    "bg-[linear-gradient(to_top,rgba(0,0,0,0.92)_0%,rgba(0,0,0,0.78)_18%,rgba(0,0,0,0.55)_36%,rgba(0,0,0,0.18)_55%,rgba(0,0,0,0)_75%)]",
  upper:
    "bg-[linear-gradient(to_bottom,rgba(0,0,0,0.92)_0%,rgba(0,0,0,0.78)_18%,rgba(0,0,0,0.55)_36%,rgba(0,0,0,0.18)_55%,rgba(0,0,0,0)_75%)]",
};

// Multi-layer shadow stack for depth + readability on bright frames.
// Outer ring blurs to a true black halo; inner ring crispens edges.
const SHADOW_STYLE = {
  textShadow:
    "0 1px 0 rgba(0,0,0,0.95), 0 2px 8px rgba(0,0,0,0.92), 0 4px 28px rgba(0,0,0,0.85), 0 0 80px rgba(0,0,0,0.65)",
  WebkitTextStroke: "0.5px rgba(0,0,0,0.4)",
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
  const scrimClass = SCRIM_CLASS[beat.position] || SCRIM_CLASS.center;

  return (
    <>
      {/* Scrim — fades in/out with the beat, contains the text */}
      <motion.div
        style={{ opacity }}
        aria-hidden="true"
        className={`absolute inset-0 pointer-events-none ${scrimClass}`}
      />

      {/* Text — positioned per `position`, scaled + translated per scroll */}
      <motion.div
        style={{ opacity }}
        className={`absolute inset-0 flex justify-center ${positionClass} pointer-events-none px-6`}
      >
        <motion.p
          style={{ y, scale, ...SHADOW_STYLE }}
          className={`${fontClass} ${sizeClass} ${toneClass} text-center max-w-5xl`}
        >
          {beat.text}
        </motion.p>
      </motion.div>
    </>
  );
}
