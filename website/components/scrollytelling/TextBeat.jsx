"use client";

import { motion, useTransform } from "framer-motion";
import ScrubText from "./ScrubText";

/**
 * A single staged text reveal inside a pinned scene.
 *
 * Two behaviors:
 *
 *   HERO BEAT  (size:"huge" + position:"center" + tone:"primary")
 *     - Text starts at ~1.4× scale, shrinks down to base size as scroll
 *       progresses — Apple's "title becomes caption" landing.
 *     - Letters assemble with stagger via ScrubText (1 motion value/char).
 *     - Scrim fades in AFTER text lands, so text reads clean against
 *       video first, then crystallises.
 *
 *   STANDARD BEAT  (everything else)
 *     - Whole-block fade + small y-translate. No per-char animation.
 *     - Lightweight; ~3 motion values total.
 *
 * Receives scrollYProgress from parent PinnedScene (one shared subscriber).
 */

const SIZE_CLASS = {
  huge: "text-6xl sm:text-8xl lg:text-[9rem] leading-[0.94] tracking-tight",
  large: "text-3xl sm:text-5xl lg:text-7xl leading-[1.02] tracking-tight",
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
    "0 1px 0 rgba(0,0,0,0.95), 0 2px 8px rgba(0,0,0,0.92), 0 4px 28px rgba(0,0,0,0.85), 0 0 80px rgba(0,0,0,0.6)",
};

function isHero(beat) {
  return beat.size === "huge" && beat.position === "center" && beat.tone !== "diegetic";
}

export default function TextBeat({ beat, scrollYProgress }) {
  if (isHero(beat)) {
    return <HeroBeat beat={beat} scrollYProgress={scrollYProgress} />;
  }
  return <StandardBeat beat={beat} scrollYProgress={scrollYProgress} />;
}

/* ── HERO BEAT ── */

function HeroBeat({ beat, scrollYProgress }) {
  const [inStart, holdStart, holdEnd, outEnd] = beat.range;

  // Scale: start big (filling viewport), shrink to base size by holdStart.
  // Just one transform on the parent <p>, very cheap.
  const scale = useTransform(
    scrollYProgress,
    [inStart, holdStart, holdEnd, outEnd],
    [1.45, 1.0, 1.0, 0.94]
  );

  // Scrim fades in slightly AFTER the text has begun assembling — so the
  // first letters appear clean over the video before the scrim crystallises.
  const scrimOpacity = useTransform(
    scrollYProgress,
    [inStart + (holdStart - inStart) * 0.4, holdStart, holdEnd, outEnd],
    [0, 0.92, 0.92, 0]
  );

  return (
    <>
      <motion.div
        style={{ opacity: scrimOpacity }}
        aria-hidden="true"
        className={`absolute inset-0 pointer-events-none ${SCRIM_CLASS.center}`}
      />

      <div className="absolute inset-0 flex justify-center items-center pointer-events-none px-6">
        <motion.p
          style={{ scale, ...SHADOW_STYLE, willChange: "transform" }}
          className={`font-display uppercase ${SIZE_CLASS[beat.size]} ${TONE_CLASS[beat.tone]} text-center max-w-5xl`}
        >
          <ScrubText
            text={beat.text}
            scrollYProgress={scrollYProgress}
            range={beat.range}
          />
        </motion.p>
      </div>
    </>
  );
}

/* ── STANDARD BEAT ── */

function StandardBeat({ beat, scrollYProgress }) {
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
