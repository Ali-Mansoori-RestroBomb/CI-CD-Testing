'use client';
import { useEffect, useState } from 'react';
import { SITE } from '../../data/site';
import Button from './Button';
import DeviceFrame from './DeviceFrame';
import Waveform from './Waveform';
import { IconMic, IconCheck } from './icons';

/**
 * Looping 4-phase voice-order demo:
 * 0 command types out · 1 waveform listens · 2 order lines land · 3 KOT sent.
 * Under reduced motion, render the completed final state (phase 3) and don't loop.
 */
export default function VoiceHero() {
  const { hero } = SITE;
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      const t = setTimeout(() => setPhase(3), 0); // defer out of effect body
      return () => clearTimeout(t);
    }
    const id = setInterval(() => setPhase((p) => (p + 1) % 4), 1400);
    return () => clearInterval(id);
  }, []);

  const total = hero.orderLines.reduce((sum, l) => sum + l.qty * l.price, 0);

  return (
    <section className="bg-ink text-paper pt-28 pb-20 md:pt-36 md:pb-28">
      <div className="mx-auto max-w-7xl px-6 grid gap-14 lg:grid-cols-2 lg:items-center">
        <div>
          <h1 className="font-heading text-4xl md:text-6xl font-bold leading-[1.05] tracking-tight">
            {hero.headline}
          </h1>
          <p className="mt-6 max-w-xl text-lg text-paper/70">{hero.sub}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button href="/book-demo" track="home_hero">{hero.ctaPrimary}</Button>
            <a href="#voice" className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/20 px-7 py-3.5 font-semibold text-paper hover:border-white/50 transition-colors">
              {hero.ctaSecondary}
            </a>
          </div>
        </div>

        <DeviceFrame kind="tablet" caption="Live at Sip & Kush, Mumbai — watch it in your demo.">
          <div className="p-5 min-h-[320px] flex flex-col gap-4 text-ink">
            {/* command bubble */}
            <div className="flex items-start gap-2 self-end max-w-[92%] rounded-2xl rounded-br-sm bg-ink px-4 py-2.5 text-paper">
              <IconMic width={16} height={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="text-sm leading-snug">{hero.command}</span>
            </div>

            {/* listening waveform */}
            <div className={`flex items-center gap-2 transition-opacity duration-500 ${phase >= 1 ? 'opacity-100' : 'opacity-0'}`}>
              <span className="text-xs font-semibold uppercase tracking-widest text-ink-faint">Listening</span>
              <Waveform tone="accent" bars={16} className="h-6" />
            </div>

            {/* order lines */}
            <div className="mt-1 rounded-xl border border-line divide-y divide-line">
              {hero.orderLines.map((l, i) => (
                <div
                  key={l.name}
                  className={`flex items-center justify-between px-4 py-3 transition-all duration-500 ${
                    phase >= 2 ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'
                  }`}
                  style={{ transitionDelay: `${i * 180}ms` }}
                >
                  <span className="text-sm"><span className="font-semibold">{l.qty}×</span> {l.name}</span>
                  <span className="text-sm tabular-nums text-ink-soft">₹{l.qty * l.price}</span>
                </div>
              ))}
              <div className={`flex items-center justify-between px-4 py-3 font-bold transition-opacity duration-500 ${phase >= 2 ? 'opacity-100' : 'opacity-0'}`}>
                <span className="text-sm">Total</span>
                <span className="text-sm tabular-nums">₹{total}</span>
              </div>
            </div>

            {/* KOT sent pill */}
            <div className={`mt-auto flex items-center gap-2 self-start rounded-full bg-green-500/10 px-3 py-1.5 text-sm font-semibold text-green-700 transition-all duration-500 ${phase >= 3 ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}`}>
              <IconCheck width={16} height={16} /> KOT sent to kitchen
            </div>
          </div>
        </DeviceFrame>
      </div>
    </section>
  );
}
