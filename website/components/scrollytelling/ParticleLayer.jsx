"use client";

import { motion, useScroll, useTransform } from "framer-motion";

/**
 * Optional scene particles: rain, steam, dust, lamp-flicker.
 * Each "type" is a pure CSS animation defined in globals.css.
 */
export default function ParticleLayer({ type, target }) {
  const { scrollYProgress } = useScroll({ target, offset: ["start end", "end start"] });
  const opacity = useTransform(scrollYProgress, [0.1, 0.3, 0.7, 0.9], [0, 0.6, 0.6, 0]);

  if (!type) return null;

  return (
    <motion.div
      aria-hidden="true"
      style={{ opacity }}
      className={`absolute inset-0 pointer-events-none particles particles--${type}`}
    />
  );
}
