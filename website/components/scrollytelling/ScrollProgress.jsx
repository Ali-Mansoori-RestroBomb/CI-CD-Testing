"use client";

import { motion, useScroll, useSpring } from "framer-motion";

/**
 * Thin amber progress rail fixed at the top of the viewport.
 * Tracks scroll position across the whole page with a spring-smoothed motion
 * value (matches Lenis's interpolated feel).
 */
export default function ScrollProgress() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 140,
    damping: 30,
    mass: 0.4,
  });

  return (
    <motion.div
      style={{ scaleX }}
      aria-hidden="true"
      className="fixed top-0 left-0 right-0 z-[80] h-[2px] origin-left bg-gradient-to-r from-amber-500 via-amber-400 to-amber-300 pointer-events-none"
    />
  );
}
