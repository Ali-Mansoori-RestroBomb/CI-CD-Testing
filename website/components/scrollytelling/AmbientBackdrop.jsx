"use client";

import { motion, useScroll, useTransform } from "framer-motion";

/**
 * Desktop-only blurred image backdrop that extends a scene's visual edge-to-edge.
 *
 * NB: even when the scene foreground is a video, we use the still poster URL
 * for the backdrop. Decoding a duplicate copy of the video for the blurred
 * backdrop layer was the largest CPU/GPU cost on the page — dropping it to
 * a static image kept the cinematic look at a fraction of the runtime cost.
 *
 * The image still drifts (scale + y) with scroll so the backdrop doesn't read
 * as a flat decoration.
 */
export default function AmbientBackdrop({ src, type, target, poster }) {
  const { scrollYProgress } = useScroll({ target, offset: ["start end", "end start"] });
  const scale = useTransform(scrollYProgress, [0, 1], [1, 1.04]);
  const y = useTransform(scrollYProgress, [0, 1], ["0%", "-2%"]);

  // Always use an image. For video scenes the caller passes the poster URL.
  const imgSrc = type === "video" ? (poster || null) : src;

  if (!imgSrc) return null;

  return (
    <motion.div
      aria-hidden="true"
      style={{ scale, y, willChange: "transform" }}
      className="absolute inset-0 hidden lg:block overflow-hidden pointer-events-none"
    >
      <img
        src={imgSrc}
        alt=""
        loading="lazy"
        decoding="async"
        className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-40 saturate-50 scale-110"
      />
      <div className="absolute inset-0 bg-surface-base/40" />
    </motion.div>
  );
}
