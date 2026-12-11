"use client";
import { useRef, useState } from "react";
import { motion, AnimatePresence, useScroll, useTransform, useMotionValueEvent, useReducedMotion } from "framer-motion";
import SectionHeading from "../ui/SectionHeading";
import { HOW } from "@/content/copy";

const ASK = "kuch cheesy near me…";
const CHIPS = ["date-night in Bandra", "sasta + tadakta-fadakta", "rooftop, sea-facing"];
const STEP_ACCENT = ["var(--color-lime)", "linear-gradient(120deg,#FF2E93,#FF7A1A)", "var(--color-amber)"];
const STEP_GLOW = ["rgba(199,255,60,0.5)", "rgba(255,46,147,0.5)", "rgba(255,194,71,0.5)"];

const GRID = Array.from({ length: 16 }, (_, i) => ({
  kind: [2, 9].includes(i) ? "loved" : [4, 6, 13].includes(i) ? "skip" : "neutral",
}));

const phaseAnim = {
  initial: { opacity: 0, y: 18 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -18 },
  transition: { duration: 0.4, ease: [0.22, 1, 0.36, 1] },
};

export default function HowItWorks() {
  const ref = useRef(null);
  const reduce = useReducedMotion();
  const { scrollYProgress: p } = useScroll({ target: ref, offset: ["start start", "end end"] });

  const [step, setStep] = useState(0);
  const [typed, setTyped] = useState(reduce ? ASK : "");

  const typeMV = useTransform(p, [0.05, 0.24], [0, ASK.length]);
  const readProg = useTransform(p, [0.36, 0.64], [0.06, 1]);
  const railFill = useTransform(p, [0.02, 0.98], [0.05, 1]);

  useMotionValueEvent(p, "change", (v) => setStep(v < 0.34 ? 0 : v < 0.68 ? 1 : 2));
  useMotionValueEvent(typeMV, "change", (v) => !reduce && setTyped(ASK.slice(0, Math.round(v))));

  return (
    <section id="how" ref={ref} className="relative h-[230vh] md:h-[250vh]">
      <div className="sticky top-0 flex h-screen items-center overflow-hidden">
        <div className="glow" style={{ top: "0%", left: "18%", width: 460, height: 460, background: "#FF2E93", opacity: 0.07 }} aria-hidden="true" />

        <div className="relative z-10 mx-auto w-full max-w-6xl px-5 sm:px-6">
          <p className="mb-3 text-sm font-extrabold uppercase tracking-[0.2em] text-[var(--color-lime)]">How it works</p>
          <SectionHeading className="max-w-[26ch] uppercase">{HOW.heading}</SectionHeading>

          <div className="mt-6 grid items-center gap-6 md:mt-12 md:grid-cols-[0.92fr_1.08fr] md:gap-12">
            {/* ---------- Stepper ---------- */}
            <ol className="relative flex flex-col gap-4 pl-2">
              <div aria-hidden="true" className="absolute left-[26px] top-3 bottom-3 w-[3px] rounded-full bg-white/10">
                <motion.div className="absolute inset-x-0 top-0 h-full origin-top rounded-full" style={{ scaleY: railFill, background: "linear-gradient(180deg,#C7FF3C,#FF7A1A)" }} />
              </div>

              {HOW.steps.map((s, i) => {
                const active = step === i;
                return (
                  <li key={i} className="relative flex items-start gap-4">
                    <span
                      className="relative z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-base font-extrabold transition-all duration-300"
                      style={{
                        color: active ? "var(--color-bg)" : "rgba(255,255,255,0.4)",
                        background: active ? STEP_ACCENT[i] : "#2A2238",
                        boxShadow: active ? `0 0 26px -4px ${STEP_GLOW[i]}` : "none",
                        transform: active ? "scale(1.06)" : "scale(1)",
                      }}
                    >
                      {s.n}
                    </span>
                    <div className="pt-1 transition-opacity duration-300" style={{ opacity: active ? 1 : 0.4 }}>
                      <h3 className="text-lg font-extrabold leading-snug text-[var(--color-ink)]">{s.t}</h3>
                      <p className="mt-1.5 hidden text-sm leading-[1.6] text-[var(--color-ink-dim)] sm:block">{s.d}</p>
                    </div>
                  </li>
                );
              })}
            </ol>

            {/* ---------- Live demo "device" ---------- */}
            <div className="relative h-[296px] overflow-hidden rounded-3xl glass-strong p-5 md:h-[380px]">
              <div className="mb-4 flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                <span className="ml-2 text-[11px] font-bold uppercase tracking-widest text-[var(--color-ink-dim)]">RestroFinder</span>
              </div>

              <div className="relative h-[calc(100%-2rem)]">
                <AnimatePresence mode="wait">
                  {/* Phase 1 — ASK */}
                  {step === 0 && (
                    <motion.div key="ask" {...phaseAnim} className="flex h-full flex-col justify-center gap-4">
                      <div className="flex items-center gap-2 rounded-full glass px-4 py-3">
                        <svg className="h-4 w-4 shrink-0 text-[var(--color-lime)]" fill="none" stroke="currentColor" strokeWidth={2.4} viewBox="0 0 24 24" aria-hidden="true">
                          <circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" />
                        </svg>
                        <span className="text-[15px] text-[var(--color-ink)]">
                          {typed}
                          {!reduce && <motion.span className="ml-0.5 inline-block w-[2px] align-middle text-[var(--color-lime)]" animate={{ opacity: [1, 0, 1] }} transition={{ duration: 0.9, repeat: Infinity }}>|</motion.span>}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {CHIPS.map((c) => (
                          <span key={c} className="rounded-full glass px-3 py-1.5 text-[12px] font-semibold text-[var(--color-ink-dim)]">{c}</span>
                        ))}
                      </div>
                      <p className="text-[13px] text-[var(--color-ink-dim)]">Ask in your words — English, Hinglish, full Mumbai.</p>
                    </motion.div>
                  )}

                  {/* Phase 2 — READ */}
                  {step === 1 && (
                    <motion.div key="read" {...phaseAnim} className="flex h-full flex-col">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <span className="text-[13px] font-bold text-[var(--color-ink-dim)]">Reading every review in Mumbai…</span>
                        <span className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-[var(--color-lime)]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-lime)]" style={{ animation: "glowpulse 1.2s ease-in-out infinite" }} />
                          scanning
                        </span>
                      </div>
                      <div className="mb-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <motion.div className="h-full origin-left rounded-full" style={{ scaleX: readProg, background: "linear-gradient(90deg,#C7FF3C,#FF7A1A)" }} />
                      </div>
                      <div className="relative grid flex-1 grid-cols-4 grid-rows-4 gap-2">
                        {GRID.map((g, i) => (
                          <div key={i} className="rounded-lg border" style={{
                            background: g.kind === "loved" ? "rgba(199,255,60,0.16)" : g.kind === "skip" ? "rgba(255,77,77,0.12)" : "rgba(255,255,255,0.03)",
                            borderColor: g.kind === "loved" ? "rgba(199,255,60,0.5)" : g.kind === "skip" ? "rgba(255,77,77,0.3)" : "rgba(255,255,255,0.06)",
                            opacity: g.kind === "skip" ? 0.5 : 1,
                          }} />
                        ))}
                        {!reduce && (
                          <motion.div className="pointer-events-none absolute inset-x-0 h-10 rounded-xl" style={{ background: "linear-gradient(180deg,transparent,rgba(199,255,60,0.18),transparent)" }} animate={{ top: ["-12%", "100%"] }} transition={{ duration: 2.4, repeat: Infinity, ease: "linear" }} />
                        )}
                      </div>
                      <p className="mt-3 text-[12px] text-[var(--color-ink-dim)]"><span className="text-[var(--color-lime)]">●</span> genuinely loved &nbsp; <span className="text-[#FF7A7A]">●</span> paid / loud — skipped</p>
                    </motion.div>
                  )}

                  {/* Phase 3 — PICK */}
                  {step === 2 && (
                    <motion.div key="pick" {...phaseAnim} className="flex h-full flex-col justify-center">
                      <div className="rounded-2xl border p-5" style={{ borderColor: "rgba(199,255,60,0.4)", background: "rgba(199,255,60,0.06)", boxShadow: "0 18px 50px -16px rgba(199,255,60,0.3)" }}>
                        <div className="flex items-center gap-2">
                          <span className="rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide" style={{ background: "rgba(199,255,60,0.18)", color: "var(--color-lime)" }}>The one</span>
                          <span className="rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wide" style={{ background: "rgba(255,194,71,0.16)", color: "var(--color-amber)" }}>Hidden gem</span>
                        </div>
                        <h4 className="mt-3 text-xl font-extrabold leading-snug text-[var(--color-ink)]">The one place locals quietly love</h4>
                        <p className="mt-2 text-[13px] leading-relaxed text-[var(--color-ink-dim)]">Why it won: best naan in the area — flaky &amp; charred just right. Order the dal too.</p>
                        <p className="mt-3 text-[12px] font-bold text-[var(--color-lime)]">+ 1 hidden gem you&apos;d never have found →</p>
                      </div>
                      <p className="mt-3 text-center text-[13px] text-[var(--color-ink-dim)]">One pick. The dishes to order. And exactly why.</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
