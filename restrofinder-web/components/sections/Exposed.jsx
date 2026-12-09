"use client";
import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import SectionHeading from "../ui/SectionHeading";
import Seal from "../ui/Seal";
import { EXPOSED } from "@/content/copy";
import { BadgeDollarSign, Heart } from "lucide-react";

const reveal = {
  initial: { opacity: 0, y: 22 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-80px" },
  transition: { duration: 0.55, ease: [0.22, 1, 0.36, 1] },
};

// The anonymised "paid" listings — it doesn't matter who, only who paid.
const SEED = [
  { id: "a", w: 132, hue: "#7E8794", bid: 18 },
  { id: "b", w: 104, hue: "#8A7A6B", bid: 14 },
  { id: "c", w: 120, hue: "#7C6A78", bid: 11 },
  { id: "d", w: 92, hue: "#67738A", bid: 9 },
];
const TAGS = ["Sponsored", "Promoted", "Ad", "Featured"];
const NOTES = ["paid to be #1", "boosted listing", "marketing budget", "paid placement"];

export default function Exposed() {
  const { eyebrow, heading, sub, them, us } = EXPOSED;
  const reduce = useReducedMotion();
  const [items, setItems] = useState(SEED);
  const tick = useRef(0);

  useEffect(() => {
    if (reduce) return;
    const t = setInterval(() => {
      tick.current += 1;
      setItems((prev) => {
        const arr = prev.map((x) => ({ ...x }));
        const last = arr.pop(); // the place at the bottom outbids everyone
        const max = Math.max(...arr.map((a) => a.bid));
        last.bid = max + 1 + (tick.current % 3);
        arr.unshift(last);
        // recycle into a fresh auction round so the numbers stay believable
        if (last.bid > 60) {
          const base = [13, 10, 8, 6];
          return arr.map((it, i) => ({ ...it, bid: base[i] }));
        }
        return arr;
      });
    }, 1900);
    return () => clearInterval(t);
  }, [reduce]);

  return (
    <section id="honest" className="relative overflow-hidden py-20 md:py-28">
      <div className="glow" style={{ top: "10%", right: "-6%", width: 420, height: 420, background: "#C7FF3C", opacity: 0.07 }} aria-hidden="true" />
      <div className="relative z-10 mx-auto max-w-6xl px-5 sm:px-6">
        {/* Heading */}
        <div className="mx-auto mb-14 max-w-3xl text-center">
          <p className="mb-4 text-sm font-extrabold uppercase tracking-[0.2em] text-[var(--color-lime)]">{eyebrow}</p>
          <SectionHeading className="mx-auto max-w-[24ch] uppercase">{heading}</SectionHeading>
          <p className="mt-5 text-lg leading-[1.7] text-[var(--color-ink-dim)]">{sub}</p>
        </div>

        {/* The two lists */}
        <div className="relative grid items-stretch gap-6 md:grid-cols-2 md:gap-10">
          {/* THEM — the live auction */}
          <motion.div {...reveal} className="relative">
            <div className="flex h-full flex-col rounded-3xl glass p-7">
              <div className="mb-6 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2.5">
                  <BadgeDollarSign className="h-5 w-5 text-[var(--color-ink-dim)]" aria-hidden="true" />
                  <span className="text-sm font-extrabold uppercase tracking-wider text-[var(--color-ink-dim)]">{them.label}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider" style={{ background: "rgba(255,77,77,0.14)", color: "#FF7A7A" }}>
                  <span className="h-1.5 w-1.5 rounded-full bg-[#FF5A5A]" style={reduce ? {} : { animation: "glowpulse 1.4s ease-in-out infinite" }} />
                  Live auction
                </span>
              </div>

              <ul className="flex flex-1 flex-col gap-3">
                {items.map((it, i) => (
                  <motion.li
                    layout
                    key={it.id}
                    transition={{ type: "spring", stiffness: 520, damping: 40 }}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3.5"
                  >
                    <div className="flex items-center gap-3">
                      <span className="w-3 text-sm font-extrabold text-white/25">{i + 1}</span>
                      <span aria-hidden="true" className="block h-2.5 rounded-full" style={{ width: it.w, background: it.hue, opacity: 0.5 }} />
                    </div>
                    <span className="flex items-center gap-2 whitespace-nowrap">
                      {i === 0 ? (
                        <motion.span
                          key={it.id + "-stamp"}
                          initial={reduce ? false : { scale: 1.5, rotate: -8, opacity: 0 }}
                          animate={{ scale: 1, rotate: 0, opacity: 1 }}
                          transition={{ type: "spring", stiffness: 600, damping: 18 }}
                          className="rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide"
                          style={{ background: "rgba(255,77,77,0.18)", color: "#FF7A7A" }}
                        >
                          Sponsored
                        </motion.span>
                      ) : (
                        <span className="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white/30" style={{ background: "rgba(255,255,255,0.04)" }}>
                          {TAGS[i]}
                        </span>
                      )}
                      <span className="w-14 text-right font-mono text-[11px] tabular-nums text-white/40" style={{ fontFamily: "ui-monospace, monospace" }}>
                        ₹{it.bid}k bid
                      </span>
                    </span>
                  </motion.li>
                ))}
              </ul>

              <p className="mt-6 text-sm font-semibold text-[var(--color-ink-dim)]">{them.caption}</p>
            </div>
          </motion.div>

          {/* US — the calm truth */}
          <motion.div {...reveal} transition={{ ...reveal.transition, delay: 0.12 }} className="relative">
            <div className="relative flex h-full flex-col overflow-hidden rounded-3xl glass-strong p-7" style={{ borderColor: "rgba(199,255,60,0.35)", boxShadow: "0 18px 60px -18px rgba(199,255,60,0.3)" }}>
              <div aria-hidden="true" className="pointer-events-none absolute -right-5 -top-5 opacity-[0.16]">
                <Seal id="seal-exposed" size={150} />
              </div>

              <div className="mb-6 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2.5">
                  <Heart className="h-5 w-5" style={reduce ? { color: "var(--color-lime)" } : { color: "var(--color-lime)", animation: "breathe 2.6s ease-in-out infinite" }} aria-hidden="true" fill="currentColor" />
                  <span className="text-sm font-extrabold uppercase tracking-wider text-[var(--color-lime)]">{us.label}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider" style={{ background: "rgba(199,255,60,0.14)", color: "var(--color-lime)" }}>
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-lime)]" />
                  Steady
                </span>
              </div>

              <div className="flex flex-1 flex-col justify-center">
                <div className="rounded-2xl border p-5" style={{ borderColor: "rgba(199,255,60,0.25)", background: "rgba(199,255,60,0.06)" }}>
                  <div className="flex items-start gap-3">
                    <span className="text-sm font-extrabold text-[var(--color-lime)]">1</span>
                    <div>
                      <h3 className="text-lg font-extrabold leading-snug text-[var(--color-ink)]">{us.pick.title}</h3>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {us.pick.tags.map((t) => (
                          <span key={t} className="rounded-full px-3 py-1 text-[11px] font-extrabold" style={{ background: "rgba(199,255,60,0.16)", color: "var(--color-lime)" }}>
                            {t}
                          </span>
                        ))}
                      </div>
                      <p className="mt-3 text-sm leading-relaxed text-[var(--color-ink-dim)]">{us.pick.note}</p>
                      <p className="mt-3 text-[13px] font-bold text-[var(--color-ink)]">{us.pick.stat}</p>
                    </div>
                  </div>
                </div>
              </div>

              <p className="mt-6 text-sm font-bold text-[var(--color-ink)]">{us.caption}</p>
            </div>
          </motion.div>

          {/* vs divider */}
          <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 hidden -translate-x-1/2 -translate-y-1/2 md:block">
            <div className="flex h-14 w-14 items-center justify-center rounded-full text-base font-extrabold italic shadow-[0_0_30px_rgba(199,255,60,0.5)]" style={{ background: "var(--color-bg)", border: "2px solid var(--color-lime)", color: "var(--color-lime)" }}>
              vs
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
