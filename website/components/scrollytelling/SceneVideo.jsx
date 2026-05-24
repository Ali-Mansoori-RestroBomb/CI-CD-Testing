"use client";

import { useState } from "react";
import ScrollyVideo from "scrolly-video/dist/ScrollyVideo.esm.jsx";
import { useScroll, useMotionValueEvent } from "framer-motion";

/**
 * Scroll-SCRUBBED 9:16 video. The scroll position through the parent pinned section
 * IS the video's playhead — scrolling forward advances the video frame by frame,
 * scrolling back rewinds it. Powered by scrolly-video which uses the WebCodecs API
 * for smooth frame decoding without depending on browser MP4 seek behaviour.
 *
 * Wraps ScrollyVideo with sticky/full/trackScroll disabled — our PinnedScene handles
 * the sticky pinning, sizing, and overall scroll tracking. ScrollyVideo just renders
 * the canvas + decodes frames at the scroll-mapped percentage.
 *
 * Source video must be encoded with all-keyframes (-g 1 in ffmpeg) for browsers
 * that fall back to the currentTime path (non-WebCodecs browsers).
 */
export default function SceneVideo({ mp4, poster, alt = "", target }) {
  const [percentage, setPercentage] = useState(0);
  const { scrollYProgress } = useScroll({
    target,
    offset: ["start end", "end start"],
  });

  // Map scroll progress to video playhead:
  //   0.00 – 0.10  scroll-in pad (video stays on first frame)
  //   0.10 – 0.80  video scrubs from 0% to 100%
  //   0.80 – 1.00  scroll-out pad (video stays on last frame)
  useMotionValueEvent(scrollYProgress, "change", (latest) => {
    const mapped = Math.max(0, Math.min(1, (latest - 0.1) / 0.7));
    setPercentage(mapped);
  });

  const prefersReducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  if (prefersReducedMotion) {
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
