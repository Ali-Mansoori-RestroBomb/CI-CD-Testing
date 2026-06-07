"use client";
import { useRef } from "react";
import { motion, useScroll, useTransform, useReducedMotion } from "framer-motion";

/**
 * FoodBackground — a sparse field of food motifs that drift on scroll (parallax).
 * Uses local Twemoji SVGs (public/food/*.svg) so the dishes render pixel-identically
 * on every device — no external CDN, zero licensing risk. Kept behind content as
 * appetite/atmosphere. Reusable; `variant` swaps the dish set so adjacent sections
 * never repeat. Respects prefers-reduced-motion.
 */
const SETS = {
  a: [
    { c: "1f35b", top: "14%", left: "6%", size: 96, depth: 90, rot: -8, op: 0.3 },   // curry
    { c: "1f35c", top: "63%", left: "11%", size: 82, depth: -130, rot: 7, op: 0.28 }, // ramen
    { c: "1f355", top: "17%", left: "84%", size: 90, depth: 150, rot: 10, op: 0.3 },  // pizza
    { c: "1f958", top: "69%", left: "80%", size: 104, depth: -100, rot: -6, op: 0.28 }, // paella
    { c: "1f32e", top: "45%", left: "49%", size: 56, depth: 70, rot: 5, op: 0.12 },   // taco (center, faint)
    { c: "1f371", top: "87%", left: "43%", size: 70, depth: -80, rot: -10, op: 0.16 }, // bento
    { c: "2615", top: "35%", left: "25%", size: 58, depth: 110, rot: 8, op: 0.2 },    // coffee
    { c: "1f368", top: "7%", left: "56%", size: 58, depth: -60, rot: -4, op: 0.15 },  // ice cream
  ],
  b: [
    { c: "1f362", top: "16%", left: "9%", size: 84, depth: 110, rot: 7, op: 0.28 },   // oden
    { c: "1f9c6", top: "60%", left: "7%", size: 78, depth: -90, rot: -6, op: 0.26 },  // falafel
    { c: "1f364", top: "22%", left: "82%", size: 88, depth: 130, rot: -9, op: 0.3 },  // shrimp
    { c: "1fad5", top: "70%", left: "83%", size: 98, depth: -120, rot: 8, op: 0.26 }, // fondue
    { c: "1f95f", top: "47%", left: "50%", size: 54, depth: 60, rot: -5, op: 0.1 },   // dumpling (center, faint)
    { c: "1f367", top: "85%", left: "38%", size: 66, depth: -70, rot: 10, op: 0.15 }, // shaved ice
    { c: "1fad6", top: "33%", left: "23%", size: 56, depth: 100, rot: -8, op: 0.18 }, // teapot
    { c: "1f370", top: "9%", left: "59%", size: 58, depth: -50, rot: 6, op: 0.15 },   // cake
  ],
  c: [
    { c: "1f355", top: "12%", left: "8%", size: 92, depth: 100, rot: -7, op: 0.28 },  // pizza
    { c: "1f35c", top: "66%", left: "13%", size: 80, depth: -110, rot: 8, op: 0.26 }, // ramen
    { c: "1f95f", top: "20%", left: "83%", size: 84, depth: 140, rot: 9, op: 0.28 },  // dumpling
    { c: "1f958", top: "70%", left: "80%", size: 100, depth: -95, rot: -6, op: 0.26 }, // paella
    { c: "2615", top: "46%", left: "49%", size: 52, depth: 60, rot: 5, op: 0.1 },     // coffee (center, faint)
    { c: "1f368", top: "85%", left: "42%", size: 66, depth: -70, rot: -9, op: 0.14 }, // ice cream
    { c: "1f364", top: "34%", left: "24%", size: 58, depth: 105, rot: 7, op: 0.18 },  // shrimp
    { c: "1f370", top: "8%", left: "57%", size: 56, depth: -55, rot: -4, op: 0.14 },  // cake
  ],
};

export default function FoodBackground({ variant = "a", className = "" }) {
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ["start end", "end start"],
  });
  const foods = SETS[variant] || SETS.a;
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      {foods.map((f, i) => (
        <FoodGlyph key={i} f={f} progress={scrollYProgress} />
      ))}
    </div>
  );
}

function FoodGlyph({ f, progress }) {
  const reduce = useReducedMotion();
  const y = useTransform(progress, [0, 1], reduce ? [0, 0] : [f.depth, -f.depth]);
  return (
    <motion.img
      src={`/food/${f.c}.svg`}
      alt=""
      draggable="false"
      className="absolute select-none will-change-transform"
      style={{ top: f.top, left: f.left, width: f.size, opacity: f.op, rotate: f.rot, y }}
    />
  );
}
