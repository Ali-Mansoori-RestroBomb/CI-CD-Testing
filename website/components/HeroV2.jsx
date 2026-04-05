'use client';
import { motion } from 'framer-motion';

export default function HeroV2() {
  return (
    <section className="relative min-h-screen flex flex-col items-center justify-center text-center px-6 pt-28 pb-16 overflow-hidden">
      {/* Animated grid */}
      <div className="hero-grid-bg absolute inset-0" />

      {/* Floating orbs */}
      <div
        className="absolute top-[20%] left-[30%] w-[500px] h-[500px] rounded-full blur-[80px] pointer-events-none"
        style={{ background: 'rgba(234,88,12,0.08)', animation: 'orbFloat1 12s ease-in-out infinite' }}
      />
      <div
        className="absolute bottom-[20%] right-[20%] w-[300px] h-[300px] rounded-full blur-[80px] pointer-events-none"
        style={{ background: 'rgba(234,88,12,0.05)', animation: 'orbFloat2 10s ease-in-out infinite' }}
      />
      <div
        className="absolute top-[40%] right-[30%] w-[200px] h-[200px] rounded-full blur-[80px] pointer-events-none"
        style={{ background: 'rgba(255,255,255,0.03)', animation: 'orbFloat1 14s ease-in-out infinite reverse' }}
      />

      {/* Scan line */}
      <div
        className="absolute left-0 right-0 h-px pointer-events-none"
        style={{
          background: 'linear-gradient(90deg, transparent, rgba(234,88,12,0.15), transparent)',
          animation: 'scanDown 6s linear infinite',
        }}
      />

      {/* Content */}
      <div className="relative z-10">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
          className="mb-9 inline-flex items-center gap-2 rounded-full border border-primary-600/25 bg-primary-600/[0.06] px-[18px] py-[7px]"
        >
          <span
            className="h-1.5 w-1.5 rounded-full bg-primary-600"
            style={{ animation: 'badgePulse 2s infinite' }}
          />
          <span className="text-[11px] font-semibold text-primary-600 tracking-wide">
            Powered by Sling AI
          </span>
        </motion.div>

        <motion.h1
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.15 }}
          className="mb-7 text-[clamp(44px,7.5vw,88px)] font-bold tracking-[-3px] leading-[1.0]"
        >
          Your Restaurant.
          <br />
          Now Has a{' '}
          <em className="not-italic bg-gradient-to-br from-primary-600 to-primary-400 bg-clip-text text-transparent">
            Brain.
          </em>
        </motion.h1>

        <motion.p
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.4 }}
          className="mb-11 text-lg text-white/35 max-w-[400px] mx-auto leading-relaxed"
        >
          One QR. Zero app downloads.
          <br />
          It thinks, so you don&apos;t have to.
        </motion.p>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, delay: 0.6 }}
          className="flex flex-col sm:flex-row gap-3 justify-center items-center"
        >
          <a
            href="#lead-form"
            className="rounded-full bg-primary-600 px-8 py-3.5 text-sm font-semibold text-white shadow-[0_0_30px_rgba(234,88,12,0.2)] transition-all hover:scale-[1.03] hover:shadow-[0_0_50px_rgba(234,88,12,0.3)]"
          >
            Book a 15-min Demo
          </a>
          <a
            href="#brain"
            className="rounded-full border border-white/12 px-8 py-3.5 text-sm font-medium text-white/70 transition-all hover:border-white/30 hover:text-white"
          >
            See How It Works
          </a>
        </motion.div>
      </div>
    </section>
  );
}
