"use client";

import { useState, useEffect } from "react";
import { motion, useScroll, useTransform } from "framer-motion";

/**
 * Still image with Ken Burns (pan + zoom) driven by scroll progress.
 *
 * reduced-motion detection is moved into useEffect to avoid SSR/CSR mismatch.
 * Until the effect runs, the static (motion-on) variant is rendered — same
 * markup on server and client.
 */
export default function SceneStill({ src, alt = "", target, direction = "in" }) {
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const handler = (e) => setReducedMotion(e.matches);
    mq.addEventListener?.("change", handler);
    return () => mq.removeEventListener?.("change", handler);
  }, []);

  const { scrollYProgress } = useScroll({
    target,
    offset: ["start end", "end start"],
  });

  const scale = useTransform(
    scrollYProgress,
    [0, 1],
    direction === "in" ? [1.0, 1.12] : [1.12, 1.0]
  );
  const x = useTransform(
    scrollYProgress,
    [0, 1],
    ["0%", direction === "in" ? "-2%" : "2%"]
  );

  if (reducedMotion) {
    return (
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        className="absolute inset-0 w-full h-full object-cover"
      />
    );
  }

  return (
    <motion.img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      style={{ scale, x, willChange: "transform" }}
      className="absolute inset-0 w-full h-full object-cover"
    />
  );
}
