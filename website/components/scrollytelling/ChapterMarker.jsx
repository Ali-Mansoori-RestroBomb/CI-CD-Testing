"use client";

import { motion, useScroll, useTransform } from "framer-motion";

export default function ChapterMarker({ label, target }) {
  const { scrollYProgress } = useScroll({ target, offset: ["start end", "start start"] });
  const opacity = useTransform(scrollYProgress, [0, 0.5, 1], [0, 1, 0.6]);

  return (
    <motion.div
      style={{ opacity }}
      className="absolute top-8 left-1/2 -translate-x-1/2 text-xs uppercase tracking-[0.3em] text-text-tertiary z-10"
    >
      {label}
    </motion.div>
  );
}
