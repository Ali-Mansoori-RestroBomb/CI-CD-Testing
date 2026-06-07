"use client";
import { useState, useEffect } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import SectionHeading from "../ui/SectionHeading";
import { FEATURES } from "@/content/copy";

/* ---------- tiny per-feature live demos ---------- */
function useCycle(n, ms, on) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setI((v) => (v + 1) % n), ms);
    return () => clearInterval(t);
  }, [n, ms, on]);
  return on ? i : 0;
}

// 1 — Search by vibe: chips light up in turn
function VibeDemo({ on }) {
  const chips = ["cozy", "rooftop", "paisa-vasool", "sea-facing"];
  const active = useCycle(chips.length, 1100, on);
  return (
    <div className="flex flex-wrap gap-1.5">
      {chips.map((c, i) => (
        <span
          key={c}
          className="rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors duration-300"
          style={{
            background: i === active ? "var(--color-lime)" : "rgba(255,255,255,0.05)",
            color: i === active ? "#0A0712" : "var(--color-ink-dim)",
          }}
        >
          {c}
        </span>
      ))}
    </div>
  );
}

// 2 — Hidden gems: one bar rises above the loud chains
function GemDemo({ on }) {
  return (
    <div className="flex h-12 items-end gap-2">
      {[26, 20, 30].map((h, i) => (
        <div key={i} className="w-4 rounded-t bg-white/12" style={{ height: h }} />
      ))}
      <motion.div
        className="w-4 rounded-t"
        style={{ background: "var(--color-lime)" }}
        animate={on ? { height: [10, 48, 48, 10] } : { height: 30 }}
        transition={{ duration: 3, times: [0, 0.4, 0.78, 1], repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.span
        className="self-start text-sm text-[var(--color-lime)]"
        animate={on ? { opacity: [0, 1, 0], y: [6, -2, 6] } : { opacity: 1 }}
        transition={{ duration: 3, repeat: Infinity }}
      >
        ✦
      </motion.span>
    </div>
  );
}

// 3 — Decide as a group: votes land one by one, then table fixed
function GroupDemo({ on }) {
  const colors = ["#FF6FB4", "#2BE7FF", "#FFC247", "#C7FF3C"];
  return (
    <div className="flex h-12 items-center gap-2">
      {colors.map((c, i) => (
        <div key={i} className="relative h-7 w-7 rounded-full" style={{ background: c, opacity: 0.85 }}>
          <motion.span
            className="absolute inset-0 flex items-center justify-center text-[12px] font-extrabold text-[#0A0712]"
            animate={on ? { opacity: [0, 1, 1, 0], scale: [0.4, 1, 1, 0.4] } : { opacity: 1 }}
            transition={{ duration: 4, times: [0, 0.12, 0.82, 0.92], repeat: Infinity, delay: i * 0.22 }}
          >
            ✓
          </motion.span>
        </div>
      ))}
      <motion.span
        className="ml-1 text-[11px] font-extrabold text-[var(--color-lime)]"
        animate={on ? { opacity: [0, 0, 1, 0] } : { opacity: 1 }}
        transition={{ duration: 4, times: [0, 0.62, 0.72, 1], repeat: Infinity }}
      >
        table fixed ✓
      </motion.span>
    </div>
  );
}

// 4 — Speaks your language: phrases cycle (English / Hinglish / landmarks)
function LangDemo({ on }) {
  const phrases = ["near the beach", "beach ke paas", "station ke side", "thoda sasta"];
  const i = useCycle(phrases.length, 1500, on);
  return (
    <div className="flex h-12 items-center">
      <AnimatePresence mode="wait">
        <motion.span
          key={i}
          className="rounded-lg bg-white/[0.05] px-3 py-1.5 text-[13px] font-semibold text-[var(--color-ink)]"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.35 }}
        >
          &ldquo;{phrases[i]}&rdquo;
        </motion.span>
      </AnimatePresence>
    </div>
  );
}

// 5 — Real reviews, distilled: many lines collapse into one
function ReviewDemo({ on }) {
  return (
    <div className="flex h-12 flex-col justify-center gap-1.5">
      {["80%", "62%", "70%"].map((w, i) => (
        <motion.div
          key={i}
          className="h-1.5 rounded-full bg-white/12"
          style={{ width: w }}
          animate={on ? { opacity: [0.5, 0.5, 0.12] } : { opacity: 0.4 }}
          transition={{ duration: 3, times: [0, 0.4, 0.72], repeat: Infinity }}
        />
      ))}
      <motion.div
        className="h-2 origin-left rounded-full"
        style={{ background: "var(--color-lime)", width: "92%" }}
        animate={on ? { opacity: [0, 0, 1], scaleX: [0.55, 0.55, 1] } : { opacity: 1 }}
        transition={{ duration: 3, times: [0, 0.6, 0.85], repeat: Infinity, ease: "easeOut" }}
      />
    </div>
  );
}

// 6 — Share the find: a vibe card flies into the group chat
function ShareDemo({ on }) {
  return (
    <div className="relative flex items-center gap-3 md:gap-4">
      <div className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/[0.04] p-2 pr-3.5">
        <div className="h-9 w-9 shrink-0 rounded-xl" style={{ background: "linear-gradient(135deg,#FF2E93,#FF7A1A)" }} />
        <div>
          <div className="text-[12px] font-extrabold leading-tight text-[var(--color-ink)]">tonight&rsquo;s pick</div>
          <div className="text-[9px] font-extrabold uppercase tracking-wide text-[var(--color-lime)]">hidden gem ✦</div>
        </div>
      </div>
      <motion.span
        className="text-xl text-[var(--color-lime)]"
        animate={on ? { x: [0, 30, 30], opacity: [1, 1, 0] } : { opacity: 1 }}
        transition={{ duration: 2, times: [0, 0.65, 1], repeat: Infinity, ease: "easeIn" }}
      >
        ➤
      </motion.span>
      <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-[12px] font-semibold text-[var(--color-ink-dim)]">📲 group chat</div>
    </div>
  );
}

const DEMOS = [VibeDemo, GemDemo, GroupDemo, LangDemo, ReviewDemo, ShareDemo];
// bento spans (3-col on lg): 2+1 / 1+1+1 / full
const SPANS = ["lg:col-span-2", "", "", "", "", "lg:col-span-3"];

export default function Features() {
  const reduce = useReducedMotion();
  const [live, setLive] = useState(false);

  return (
    <section className="relative overflow-hidden py-20 md:py-28">
      <div className="relative z-10 mx-auto max-w-6xl px-5 sm:px-6">
        <div className="mb-12 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="mb-3 text-sm font-extrabold uppercase tracking-[0.2em] text-[var(--color-lime)]">
              What makes it different
            </p>
            <SectionHeading className="max-w-[22ch] uppercase">
              Built for the way Mumbai actually eats.
            </SectionHeading>
          </div>
          <p className="max-w-[40ch] text-[var(--color-ink-dim)] md:text-right">
            Not a clone. Not an ad platform in disguise. A finder that actually finds.
          </p>
        </div>

        <motion.div
          className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3"
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, margin: "-60px" }}
          onViewportEnter={() => setLive(true)}
          variants={{ show: { transition: { staggerChildren: 0.08 } } }}
        >
          {FEATURES.map((f, i) => {
            const Demo = DEMOS[i];
            const wide = i === FEATURES.length - 1; // full-width Share card → horizontal
            return (
              <motion.article
                key={i}
                className={`group rounded-3xl glass p-6 transition-all duration-300 hover:-translate-y-1 hover:border-white/20 hover:shadow-[0_20px_55px_-18px_rgba(199,255,60,0.28)] ${SPANS[i]} ${wide ? "flex flex-col gap-6 md:flex-row md:items-center md:justify-between md:gap-8" : "flex flex-col"}`}
                variants={{ hidden: { opacity: 0, y: 24 }, show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1] } } }}
              >
                {wide ? (
                  <>
                    <div className="md:max-w-[36ch]">
                      <h3 className="text-xl font-extrabold leading-snug text-[var(--color-ink)]">{f.t}</h3>
                      <p className="mt-2 text-sm leading-[1.7] text-[var(--color-ink-dim)]">{f.d}</p>
                    </div>
                    <Demo on={!reduce && live} />
                  </>
                ) : (
                  <>
                    <div className="mb-5 flex min-h-[48px] items-center">
                      <Demo on={!reduce && live} />
                    </div>
                    <h3 className="text-lg font-extrabold leading-snug text-[var(--color-ink)]">{f.t}</h3>
                    <p className="mt-2 text-sm leading-[1.7] text-[var(--color-ink-dim)]">{f.d}</p>
                  </>
                )}
              </motion.article>
            );
          })}
        </motion.div>
      </div>
    </section>
  );
}
