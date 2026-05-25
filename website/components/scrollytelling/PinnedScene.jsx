"use client";

import { useRef } from "react";
import { useScroll } from "framer-motion";
import AmbientBackdrop from "./AmbientBackdrop";
import ParticleLayer from "./ParticleLayer";
import SceneStill from "./SceneStill";
import SceneArt from "./SceneArt";
import TextBeat from "./TextBeat";
import ChapterMarker from "./ChapterMarker";

/**
 * Pinned-section shell. 200vh outer with a 100vh sticky stage inside.
 *
 * Composition (bottom → top of the z-stack):
 *   1. Static AmbientBackdrop  — one-time blurred-image paint, no scroll sub
 *   2. ChapterMarker           — "Before"/"After" label, fades on scroll
 *   3. Foreground 9:16 frame   — Ken Burns image (SceneStill)
 *   4. ParticleLayer           — rain / steam / dust / lamp-flicker CSS
 *   5. SceneArt                — scene-specific decorative SVG motif, scroll-driven
 *   6. TextBeat[]              — staged text reveals
 *
 * ── Perf principles ──
 * - ONE useScroll subscription per scene; passed down as a prop.
 * - No videos, no WebCodecs, no dampened scrub, no mix-blend-mode.
 * - All animations: transform + opacity + stroke-dashoffset (composited).
 */
export default function PinnedScene({ scene }) {
  const sectionRef = useRef(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start end", "end start"],
  });
  const beats = scene.beats || [];

  return (
    <section
      id={`scene-${scene.id}`}
      ref={sectionRef}
      className="relative h-[200vh] bg-surface-base scene-section"
    >
      <h2 className="sr-only">{scene.narrative}</h2>

      <div className="sticky top-0 h-screen w-full overflow-hidden bg-black">
        <AmbientBackdrop chapter={scene.chapter} />

        {scene.chapter && (
          <ChapterMarker
            label={scene.chapter}
            scrollYProgress={scrollYProgress}
          />
        )}

        {/* Foreground 9:16 frame */}
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative aspect-[9/16] h-full max-h-[100vh] w-auto bg-black overflow-hidden lg:rounded-sm">
            <SceneStill
              src={scene.image}
              alt={scene.narrative}
              scrollYProgress={scrollYProgress}
              direction={scene.kenBurns || "in"}
            />
          </div>
        </div>

        {scene.particles && (
          <ParticleLayer
            type={scene.particles}
            scrollYProgress={scrollYProgress}
          />
        )}

        {scene.art && (
          <SceneArt type={scene.art} scrollYProgress={scrollYProgress} />
        )}

        {beats.map((beat, i) => (
          <TextBeat key={i} beat={beat} scrollYProgress={scrollYProgress} />
        ))}
      </div>
    </section>
  );
}
