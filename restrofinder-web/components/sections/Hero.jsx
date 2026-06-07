"use client";
import { motion } from "framer-motion";
import Button from "../ui/Button";
import PhoneMockup from "../ui/PhoneMockup";
import Seal from "../ui/Seal";
import { HERO, BRAND } from "@/content/copy";

const EASE = [0.22, 1, 0.36, 1];
const up = (delay = 0) => ({
  initial: { opacity: 0, y: 26 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.65, ease: EASE, delay },
});

// viewport-aware headline size: shrinks with width AND height so the whole
// hero always fits within the desktop viewport, no matter the screen.
const HEAD = "clamp(2.2rem, min(7.6vw, 7.8vh), 4.9rem)";

// Faithful miniature of the real Finder app home screen (app palette).
const VIBES = [
  { emoji: "🎲", label: "surprise me", color: "#ff5a2e", full: true },
  { emoji: "💛", label: "cozy date", color: "#ff007a" },
  { emoji: "🥂", label: "friends night", color: "#ffb020" },
  { emoji: "🌃", label: "1am hunger", color: "#8b5cf6" },
  { emoji: "💸", label: "cheap eats", color: "#c4ff00" },
];

function AppScreen() {
  return (
    <div className="flex h-full flex-col bg-[#0a0a0a] px-3.5 pb-3 pt-3.5 text-[#fef4e8]">
      {/* sticker row */}
      <div className="flex items-center justify-between">
        <span
          className="rounded-[5px] bg-[#fef4e8] px-2 py-0.5 text-[8px] font-bold uppercase tracking-wider text-[#0a0a0a]"
          style={{ transform: "rotate(-3deg)", fontFamily: "ui-monospace, monospace" }}
        >
          ● Restrobomb
        </span>
        <span
          className="rounded-[5px] bg-[#ff007a] px-2 py-0.5 text-[8px] font-bold uppercase tracking-wider text-[#fef4e8]"
          style={{ transform: "rotate(3deg)", fontFamily: "ui-monospace, monospace" }}
        >
          beta · mumbai
        </span>
      </div>

      {/* tagline */}
      <p className="mt-3 text-[7.5px] font-semibold uppercase tracking-[0.18em] text-[#fef4e8]/45" style={{ fontFamily: "ui-monospace, monospace" }}>
        tonight in mumbai — say it your way
      </p>

      {/* headline */}
      <h3 className="mt-1.5 text-[1.7rem] font-bold leading-[0.86] tracking-tight">
        <span className="text-[#fef4e8]">where are we </span>
        <span className="text-[#ea580c]">eating</span>
        <span className="text-[#ff007a]">?</span>
      </h3>

      {/* search bar */}
      <div
        className="mt-3 flex items-center gap-1.5 rounded-2xl border border-white/10 px-2.5 py-1.5"
        style={{ background: "rgba(255,255,255,0.06)" }}
      >
        <span className="flex-1 text-[11px] lowercase text-[#fef4e8]/45">late-night chai?</span>
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#262626] text-[10px]">🎤</span>
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#ea580c] text-xs font-bold text-[#0a0a0a]">→</span>
      </div>

      {/* vibe label */}
      <p className="mt-3 text-[7.5px] font-semibold uppercase tracking-[0.2em] text-[#fef4e8]/45" style={{ fontFamily: "ui-monospace, monospace" }}>
        ↓ or tap a vibe — instant pick
      </p>

      {/* vibe bento */}
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {VIBES.map((v) => (
          <div
            key={v.label}
            className={`relative overflow-hidden rounded-xl border border-white/10 p-2 ${v.full ? "col-span-2" : ""}`}
            style={{ background: "rgba(255,255,255,0.05)" }}
          >
            <div
              className="pointer-events-none absolute -right-2 -top-2 h-10 w-10 rounded-full blur-lg"
              style={{ background: v.color, opacity: 0.5 }}
              aria-hidden="true"
            />
            <span className="relative text-sm">{v.emoji}</span>
            <p className="relative mt-1 text-[11px] font-bold leading-tight text-[#fef4e8]">{v.label}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Hero() {
  return (
    <section className="grain relative flex min-h-[100svh] items-center overflow-hidden">
      {/* Soft white ambient blooms — the main atmosphere (calm, premium) */}
      <div className="glow" style={{ top: "-26%", left: "8%", width: 820, height: 820, background: "#FFFFFF", opacity: 0.1 }} aria-hidden="true" />
      <div className="glow" style={{ bottom: "-26%", right: "0%", width: 660, height: 660, background: "#EFEAFF", opacity: 0.06 }} aria-hidden="true" />
      {/* Colour whispers — just a hint of neon in the corners, no more */}
      <div className="glow animate-glowpulse" style={{ top: "-16%", left: "-12%", width: 360, height: 360, background: "#FF2E93", opacity: 0.07 }} aria-hidden="true" />
      <div className="glow" style={{ bottom: "-20%", right: "-12%", width: 420, height: 420, background: "#FF7A1A", opacity: 0.07 }} aria-hidden="true" />
      <div className="glow" style={{ top: "40%", right: "34%", width: 280, height: 280, background: "#C7FF3C", opacity: 0.08 }} aria-hidden="true" />

      <div className="relative z-10 mx-auto w-full max-w-6xl px-5 pt-24 pb-10 sm:px-6 md:pt-16 md:pb-12">
        {/* Live badge */}
        <motion.div
          {...up(0)}
          className="mb-5 inline-flex items-center gap-2 rounded-full glass px-4 py-2 text-[11px] font-bold uppercase tracking-[0.2em] text-[var(--color-lime)] sm:text-xs"
        >
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--color-lime)] opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--color-lime)]" />
          </span>
          {HERO.eyebrow}
        </motion.div>

        <div className="grid items-center gap-8 md:grid-cols-[1.16fr_0.84fr] md:gap-6">
          {/* ---------- Big type ---------- */}
          <div>
            <h1 className="font-extrabold uppercase leading-[0.86] tracking-tight">
              <motion.span {...up(0.05)} className="block text-[var(--color-ink)]" style={{ fontSize: HEAD }}>
                Nobody pays
              </motion.span>
              <motion.span {...up(0.12)} className="block" style={{ fontSize: HEAD }}>
                <span className="text-[var(--color-ink)]">to be </span>
                <span className="relative inline-block">
                  <span className="text-heat animate-shimmer">#1</span>
                  {/* marker scrawl over #1 — gentle wobble */}
                  <span
                    className="animate-wiggle pointer-events-none absolute -right-3 -top-3 text-base text-[var(--color-amber)] sm:text-lg"
                    style={{ fontFamily: "var(--font-marker)" }}
                  >
                    ₹0!
                  </span>
                </span>
              </motion.span>
              <motion.span {...up(0.19)} className="animate-breathe block text-lime-glow" style={{ fontSize: HEAD }}>
                here.
              </motion.span>
            </h1>

            <motion.p
              {...up(0.28)}
              className="mt-5 max-w-[46ch] text-[1rem] leading-[1.55] text-[var(--color-ink-dim)] sm:text-[1.075rem]"
            >
              {HERO.sub}
            </motion.p>

            {/* Sticker chips for the fineprint */}
            <motion.div {...up(0.34)} className="mt-5 flex flex-wrap gap-2.5">
              {["No ads", "No sponsored spots", "No pay-to-park"].map((t, i) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1.5 rounded-full glass px-3.5 py-1.5 text-[13px] font-bold text-[var(--color-ink)]"
                  style={{ transform: `rotate(${i % 2 ? 1.5 : -1.5}deg)` }}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-lime)]" />
                  {t}
                </span>
              ))}
            </motion.div>

            <motion.div {...up(0.42)} className="mt-6 flex flex-wrap items-center gap-3.5">
              <Button href={BRAND.appUrl} className="px-8 py-4 text-lg">
                {HERO.ctaPrimary}
              </Button>
              <Button as="a" href="#honest" variant="glass" className="px-6 py-4">
                {HERO.ctaSecondary} →
              </Button>
            </motion.div>

            <motion.p {...up(0.5)} className="mt-4 text-sm font-medium text-[var(--color-ink-dim)]">
              {HERO.teaser}
            </motion.p>
          </div>

          {/* ---------- Real app screen in a glass neon phone ---------- */}
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.2, ease: EASE }}
            className="relative flex justify-center"
          >
            <div className="relative animate-floaty">
              {/* ₹0 seal slapped on, rotated */}
              <div className="absolute -bottom-6 -left-6 z-20 rotate-[-13deg] drop-shadow-[0_8px_24px_rgba(255,194,71,0.35)] sm:-left-9">
                <Seal id="seal-hero" size={98} />
              </div>

              <PhoneMockup width={230}>
                <AppScreen />
              </PhoneMockup>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
