'use client';
import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Image from 'next/image';
import Button from './ui/Button';
import { useSegment, SEGMENTS } from '../context/SegmentContext';

/* ── Animated flow steps — QSR vs Restaurant ── */
const FLOW_STEPS_QSR = [
  { emoji: '📱', label: 'Scan' },
  { emoji: '🛒', label: 'Order' },
  { emoji: '🍳', label: 'Cook' },
  { emoji: '🔔', label: 'Ready' },
  { emoji: '✅', label: 'Pick up' },
];
const FLOW_STEPS_RESTAURANT = [
  { emoji: '📱', label: 'Scan' },
  { emoji: '🤖', label: 'AI Picks' },
  { emoji: '🛒', label: 'Order' },
  { emoji: '🍳', label: 'Cook' },
  { emoji: '✅', label: 'Served' },
];

function FlowPipeline({ steps }) {
  const [active, setActive] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setActive((prev) => (prev + 1) % steps.length);
    }, 2000);
    return () => clearInterval(interval);
  }, [steps.length]);

  return (
    <div className="flex items-center justify-center gap-1.5 sm:gap-3">
      {steps.map((step, i) => {
        const isActive = i === active;
        const isPast = i < active;
        return (
          <div key={i} className="flex items-center gap-1.5 sm:gap-3">
            <motion.div
              animate={{
                scale: isActive ? 1.1 : 1,
                opacity: isActive ? 1 : isPast ? 0.6 : 0.3,
              }}
              transition={{ type: 'spring', stiffness: 300, damping: 20 }}
              className="flex flex-col items-center gap-0.5 sm:gap-1"
            >
              <div
                className="flex h-9 w-9 sm:h-11 sm:w-11 items-center justify-center rounded-lg sm:rounded-xl text-base sm:text-lg transition-all"
                style={{
                  background: isActive ? 'rgba(234,88,12,0.15)' : 'rgba(255,255,255,0.04)',
                  border: isActive ? '1.5px solid #ea580c' : '1.5px solid transparent',
                }}
              >
                {step.emoji}
              </div>
              <span className={`text-[8px] sm:text-[10px] font-medium ${isActive ? 'text-white' : 'text-white/25'}`}>
                {step.label}
              </span>
            </motion.div>
            {i < steps.length - 1 && (
              <div className={`h-px w-2 sm:w-5 mb-3 sm:mb-4 ${isPast ? 'bg-white/30' : 'bg-white/10'}`} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ── Rotating value props — segment-aware ── */
const TAGLINES_QSR = [
  'Zero queue lines at peak',
  '15–30% higher AOV with smart upsell',
  'Setup in 2 minutes',
  'No app download. Just scan.',
  'Combo deals that actually convert',
];
const TAGLINES_RESTAURANT = [
  'Orders go straight to the kitchen',
  'AI suggests what customers love',
  'Zero app downloads. Just scan.',
  'Your data, your customers',
  'Kitchen gets orders in real-time',
];

function RotatingTagline({ taglines }) {
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setIdx((p) => (p + 1) % taglines.length), 3000);
    return () => clearInterval(interval);
  }, [taglines.length]);

  return (
    <div className="h-6 sm:h-7 overflow-hidden">
      <AnimatePresence mode="wait">
        <motion.span
          key={idx}
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -20, opacity: 0 }}
          transition={{ duration: 0.4 }}
          className="block text-sm sm:text-base text-primary-400 font-semibold"
        >
          {taglines[idx]}
        </motion.span>
      </AnimatePresence>
    </div>
  );
}

/* ── Main Hero ── */
const HERO_QSR = {
  badge: 'Built for QSR & Cafes',
  headline: 'Increase Order Value and Serve Customers Faster',
  subtitle: 'RestroBomb is a smart ordering system that lets customers order instantly from their phone while helping cafés increase order value, improve table turnover, and run smoother operations.',
  ctaPrimary: 'Get a 5-Minute Demo',
  ctaSecondary: 'See How It Works',
  proof: ['Zero queue lines', '15–30% higher AOV', 'Setup in 2 min'],
};
const HERO_RESTAURANT = {
  badge: 'Powered by AI — Now live',
  headline: 'Every Table Gets an AI Waiter. Every Owner Gets Superpowers.',
  subtitle: 'One QR code replaces your entire front-of-house. AI handles the rest.',
  ctaPrimary: 'Get Started — ₹999/mo',
  ctaSecondary: 'See How It Works',
  proof: ['50+ restaurants', 'No app download', 'No hardware'],
};

export default function Hero() {
  const { segment, isQSR } = useSegment();
  const copy = isQSR ? HERO_QSR : HERO_RESTAURANT;
  const flowSteps = isQSR ? FLOW_STEPS_QSR : FLOW_STEPS_RESTAURANT;
  const taglines = isQSR ? TAGLINES_QSR : TAGLINES_RESTAURANT;

  return (
    <section className="hero-gradient relative min-h-screen overflow-hidden">
      {/* Particles — hidden on mobile for clean look */}
      <div className="hidden sm:block">
        <div className="particle particle-1" />
        <div className="particle particle-2" />
        <div className="particle particle-3" />
        <div className="particle particle-4" />
        <div className="particle particle-5" />
        <div className="particle particle-6" />
      </div>

      {/* Gradient orb */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[500px] sm:w-[800px] h-[500px] sm:h-[800px] rounded-full bg-primary-600/[0.07] blur-[120px] pointer-events-none" />

      <div className="relative mx-auto flex min-h-screen max-w-7xl flex-col items-center justify-center gap-10 px-5 pt-24 pb-24 lg:flex-row lg:gap-16 lg:pt-28 lg:pb-16">
        {/* ── Left: Copy ── */}
        <div className="flex-1 text-center lg:text-left">
          {/* Badge */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="mb-5 sm:mb-6 inline-flex items-center gap-2 rounded-full border border-primary-600/30 bg-primary-600/10 px-3.5 py-1.5"
          >
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary-500 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary-500" />
            </span>
            <span className="text-[11px] sm:text-xs font-semibold text-primary-400">{copy.badge}</span>
          </motion.div>

          {/* Headline */}
          <motion.h1
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.15 }}
            className="mb-4 text-[2rem] leading-[1.1] font-extrabold tracking-tight text-white sm:text-5xl md:text-6xl lg:text-7xl"
          >
            {isQSR ? (
              <>
                Increase Order Value and{' '}
                <br className="hidden sm:block" />
                <span className="gradient-text">Serve Customers Faster</span>
              </>
            ) : (
              <>
                Every Table Gets{' '}
                <br className="hidden sm:block" />
                an <span className="gradient-text">AI Waiter.</span>{' '}
                <br className="hidden sm:block" />
                Every Owner Gets{' '}
                <br className="hidden sm:block" />
                <span className="gradient-text">Superpowers.</span>
              </>
            )}
          </motion.h1>

          {/* Subtitle */}
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, delay: 0.4 }}
            className="mb-2 text-base sm:text-lg text-white/50 max-w-lg mx-auto lg:mx-0"
          >
            {copy.subtitle}
          </motion.p>

          {/* Rotating tagline */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.6 }}
            className="mb-7 sm:mb-8"
          >
            <RotatingTagline taglines={taglines} />
          </motion.div>

          {/* CTAs */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.7, duration: 0.5 }}
            className="mb-7 sm:mb-8 flex flex-col gap-3 sm:flex-row sm:justify-center lg:justify-start"
          >
            <Button href="#lead-form" variant="primary" className="text-base sm:text-lg px-8 sm:px-10 py-3.5 sm:py-4">
              {copy.ctaPrimary}
            </Button>
            <Button href="#features" variant="ghost" className="text-base sm:text-lg px-6 sm:px-8 py-3.5 sm:py-4 border border-white/10">
              {copy.ctaSecondary}
            </Button>
          </motion.div>

          {/* Social proof */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 1 }}
            className="flex flex-wrap items-center justify-center gap-3 sm:gap-6 lg:justify-start"
          >
            {copy.proof.map((item, i) => (
              <span key={i} className="text-[11px] sm:text-xs text-white/40">
                {item}
                {i < copy.proof.length - 1 && <span className="hidden sm:inline mx-1">·</span>}
              </span>
            ))}
          </motion.div>
        </div>

        {/* ── Right: Phone + floating cards (hidden on mobile, shown lg+) ── */}
        <motion.div
          initial={{ opacity: 0, x: 60 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.8, delay: 0.3 }}
          className="relative flex-shrink-0 hidden lg:block"
        >
          <div className="relative">
            <div className="absolute -inset-12 rounded-full bg-primary-600/15 blur-[80px]" />

            <div className="relative w-[300px]">
              <div className="phone-frame">
                <div className="phone-notch" />
                <div className="phone-screen relative">
                  <Image
                    src="/screenshots/waiter.png"
                    alt="RestroBomb AI Waiter"
                    fill
                    className="object-cover object-top"
                    sizes="300px"
                    priority
                  />
                </div>
              </div>
            </div>

            {/* Floating order card */}
            <motion.div
              initial={{ opacity: 0, x: 30 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 1.2, duration: 0.6 }}
              className="absolute -right-16 top-16 z-20"
            >
              <div className="rounded-xl bg-white/95 backdrop-blur-sm shadow-2xl p-3 border border-gray-100">
                <div className="flex items-center gap-2 mb-1">
                  <div className="h-6 w-6 rounded-full bg-green-100 flex items-center justify-center">
                    <svg className="h-3.5 w-3.5 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                    </svg>
                  </div>
                  <span className="text-xs font-semibold text-gray-800">New Order!</span>
                </div>
                <p className="text-[10px] text-gray-500">Table 3 · Butter Chicken ×2</p>
                <p className="text-[10px] font-semibold text-primary-600">₹360 · ~12 min ETA</p>
              </div>
            </motion.div>

            {/* AI chat bubble */}
            <motion.div
              initial={{ opacity: 0, x: -30 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 1.5, duration: 0.6 }}
              className="absolute -left-20 bottom-32 z-20"
            >
              <div className="rounded-xl bg-primary-600 shadow-2xl shadow-primary-600/30 p-3 max-w-[180px]">
                <p className="text-[10px] text-white/70 mb-0.5 font-medium">AI WAITER</p>
                <p className="text-xs text-white leading-snug">
                  &quot;Try the Paneer Tikka — it&apos;s our #1 rated dish!&quot;
                </p>
              </div>
            </motion.div>

            {/* Value badge */}
            <motion.div
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 1.8, duration: 0.5 }}
              className="absolute -right-12 bottom-12 z-20"
            >
              <div className="rounded-xl bg-green-500/90 backdrop-blur-sm shadow-lg px-3 py-2">
                <p className="text-[10px] text-green-100 font-medium">Higher AOV</p>
                <p className="text-sm font-bold text-white">Smart upsell</p>
              </div>
            </motion.div>
          </div>
        </motion.div>

        {/* ── Mobile-only: compact visual strip (segment-aware) ── */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.8, duration: 0.6 }}
          className="flex lg:hidden gap-3 w-full max-w-sm mx-auto"
        >
          {isQSR ? (
            <>
              <div className="flex-1 rounded-xl bg-primary-600/10 p-3">
                <p className="text-[10px] text-primary-400/70 font-medium">Queue</p>
                <p className="text-lg font-bold text-primary-400">Zero</p>
                <p className="text-[10px] text-primary-400/50">lines at peak</p>
              </div>
              <div className="flex-1 rounded-xl bg-green-500/10 p-3">
                <p className="text-[10px] text-green-400/70 font-medium">AOV</p>
                <p className="text-lg font-bold text-green-400">15–30%</p>
                <p className="text-[10px] text-green-400/50">higher</p>
              </div>
              <div className="flex-1 rounded-xl bg-white/[0.05] p-3">
                <p className="text-[10px] text-white/40 font-medium">Setup</p>
                <p className="text-lg font-bold text-white">&lt;2m</p>
                <p className="text-[10px] text-white/30">to go live</p>
              </div>
            </>
          ) : (
            <>
              <div className="flex-1 rounded-xl bg-primary-600/10 p-3">
                <p className="text-[10px] text-primary-400/70 font-medium">Orders</p>
                <p className="text-lg font-bold text-primary-400">To kitchen</p>
                <p className="text-[10px] text-primary-400/50">direct</p>
              </div>
              <div className="flex-1 rounded-xl bg-green-500/10 p-3">
                <p className="text-[10px] text-green-400/70 font-medium">Your data</p>
                <p className="text-lg font-bold text-green-400">Your rules</p>
                <p className="text-[10px] text-green-400/50">own customers</p>
              </div>
              <div className="flex-1 rounded-xl bg-white/[0.05] p-3">
                <p className="text-[10px] text-white/40 font-medium">Setup</p>
                <p className="text-lg font-bold text-white">&lt;2m</p>
                <p className="text-[10px] text-white/30">to go live</p>
              </div>
            </>
          )}
        </motion.div>
      </div>

      {/* ── Flow pipeline bar ── */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1.2, duration: 0.6 }}
        className="absolute bottom-4 sm:bottom-6 left-0 right-0 flex justify-center px-3 sm:px-4"
      >
        <div className="rounded-xl sm:rounded-2xl bg-white/[0.04] backdrop-blur-sm px-3 sm:px-8 py-3 sm:py-4">
          <FlowPipeline steps={flowSteps} />
        </div>
      </motion.div>
    </section>
  );
}
