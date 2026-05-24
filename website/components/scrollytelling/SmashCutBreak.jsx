"use client";

import { motion, useScroll, useTransform } from "framer-motion";
import { useRef } from "react";

const CARDS = [
  { text: "Tired of a POS that crashes every Friday?", window: [0.10, 0.20, 0.35, 0.40] },
  { text: "Tired of paying yearly for support that ghosts you?", window: [0.40, 0.50, 0.65, 0.70] },
  { text: "There's a better way.", window: [0.70, 0.80, 0.92, 0.95] },
];

export default function SmashCutBreak() {
  const sectionRef = useRef(null);
  const { scrollYProgress } = useScroll({ target: sectionRef, offset: ["start end", "end start"] });

  return (
    <section ref={sectionRef} className="relative h-screen bg-black">
      <div className="sticky top-0 h-screen flex items-center justify-center px-6">
        {CARDS.map((card, i) => (
          <SmashCard key={i} text={card.text} window={card.window} scrollProgress={scrollYProgress} />
        ))}
      </div>
    </section>
  );
}

function SmashCard({ text, window, scrollProgress }) {
  const opacity = useTransform(scrollProgress, window, [0, 1, 1, 0]);
  const scale = useTransform(scrollProgress, [window[0], window[1]], [0.95, 1]);

  return (
    <motion.p
      style={{ opacity, scale }}
      className="absolute font-display text-4xl lg:text-7xl text-text-primary text-center uppercase tracking-tight max-w-4xl leading-tight"
    >
      {text}
    </motion.p>
  );
}
