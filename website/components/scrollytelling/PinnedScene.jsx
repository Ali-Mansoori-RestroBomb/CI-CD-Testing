"use client";

import { useRef } from "react";
import AmbientBackdrop from "./AmbientBackdrop";
import ParticleLayer from "./ParticleLayer";
import SceneVideo from "./SceneVideo";
import SceneStill from "./SceneStill";
import TextBeat from "./TextBeat";
import ChapterMarker from "./ChapterMarker";

/**
 * Pinned-section shell. 300vh outer with a 100vh sticky stage inside.
 *
 * Stacking order (bottom → top):
 *   1. AmbientBackdrop (desktop-only blurred extension of the foreground)
 *   2. Foreground (9:16 video or still) — fills the centered frame
 *   3. ParticleLayer (rain / steam / dust / lamp-flicker)
 *   4. TextBeat[] (multi-stage staged copy reveals on scroll)
 *
 * The user's scroll position through the 300vh section drives every layer:
 * - Video scrubs (SceneVideo via scrolly-video)
 * - Still does Ken Burns (SceneStill)
 * - Backdrop drifts (AmbientBackdrop)
 * - Particles ramp opacity
 * - Each TextBeat fades in/out at its own scroll window
 *
 * This composition (not just a video on scroll) is what makes it feel like
 * scrollytelling and not "video that follows the wheel".
 */
export default function PinnedScene({ scene, initialVisible = false }) {
  const sectionRef = useRef(null);
  const beats = scene.beats || [];

  return (
    <section
      id={`scene-${scene.id}`}
      ref={sectionRef}
      className="relative h-[300vh] bg-surface-base scene-section"
    >
      {/* SR-only h2 carries the narrative for screen readers + JS-disabled crawlers */}
      <h2 className="sr-only">{scene.narrative}</h2>

      <div className="sticky top-0 h-screen w-full overflow-hidden">
        {scene.chapter && <ChapterMarker label={scene.chapter} target={sectionRef} />}

        {scene.ambient && (
          <AmbientBackdrop
            src={scene.ambient.src}
            type={scene.ambient.type}
            poster={scene.video?.poster || scene.still?.src}
            target={sectionRef}
          />
        )}

        {/* Foreground 9:16 frame */}
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative aspect-[9/16] h-full max-h-[100vh] w-auto bg-black overflow-hidden lg:rounded-sm lg:shadow-2xl">
            {scene.kind === "video" ? (
              <SceneVideo
                mp4={scene.video.mp4}
                poster={scene.video.poster}
                alt={scene.narrative}
                target={sectionRef}
              />
            ) : (
              <SceneStill
                src={scene.still.src}
                alt={scene.narrative}
                target={sectionRef}
                direction={scene.still.kenBurns || "in"}
              />
            )}
          </div>
        </div>

        {scene.particles && <ParticleLayer type={scene.particles} target={sectionRef} />}

        {/* Multi-beat staged copy reveals */}
        {beats.map((beat, i) => (
          <TextBeat key={i} beat={beat} target={sectionRef} />
        ))}
      </div>
    </section>
  );
}
