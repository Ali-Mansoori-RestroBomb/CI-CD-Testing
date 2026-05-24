"use client";

import { useEffect, useRef, useState } from "react";

/**
 * 9:16 video that auto-plays when in view and pauses when out.
 * Drops its src when more than 2 scenes behind for memory management.
 */
export default function SceneVideo({ mp4, webm, poster, alt = "" }) {
  const videoRef = useRef(null);
  const [shouldLoad, setShouldLoad] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.4) {
            if (!shouldLoad) setShouldLoad(true);
            el.play().catch(() => {});
          } else {
            el.pause();
            if (entry.boundingClientRect.bottom < -window.innerHeight * 2) {
              setShouldLoad(false);
              el.currentTime = 0;
            }
          }
        });
      },
      { threshold: [0, 0.4, 1] }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldLoad]);

  const prefersReducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  if (prefersReducedMotion) {
    return (
      <img
        src={poster}
        alt={alt}
        loading="lazy"
        decoding="async"
        className="absolute inset-0 w-full h-full object-cover"
      />
    );
  }

  return (
    <video
      ref={videoRef}
      poster={poster}
      muted
      playsInline
      loop
      preload="none"
      aria-hidden="true"
      className="absolute inset-0 w-full h-full object-cover"
    >
      {shouldLoad && webm && <source src={webm} type="video/webm" />}
      {shouldLoad && <source src={mp4} type="video/mp4" />}
    </video>
  );
}
