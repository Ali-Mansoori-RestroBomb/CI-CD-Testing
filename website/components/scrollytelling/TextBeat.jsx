"use client";

import { motion, useScroll, useTransform } from "framer-motion";
import ScrubText from "./ScrubText";

/**
 * A single staged text reveal inside a pinned scene.
 *
 * Each TextBeat owns ONE useScroll subscription against its parent section.
 * The scrollYProgress motion value is then handed down to:
 *   - the scrim (whole-block opacity)
 *   - the wrapper (position-level transforms)
 *   - <ScrubText> (per-character assemble animation, only on hero beats)
 *
 * ── Behaviors ──
 *
 *   HERO (the punch beat of each scene; auto-applied to size:"huge" + position:"center")
 *     Text starts FILLING the viewport (scale ~1.4-1.6×), bright on the video.
 *     Through the in-window it shrinks and migrates from center to lower-third
 *     in concert with the video scrub — text and camera move together.
 *     Uses per-character ScrubText for cinematic letter assembly.
 *     mix-blend-mode: difference for "etched-into-the-video" feel.
 *
 *   STANDARD (everything else)
 *     Lightweight fade + small y-translate + scale. No per-char animation —
 *     keeps motion-value count low so scrolling stays smooth.
 *
 * range: [inStart, holdStart, holdEnd, outEnd] in 0-1 of section scroll
 */

const SIZE_CLASS = {
  huge: "text-6xl sm:text-8xl lg:text-[10rem] leading-[0.92] tracking-tight",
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

/** Is this beat the "hero" of its scene? */
function isHero(beat) {
  return beat.size === "huge" && beat.position === "center" && beat.tone !== "diegetic";
}

export default function TextBeat({ beat, target }) {
  const { scrollYProgress } = useScroll({
    target,
    offset: ["start end", "end start"],
  });

  if (isHero(beat)) {
    return <HeroBeat beat={beat} scrollYProgress={scrollYProgress} />;
  }
  return <StandardBeat beat={beat} scrollYProgress={scrollYProgress} />;
}

/* ────────────────────────────────────────────────────────────── */
/* HERO BEAT                                                        */
/* Starts huge filling viewport; shrinks + migrates to caption.    */
/* Mix-blend-mode: difference so text reads against any video frame.*/
/* ────────────────────────────────────────────────────────────── */

function HeroBeat({ beat, scrollYProgress }) {
  const [inStart, holdStart, holdEnd, outEnd] = beat.range;

  // Scale & translate: text starts at viewport-fill (~1.45×) and shrinks
  // to its base size by holdStart. Mirrors the video's push-in motion.
  const scale = useTransform(
    scrollYProgress,
    [inStart, holdStart, holdEnd, outEnd],
    [1.55, 1.0, 1.0, 0.92]
  );
  // Migrate from screen-center to slightly above lower-third during the in-window.
  const y = useTransform(
    scrollYProgress,
    [inStart, holdStart, holdEnd, outEnd],
    ["0vh", "0vh", "0vh", "-3vh"]
  );

  // Scrim fades in slightly AFTER the text — text appears clean against the
  // video first, then the scrim crystallises as the text settles.
  const scrimOpacity = useTransform(
    scrollYProgress,
    [inStart + (holdStart - inStart) * 0.4, holdStart, holdEnd, outEnd],
    [0, 0.85, 0.85, 0]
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
          style={{
            scale,
            y,
            ...SHADOW_STYLE,
            mixBlendMode: "difference",
            willChange: "transform",
          }}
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

/* ────────────────────────────────────────────────────────────── */
/* STANDARD BEAT                                                    */
/* Light, smooth, low motion-value cost.                            */
/* ────────────────────────────────────────────────────────────── */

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
    [28, 0, 0, -28]
  );
  const scale = useTransform(
    scrollYProgress,
    [inStart, holdStart, holdEnd, outEnd],
    [0.95, 1.0, 1.0, 1.03]
  );

  const scrimOpacity = useTransform(
    scrollYProgress,
    [inStart, inStart + (holdStart - inStart) * 0.4, holdEnd, outEnd],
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
      <motion.div
        style={{ opacity: scrimOpacity }}
        aria-hidden="true"
        className={`absolute inset-0 pointer-events-none ${scrimClass}`}
      />

      <motion.div
        style={{ opacity }}
        className={`absolute inset-0 flex justify-center ${positionClass} pointer-events-none px-6`}
      >
        <motion.p
          style={{ y, scale, ...SHADOW_STYLE, willChange: "transform" }}
          className={`${fontClass} ${sizeClass} ${toneClass} text-center max-w-5xl`}
        >
          {beat.text}
        </motion.p>
      </motion.div>
    </>
  );
}
