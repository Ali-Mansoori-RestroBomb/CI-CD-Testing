"use client";

import { motion, useTransform } from "framer-motion";

/**
 * A single staged text reveal inside a pinned scene.
 *
 * Receives scrollYProgress from the parent PinnedScene (one shared subscriber
 * per scene, not one per beat). Animation is a whole-block fade + small
 * y-translate + scale — no per-character animation, no mix-blend-mode,
 * no filter. Cheap to render, smooth at 60fps even on mid-tier Android.
 *
 * range: [inStart, holdStart, holdEnd, outEnd] in 0-1 of section scroll
 */

const SIZE_CLASS = {
  huge: "text-5xl sm:text-7xl lg:text-9xl leading-[0.95] tracking-tight",
  large: "text-3xl sm:text-5xl lg:text-7xl leading-[1.05] tracking-tight",
  medium: "text-xl sm:text-2xl lg:text-3xl leading-tight",
};

const POSITION_CLASS = {
  center: "items-center",
  lower: "items-end pb-[12vh] sm:pb-[14vh]",
  upper: "items-start pt-[12vh] sm:pt-[14vh]",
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
    "0 1px 0 rgba(0,0,0,0.95), 0 2px 8px rgba(0,0,0,0.92), 0 4px 28px rgba(0,0,0,0.85)",
};

export default function TextBeat({ beat, scrollYProgress }) {
  const [inStart, holdStart, holdEnd, outEnd] = beat.range;

  const opacity = useTransform(
    scrollYProgress,
    [inStart, holdStart, holdEnd, outEnd],
    [0, 1, 1, 0]
  );
  const y = useTransform(
    scrollYProgress,
    [inStart, holdStart, holdEnd, outEnd],
    [24, 0, 0, -16]
  );

  const isDiegetic = beat.tone === "diegetic";
  const fontClass = isDiegetic ? "font-body" : "font-display uppercase";
  const sizeClass = SIZE_CLASS[beat.size] || SIZE_CLASS.large;
  const positionClass = POSITION_CLASS[beat.position] || POSITION_CLASS.center;
  const toneClass = TONE_CLASS[beat.tone] || TONE_CLASS.primary;
  const scrimClass = SCRIM_CLASS[beat.position] || SCRIM_CLASS.center;

  return (
    <>
      {/* Scrim fades together with the text — single shared opacity value */}
      <motion.div
        style={{ opacity }}
        aria-hidden="true"
        className={`absolute inset-0 pointer-events-none ${scrimClass}`}
      />

      <motion.div
        style={{ opacity }}
        className={`absolute inset-0 flex justify-center ${positionClass} pointer-events-none px-6`}
      >
        <motion.p
          style={{ y, ...SHADOW_STYLE, willChange: "transform" }}
          className={`${fontClass} ${sizeClass} ${toneClass} text-center max-w-5xl`}
        >
          {beat.text}
        </motion.p>
      </motion.div>
    </>
  );
}
