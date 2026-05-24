"use client";

import { motion, useScroll, useTransform } from "framer-motion";

/**
 * Desktop-only blurred backdrop that extends a scene's visual edge-to-edge.
 * Uses the same asset URL as the scene's foreground; CSS does the blur.
 */
export default function AmbientBackdrop({ src, type, target }) {
  const { scrollYProgress } = useScroll({ target, offset: ["start end", "end start"] });
  const scale = useTransform(scrollYProgress, [0, 1], [1, 1.03]);
  const y = useTransform(scrollYProgress, [0, 1], ["0%", "-2%"]);

  return (
    <motion.div
      aria-hidden="true"
      style={{ scale, y }}
      className="absolute inset-0 hidden lg:block overflow-hidden pointer-events-none"
    >
      {type === "video" ? (
        <video
          src={src}
          autoPlay
          muted
          playsInline
          loop
          preload="none"
          className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-40 saturate-50 scale-110"
        />
      ) : (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-40 saturate-50 scale-110"
        />
      )}
      <div className="absolute inset-0 bg-surface-base/40" />
    </motion.div>
  );
}
