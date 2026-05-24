"use client";

import { useState, useEffect } from "react";
import dynamic from "next/dynamic";
import { useMotionValueEvent } from "framer-motion";

/**
 * Scroll-SCRUBBED 9:16 video. Scroll position through the parent pinned
 * section IS the video's playhead. Receives scrollYProgress as a prop
 * (single shared subscriber per scene) rather than calling useScroll itself.
 *
 * Powered by scrolly-video which is dynamically imported (ssr:false) to
 * avoid hydration mismatch — it does its own client-only canvas/WebCodecs
 * setup on mount.
 */
const ScrollyVideo = dynamic(
  () => import("scrolly-video/dist/ScrollyVideo.esm.jsx"),
  { ssr: false }
);

export default function SceneVideo({ mp4, poster, alt = "", scrollYProgress }) {
  const [percentage, setPercentage] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [mounted, setMounted] = useState(false);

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
      />
    </div>
  );
}
