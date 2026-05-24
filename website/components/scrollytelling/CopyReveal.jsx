"use client";

import { motion, useScroll, useTransform } from "framer-motion";

/**
 * Reveals content based on scroll progress through its parent section.
 * Reveal window: 15%->30% fade in, hold to 70%, fade out 70%->85%.
 *
 * `initialVisible` (default false) — when true, content starts visible (opacity 1)
 * and only fades out toward the end. Use for the very first scene so the LCP
 * element is painted on first frame instead of waiting for scroll-driven JS.
 */
export default function CopyReveal({ children, target, className = "", initialVisible = false }) {
  const { scrollYProgress } = useScroll({
    target,
    offset: ["start end", "end start"],
  });

  const opacity = useTransform(
    scrollYProgress,
    initialVisible ? [0, 0.70, 0.85] : [0.15, 0.30, 0.70, 0.85],
    initialVisible ? [1, 1, 0] : [0, 1, 1, 0]
  );
  const y = useTransform(scrollYProgress, [0.15, 0.30], [12, 0]);

  return (
    <motion.div style={{ opacity, y }} className={className}>
      {children}
    </motion.div>
  );
}
