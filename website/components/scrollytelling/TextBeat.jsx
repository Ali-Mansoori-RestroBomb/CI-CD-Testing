"use client";

import { motion, useScroll, useTransform } from "framer-motion";
import ScrubText from "./ScrubText";

/**
 * A single staged text reveal inside a pinned scene.
 *
 * Each TextBeat owns ONE useScroll subscription against its parent section.
 * The scrollYProgress motion value is then handed down to:
 *   - the scrim (whole-block opacity)
 *   - the wrapper (position-level y + scale)
 *   - <ScrubText> (per-character assemble animation)
 *
 * range: [inStart, holdStart, holdEnd, outEnd] in 0-1 of section scroll
 *   inStart  → holdStart : per-char scrub-in (handled by ScrubText)
 *   holdStart → holdEnd  : fully visible
 *   holdEnd  → outEnd    : whole-block fade-out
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

const SCRIM_CLASS = {
  center:
    "bg-[radial-gradient(ellipse_60%_40%_at_center,rgba(0,0,0,0.78)_0%,rgba(0,0,0,0.55)_45%,rgba(0,0,0,0)_85%)]",
  lower:
    "bg-[linear-gradient(to_top,rgba(0,0,0,0.92)_0%,rgba(0,0,0,0.78)_18%,rgba(0,0,0,0.55)_36%,rgba(0,0,0,0.18)_55%,rgba(0,0,0,0)_75%)]",
  upper:
    "bg-[linear-gradient(to_bottom,rgba(0,0,0,0.92)_0%,rgba(0,0,0,0.78)_18%,rgba(0,0,0,0.55)_36%,rgba(0,0,0,0.18)_55%,rgba(0,0,0,0)_75%)]",
};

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

  // Scrim fades in at the very start of the beat's visible window and
  // fades out with the wrapper — visually independent of per-char timing.
  const scrimOpacity = useTransform(
    scrollYProgress,
    [inStart, inStart + (holdStart - inStart) * 0.25, holdEnd, outEnd],
    [0, 1, 1, 0]
  );

  const isDiegetic = beat.tone === "diegetic";
  const fontClass = isDiegetic ? "font-body" : "font-display uppercase";
  const sizeClass = SIZE_CLASS[beat.size] || SIZE_CLASS.large;
  const positionClass = POSITION_CLASS[beat.position] || POSITION_CLASS.center;
  const toneClass = TONE_CLASS[beat.tone] || TONE_CLASS.primary;
  const scrimClass = SCRIM_CLASS[beat.position] || SCRIM_CLASS.center;

  return (
    <>
      {/* Scrim — fades in/out independent of per-char animation */}
      <motion.div
        style={{ opacity: scrimOpacity }}
        aria-hidden="true"
        className={`absolute inset-0 pointer-events-none ${scrimClass}`}
      />

      {/* Text — per-character scrub-assembled via ScrubText */}
      <div
        className={`absolute inset-0 flex justify-center ${positionClass} pointer-events-none px-6`}
      >
        <p
          style={SHADOW_STYLE}
          className={`${fontClass} ${sizeClass} ${toneClass} text-center max-w-5xl`}
        >
          <ScrubText
            text={beat.text}
            scrollYProgress={scrollYProgress}
            range={beat.range}
          />
        </p>
      </div>
    </>
  );
}
