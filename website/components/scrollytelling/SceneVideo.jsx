"use client";

import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { useScroll, useMotionValueEvent } from "framer-motion";

/**
 * Scroll-SCRUBBED 9:16 video. Scroll position through the parent pinned
 * section IS the video's playhead. Powered by scrolly-video which uses the
 * WebCodecs API for smooth frame decoding.
 *
 * scrolly-video is loaded via next/dynamic with ssr:false because it touches
 * window/canvas on first render — leaving it in the SSR pass causes the
 * hydration-mismatch warnings.
 */
const ScrollyVideo = dynamic(
  () => import("scrolly-video/dist/ScrollyVideo.esm.jsx"),
  { ssr: false }
);

export default function SceneVideo({ mp4, poster, alt = "", target }) {
  const [percentage, setPercentage] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [mounted, setMounted] = useState(false);

  const { scrollYProgress } = useScroll({
    target,
    offset: ["start end", "end start"],
  });

  // Detect reduced-motion ONLY on the client, after mount, so SSR and the
  // first client paint match (both render the poster fallback initially).
  useEffect(() => {
    setMounted(true);
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handler = (e) => setReducedMotion(e.matches);
    mq.addEventListener?.("change", handler);
    return () => mq.removeEventListener?.("change", handler);
  }, []);

  useMotionValueEvent(scrollYProgress, "change", (latest) => {
    const mapped = Math.max(0, Math.min(1, (latest - 0.1) / 0.7));
    setPercentage(mapped);
  });

  // Until client mount OR if reduced-motion is preferred, show the poster.
  if (!mounted || reducedMotion) {
    return (
      <img
        src={poster}
        alt={alt}
        className="absolute inset-0 w-full h-full object-cover"
      />
    );
  }

  return (
    <div className="absolute inset-0 w-full h-full" aria-hidden="true">
      <ScrollyVideo
        src={mp4}
        sticky={false}
        full={false}
        trackScroll={false}
        videoPercentage={percentage}
        useWebCodecs={true}
        cover={true}
        transitionSpeed={3}
        frameThreshold={0.05}
      />
    </div>
  );
}
