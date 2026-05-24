"use client";

import { motion, useScroll, useTransform } from "framer-motion";

/**
 * Still image with Ken Burns (pan + zoom) driven by scroll progress.
 */
export default function SceneStill({ src, alt = "", target, direction = "in" }) {
  const { scrollYProgress } = useScroll({ target, offset: ["start end", "end start"] });

  const scale = useTransform(
    scrollYProgress,
    [0, 1],
    direction === "in" ? [1.0, 1.12] : [1.12, 1.0]
  );
  const x = useTransform(scrollYProgress, [0, 1], ["0%", direction === "in" ? "-2%" : "2%"]);

  const prefersReducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  if (prefersReducedMotion) {
    return <img src={src} alt={alt} loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" />;
  }

  return (
    <motion.img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      style={{ scale, x }}
      className="absolute inset-0 w-full h-full object-cover"
    />
  );
}
