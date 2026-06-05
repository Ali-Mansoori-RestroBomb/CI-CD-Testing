"use client";
import { motion } from "framer-motion";
import Button from "../ui/Button";
import PhoneMockup from "../ui/PhoneMockup";
import { HERO, BRAND } from "@/content/copy";

export default function Hero() {
  return (
    <section className="relative overflow-hidden">
      {/* Subtle warm texture gradient */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "radial-gradient(ellipse 80% 60% at 60% 20%, rgba(161,98,7,0.07) 0%, transparent 70%)",
        }}
      />
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 md:grid-cols-2 md:py-28">
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
        >
          <p className="mb-5 text-sm font-semibold uppercase tracking-widest text-[var(--color-accent)]">
            {HERO.eyebrow}
          </p>
          <h1
            className="text-[2.75rem] leading-[1.04] tracking-tight sm:text-5xl md:text-[3.5rem]"
            style={{ fontFamily: "var(--font-serif)" }}
          >
            {HERO.headline}
          </h1>
          <p className="mt-6 max-w-[52ch] text-[1.125rem] leading-[1.7] text-[var(--color-secondary)]">
            {HERO.sub}
          </p>
          <p className="mt-3 font-semibold text-[var(--color-primary)]">{HERO.fineprint}</p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Button href={BRAND.appUrl}>{HERO.ctaPrimary}</Button>
            <Button as="a" href="#trust" variant="ghost">
              {HERO.ctaSecondary} →
            </Button>
          </div>
          <p className="mt-5 text-sm text-[var(--color-secondary)]">{HERO.teaser}</p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.65, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
          className="flex justify-center"
        >
          <PhoneMockup>
            <div className="flex h-full flex-col bg-[var(--color-background)]">
              {/* Mocked search bar */}
              <div className="border-b border-[var(--color-border)] px-4 py-3">
                <div className="flex items-center gap-2 rounded-full bg-white border border-[var(--color-border)] px-4 py-2.5 shadow-sm">
                  <svg
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-[var(--color-accent)]"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    viewBox="0 0 24 24"
                  >
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.35-4.35" />
                  </svg>
                  <span className="text-xs text-[var(--color-secondary)]">
                    date night in Bandra...
                  </span>
                </div>
              </div>
              {/* Mocked result cards */}
              <div className="flex-1 space-y-2 overflow-hidden p-3">
                {[
                  { name: "The Table", tag: "Hidden gem", dist: "0.4 km" },
                  { name: "Bastian", tag: "Most loved", dist: "1.1 km" },
                  { name: "Pali Bhavan", tag: "Honest pick", dist: "0.8 km" },
                ].map((r, i) => (
                  <div
                    key={i}
                    className="rounded-xl border border-[var(--color-border)] bg-white p-3 shadow-sm"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--color-primary)]">
                        {r.name}
                      </span>
                      <span className="text-[10px] text-[var(--color-secondary)]">{r.dist}</span>
                    </div>
                    <span
                      className="mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-medium"
                      style={{ background: "rgba(161,98,7,0.1)", color: "#A16207" }}
                    >
                      {r.tag}
                    </span>
                  </div>
                ))}
              </div>
              {/* Bottom label */}
              <div className="border-t border-[var(--color-border)] px-4 py-2 text-center">
                <span
                  className="text-[10px] font-semibold uppercase tracking-widest"
                  style={{ color: "#A16207" }}
                >
                  RestroFinder
                </span>
              </div>
            </div>
          </PhoneMockup>
        </motion.div>
      </div>
    </section>
  );
}
