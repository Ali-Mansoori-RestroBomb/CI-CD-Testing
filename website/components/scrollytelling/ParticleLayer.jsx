"use client";

import { motion, useTransform } from "framer-motion";

/**
 * Optional scene particles: rain, steam, dust, lamp-flicker.
 * Each "type" is a pure CSS animation defined in globals.css.
 * Receives scrollYProgress as a prop — no own subscriber.
 */
export default function ParticleLayer({ type, scrollYProgress }) {
  const opacity = useTransform(
    scrollYProgress,
    [0.1, 0.3, 0.7, 0.9],
    [0, 0.5, 0.5, 0]
  );

  if (!type) return null;

  return (
    <motion.div
      aria-hidden="true"
      style={{ opacity }}
      className={`absolute inset-0 pointer-events-none particles particles--${type}`}
    />
  );
}
