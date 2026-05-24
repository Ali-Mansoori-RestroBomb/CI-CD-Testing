"use client";

import { motion, useScroll, useTransform } from "framer-motion";
import { useRef } from "react";

/**
 * The act break between Act I (Before) and Act II (After).
 *
 * Pinned for 200vh (was 100vh — extra room for the stat-shock card +
 * the three smash typography cards). Pure typography over a black wash.
 *
 * Composition, top → bottom of scroll:
 *   0.00 – 0.08  : entry pad, all black
 *   0.08 – 0.22  : STAT card flies in — a real number that hits hard
 *   0.22 – 0.36  : STAT label fades in below the number
 *   0.36 – 0.44  : everything fades, full black beat
 *   0.44 – 0.58  : "Tired of a POS that crashes every Friday?"
 *   0.58 – 0.72  : "Tired of paying yearly for support that ghosts you?"
 *   0.72 – 0.88  : "There's a better way."
 *   0.88 – 1.00  : exit pad
 */

const STAT_NUMBER = "₹3,40,000";
const STAT_LABEL = "lost per restaurant, every year, to operational chaos";

const CARDS = [
  { text: "Tired of a POS that crashes every Friday?", window: [0.44, 0.50, 0.55, 0.60] },
  { text: "Tired of paying yearly for support that ghosts you?", window: [0.60, 0.66, 0.71, 0.76] },
  { text: "There's a better way.", window: [0.76, 0.82, 0.92, 0.96] },
];

export default function SmashCutBreak() {
  const sectionRef = useRef(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start end", "end start"],
  });

  return (
    <section ref={sectionRef} className="relative h-[200vh] bg-black">
      <div className="sticky top-0 h-screen flex items-center justify-center px-6 overflow-hidden">
        <StatNumber scrollProgress={scrollYProgress} />
        <StatLabel scrollProgress={scrollYProgress} />
        {CARDS.map((card, i) => (
          <SmashCard
            key={i}
            text={card.text}
            window={card.window}
            scrollProgress={scrollYProgress}
          />
        ))}
      </div>
    </section>
  );
}

function StatNumber({ scrollProgress }) {
  const opacity = useTransform(scrollProgress, [0.08, 0.16, 0.32, 0.40], [0, 1, 1, 0]);
  const y = useTransform(scrollProgress, [0.08, 0.16], [40, 0]);
  const scale = useTransform(scrollProgress, [0.08, 0.16], [0.88, 1]);

  return (
    <motion.div
      style={{ opacity, y, scale }}
      className="absolute font-display text-7xl sm:text-9xl lg:text-[12rem] text-amber-400 leading-none tracking-tighter"
    >
      {STAT_NUMBER}
    </motion.div>
  );
}

function StatLabel({ scrollProgress }) {
  const opacity = useTransform(scrollProgress, [0.20, 0.28, 0.32, 0.40], [0, 1, 1, 0]);
  const y = useTransform(scrollProgress, [0.20, 0.28], [20, 0]);

  return (
    <motion.p
      style={{ opacity, y }}
      className="absolute top-[62%] text-sm sm:text-base lg:text-lg text-white/80 tracking-wide uppercase max-w-md text-center"
    >
      {STAT_LABEL}
    </motion.p>
  );
}

function SmashCard({ text, window, scrollProgress }) {
  const opacity = useTransform(scrollProgress, window, [0, 1, 1, 0]);
  const scale = useTransform(scrollProgress, [window[0], window[1]], [0.95, 1]);

  return (
    <motion.p
      style={{ opacity, scale }}
      className="absolute font-display text-4xl lg:text-7xl text-white text-center uppercase tracking-tight max-w-4xl leading-tight"
    >
      {text}
    </motion.p>
  );
}
