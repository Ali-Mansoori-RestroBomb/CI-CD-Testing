"use client";

import { useRef } from "react";
import { useScroll } from "framer-motion";
import AmbientBackdrop from "./AmbientBackdrop";
import ParticleLayer from "./ParticleLayer";
import SceneVideo from "./SceneVideo";
import SceneStill from "./SceneStill";
import TextBeat from "./TextBeat";
import ChapterMarker from "./ChapterMarker";

/**
 * Pinned-section shell. 200vh outer with a 100vh sticky stage inside.
 *
 * ── Perf principles baked in ──
 *
 * 1. ONE useScroll subscription at this level. The resulting MotionValue is
 *    passed down to every child (TextBeats, SceneVideo, etc.) as a prop, so
 *    a 4-beat scene runs on 1 scroll subscriber, not 8+.
 *
 * 2. No AmbientBackdrop. The blurred video/image extension was the largest
 *    paint cost per scene (blur-2xl + saturate-50 + scale-110 = 3 stacked
 *    filters re-applied every scroll frame). The 9:16 frame stands alone
 *    against the black `bg-surface-base`.
 *
 * 3. Section height dropped from 300vh → 200vh. Less scroll distance to
 *    interpolate per scene = less per-frame work.
 *
 * The composition that remains:
 *   - 9:16 foreground (scroll-scrubbed video or Ken-Burns still)
 *   - Optional particle overlay
 *   - Staged text beats (whole-block fades, no per-char animation)
 */
export default function PinnedScene({ scene, initialVisible = false }) {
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
      {/* SR-only h2 carries the narrative for screen readers + JS-disabled crawlers */}
      <h2 className="sr-only">{scene.narrative}</h2>

      <div className="sticky top-0 h-screen w-full overflow-hidden bg-black">
        {/* Static blurred-image atmosphere — no scroll subscription, painted once */}
        <AmbientBackdrop src={scene.video?.poster || scene.still?.src} />

        {scene.chapter && (
          <ChapterMarker
            label={scene.chapter}
            scrollYProgress={scrollYProgress}
          />
        )}

        {/* Foreground 9:16 frame */}
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative aspect-[9/16] h-full max-h-[100vh] w-auto bg-black overflow-hidden lg:rounded-sm">
            {scene.kind === "video" ? (
              <SceneVideo
                mp4={scene.video.mp4}
                poster={scene.video.poster}
                alt={scene.narrative}
                scrollYProgress={scrollYProgress}
              />
            ) : (
              <SceneStill
                src={scene.still.src}
                alt={scene.narrative}
                scrollYProgress={scrollYProgress}
                direction={scene.still.kenBurns || "in"}
              />
            )}
          </div>
        </div>

        {scene.particles && (
          <ParticleLayer
            type={scene.particles}
            scrollYProgress={scrollYProgress}
          />
        )}

        {/* Staged text beats — light fade + small y-translate, no per-char */}
        {beats.map((beat, i) => (
          <TextBeat key={i} beat={beat} scrollYProgress={scrollYProgress} />
        ))}
      </div>
    </section>
  );
}
