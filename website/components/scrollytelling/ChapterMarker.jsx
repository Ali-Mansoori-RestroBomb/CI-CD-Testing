"use client";

import { motion, useTransform } from "framer-motion";

/**
 * "Before" / "After" act label, pinned top-center inside the scene's sticky
 * stage. Receives scrollYProgress as a prop — no own subscriber.
 */
export default function ChapterMarker({ label, scrollYProgress }) {
  const opacity = useTransform(scrollYProgress, [0, 0.4, 0.7, 1], [0, 1, 1, 0]);

  return (
    <motion.div
      style={{ opacity }}
      aria-hidden="true"
      className="absolute top-8 left-1/2 -translate-x-1/2 text-xs uppercase tracking-[0.3em] text-text-tertiary z-10"
    >
      {label}
    </motion.div>
  );
}
