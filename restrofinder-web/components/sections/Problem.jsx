"use client";
import { useRef } from "react";
import { useScroll } from "framer-motion";
import NoodleTwirl from "../ui/NoodleTwirl";
import { PROBLEM } from "@/content/copy";

export default function Problem() {
  const ref = useRef(null);
  // Progress across the whole tall section: 0 when it pins, 1 when it releases.
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });

  return (
    <section id="problem" ref={ref} className="relative h-[185vh] md:h-[235vh]">
      {/* Pinned stage — stays in view while you scroll the section, so the
          noodles roll the entire time. */}
      <div className="sticky top-0 flex h-screen items-center overflow-hidden">
        <div className="mx-auto grid w-full max-w-6xl items-center gap-8 px-5 sm:px-6 md:grid-cols-2 md:gap-10">
          {/* Statement */}
          <div className="text-center md:text-left">
            <p className="mb-5 inline-flex items-center gap-2 rounded-full glass px-4 py-2 text-xs font-extrabold uppercase tracking-[0.2em] text-[var(--color-lime)]">
              <span className="h-2 w-2 rounded-full bg-[var(--color-lime)]" />
              {PROBLEM.eyebrow}
            </p>

            <h2 className="font-extrabold uppercase leading-[0.95] tracking-tight text-[clamp(1.7rem,4.4vw,3.2rem)]">
              <span className="text-[var(--color-ink)]">{PROBLEM.heading} </span>
              <span className="text-heat">{PROBLEM.accent}</span>
            </h2>

            <p className="mx-auto mt-5 max-w-[44ch] text-base leading-[1.6] text-[var(--color-ink-dim)] md:mx-0 md:text-lg">
              {PROBLEM.line}
            </p>

            <a
              href="#honest"
              className="mt-7 inline-flex items-center gap-2 rounded-full bg-[var(--color-lime)] px-7 py-3.5 text-base font-extrabold text-[#0A0712] transition-all hover:-translate-y-0.5 hover:shadow-[0_14px_44px_-10px_rgba(199,255,60,0.6)]"
            >
              {PROBLEM.tag} →
            </a>

            <p className="mt-7 hidden items-center gap-2 text-[11px] font-bold uppercase tracking-[0.22em] text-[var(--color-ink-dim)] md:flex">
              <span className="inline-block animate-bounce">↓</span> keep scrolling — lift the noodles
            </p>
          </div>

          {/* Scroll-driven noodle lift (pinned, rolls across the whole section) */}
          <div>
            <NoodleTwirl progress={scrollYProgress} className="max-w-[270px] md:max-w-[400px]" />
          </div>
        </div>
      </div>
    </section>
  );
}
