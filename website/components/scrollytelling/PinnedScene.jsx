"use client";

import { useRef } from "react";
import AmbientBackdrop from "./AmbientBackdrop";
import ParticleLayer from "./ParticleLayer";
import SceneVideo from "./SceneVideo";
import SceneStill from "./SceneStill";
import CopyReveal from "./CopyReveal";
import ChapterMarker from "./ChapterMarker";

/**
 * Pinned-section shell. Composes ambient backdrop + foreground (video or still) +
 * particles + scrollable copy. Each section is 150vh tall, with a 100vh sticky stage.
 */
export default function PinnedScene({ scene, initialVisible = false }) {
  const sectionRef = useRef(null);

  return (
    <section
      id={`scene-${scene.id}`}
      ref={sectionRef}
      className="relative h-[150vh] bg-surface-base scene-section"
    >
      {/* SR-only h2 carries the narrative for screen readers + JS-disabled crawlers */}
      <h2 className="sr-only">{scene.narrative}</h2>

      <div className="sticky top-0 h-screen w-full overflow-hidden">
        {scene.chapter && <ChapterMarker label={scene.chapter} target={sectionRef} />}

        {scene.ambient && (
          <AmbientBackdrop
            src={scene.ambient.src}
            type={scene.ambient.type}
            target={sectionRef}
          />
        )}

        {/* Foreground 9:16 frame */}
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative aspect-[9/16] h-full max-h-[100vh] w-auto bg-black overflow-hidden lg:rounded-sm lg:shadow-2xl">
            {scene.kind === "video" ? (
              <SceneVideo
                mp4={scene.video.mp4}
                webm={scene.video.webm}
                poster={scene.video.poster}
                alt={scene.narrative}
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

        {/* Copy layer */}
        <CopyReveal target={sectionRef} initialVisible={initialVisible} className="absolute inset-0 flex items-end lg:items-center pointer-events-none">
          <div className="w-full px-6 pb-24 lg:pb-0 lg:px-16 lg:max-w-md">
            {scene.diegetic && (
              <p className="text-amber-300 text-sm mb-3 font-medium tracking-wide drop-shadow-md">
                {scene.diegetic}
              </p>
            )}
            <p className="font-display text-3xl lg:text-5xl leading-tight text-text-primary drop-shadow-2xl">
              <span className="bg-black/60 px-2 py-1 box-decoration-clone">{scene.narrative}</span>
            </p>
          </div>
        </CopyReveal>
      </div>
    </section>
  );
}
