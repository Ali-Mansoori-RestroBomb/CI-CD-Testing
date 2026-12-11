# Website Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `restrobomb.com` from a boxy SaaS template into a cinematic, Apple-meets-Linear marketing site with dark hero, matrix-style pain section, parallax brain showcase, and minimal lead capture form.

**Architecture:** Rewrite homepage components in the existing Next.js 16 `website/` directory. Dark sections (hero, pain, CTA, footer) use black backgrounds with animated grid/orbs. Light sections (brain, features, stats, pricing) use `#fafafa`. SegmentContext is removed from the homepage — unified messaging. Existing blog, vs/, features/, pricing pages keep their routes but get restyled incrementally (not in this plan).

**Tech Stack:** Next.js 16, Tailwind 4, Framer Motion, CSS keyframe animations, Intersection Observer

**Spec:** `docs/superpowers/specs/2026-04-05-website-redesign.md`

---

## File Map

### New files
- `website/components/HeroV2.jsx` — dark hero with grid bg, orbs, scanline, badge, headline, CTAs
- `website/components/PhoneShowcase.jsx` — 3 floating phone mockups below hero
- `website/components/PainSection.jsx` — matrix-style falling text bg, 4 pain cards
- `website/components/BrainSection.jsx` — parallax scroll: sticky phone + step text
- `website/components/FeatureRows.jsx` — alternating image/text feature showcases
- `website/components/StatsBar.jsx` — 3 stat numbers
- `website/components/PricingMinimal.jsx` — 3-tier minimal pricing for homepage
- `website/components/CTAForm.jsx` — dark CTA section with inline lead form
- `website/components/FooterV2.jsx` — minimal dark footer
- `website/components/NavbarV2.jsx` — dark glassmorphism nav

### Modified files
- `website/app/page.js` — replace all section imports with new components
- `website/app/globals.css` — add animation keyframes, dark theme tokens, matrix/grid/orb styles
- `website/app/layout.js` — remove SegmentProvider wrapper from homepage (keep for /pricing page)

### Untouched (keep as-is for now)
- `website/app/blog/`, `website/app/pricing/`, `website/app/vs/`, `website/app/features/`
- `website/components/ui/Button.jsx`, `website/components/ui/ScrollReveal.jsx`
- `website/data/pricing.js`, `website/context/SegmentContext.jsx`

---

### Task 1: Update globals.css with dark theme tokens and animations

**Files:**
- Modify: `website/app/globals.css`

- [ ] **Step 1: Replace globals.css with new theme tokens and keyframes**

```css
@import "tailwindcss";

@theme inline {
  --color-primary-50: #fff7ed;
  --color-primary-100: #ffedd5;
  --color-primary-200: #fed7aa;
  --color-primary-300: #fdba74;
  --color-primary-400: #fb923c;
  --color-primary-500: #f97316;
  --color-primary-600: #ea580c;
  --color-primary-700: #c2410c;
  --color-primary-800: #9a3412;
  --color-primary-900: #7c2d12;

  --color-surface: #fafafa;
  --color-surface-secondary: #ffffff;
  --color-text-primary: #1d1d1f;
  --color-text-secondary: #6e6e73;
  --color-text-tertiary: #86868b;

  --color-dark: #000000;
  --color-dark-surface: #0a0a0a;
  --color-dark-card: #111111;
  --color-dark-border: #161616;

  --font-sans: var(--font-body), ui-sans-serif, system-ui, sans-serif;
}

html {
  scroll-behavior: smooth;
}

body {
  background: #000000;
  color: #ffffff;
  font-family: var(--font-body), ui-sans-serif, system-ui, sans-serif;
  overflow-x: hidden;
}

h1, h2, h3, h4, h5, h6 {
  font-family: var(--font-heading), var(--font-body), ui-sans-serif, system-ui, sans-serif;
}

/* ── Hero grid background ── */
.hero-grid-bg {
  background-image:
    linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px);
  background-size: 60px 60px;
  mask-image: radial-gradient(ellipse 60% 60% at 50% 50%, black 20%, transparent 70%);
  -webkit-mask-image: radial-gradient(ellipse 60% 60% at 50% 50%, black 20%, transparent 70%);
  animation: gridPulse 8s ease-in-out infinite;
}
@keyframes gridPulse { 0%,100% { opacity:0.6; } 50% { opacity:1; } }

/* ── Floating orbs ── */
@keyframes orbFloat1 { 0%,100% { transform:translate(0,0); } 50% { transform:translate(30px,-40px); } }
@keyframes orbFloat2 { 0%,100% { transform:translate(0,0); } 50% { transform:translate(-20px,30px); } }

/* ── Hero scan line ── */
@keyframes scanDown {
  0% { top:-5%; opacity:0; }
  10% { opacity:1; }
  90% { opacity:1; }
  100% { top:105%; opacity:0; }
}

/* ── Badge pulse dot ── */
@keyframes badgePulse {
  0%,100% { opacity:1; box-shadow:0 0 0 0 rgba(234,88,12,0.4); }
  50% { opacity:0.6; box-shadow:0 0 0 8px rgba(234,88,12,0); }
}

/* ── Matrix fall ── */
@keyframes matrixFall {
  0% { transform:translateY(-100%); }
  100% { transform:translateY(200vh); }
}

/* ── Pain card glitch dot ── */
@keyframes glitchDot {
  0%,92%,100% { opacity:1; }
  93% { opacity:0; transform:translateX(2px); }
  96% { opacity:1; transform:translateX(-1px); }
  97% { opacity:0; }
  98% { opacity:1; transform:translateX(0); }
}

/* ── Phone mockup (updated for dark) ── */
.phone-frame {
  border-radius: 2rem;
  border: 5px solid #1c1c1e;
  overflow: hidden;
  box-shadow: 0 40px 80px rgba(0,0,0,0.6), 0 0 0 1px rgba(255,255,255,0.06);
}
.phone-frame-light {
  border-color: #e0e0e0;
  box-shadow: 0 40px 80px rgba(0,0,0,0.1), 0 0 0 1px rgba(0,0,0,0.06);
}

/* ── Scroll chevron ── */
@keyframes bounce-down {
  0%, 100% { transform: translateY(0); opacity: 0.6; }
  50% { transform: translateY(8px); opacity: 1; }
}
.scroll-chevron {
  animation: bounce-down 2s ease-in-out infinite;
}
```

- [ ] **Step 2: Verify build still works**

Run: `cd website && npm run build 2>&1 | tail -5`
Expected: Build succeeds (warnings OK, no errors)

- [ ] **Step 3: Commit**

```bash
git add website/app/globals.css
git commit -m "style: update globals.css with dark theme tokens and animation keyframes"
```

---

### Task 2: Create NavbarV2

**Files:**
- Create: `website/components/NavbarV2.jsx`

- [ ] **Step 1: Create the navbar component**

```jsx
'use client';
import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Image from 'next/image';

const NAV_LINKS = [
  { label: 'Features', href: '/#features' },
  { label: 'Pricing', href: '/#pricing' },
  { label: 'Blog', href: '/blog' },
];

export default function NavbarV2() {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 50);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [mobileOpen]);

  return (
    <>
      <motion.nav
        initial={{ y: -100 }}
        animate={{ y: 0 }}
        transition={{ duration: 0.6, ease: 'easeOut' }}
        className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
          scrolled
            ? 'bg-black/60 backdrop-blur-2xl border-b border-white/[0.04]'
            : 'bg-transparent'
        }`}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-5">
          <a href="/" className="flex items-center gap-2.5">
            <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-primary-600 to-primary-400" />
            <span className="text-base font-semibold tracking-tight text-white">RestroBomb</span>
          </a>

          <div className="hidden items-center gap-8 md:flex">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-[13px] text-white/40 transition-colors hover:text-white"
              >
                {link.label}
              </a>
            ))}
            <a
              href="#lead-form"
              className="rounded-full bg-primary-600 px-5 py-2 text-xs font-semibold text-white transition-all hover:bg-primary-700"
            >
              Book Demo
            </a>
          </div>

          <button
            onClick={() => setMobileOpen(!mobileOpen)}
            className="flex flex-col gap-1.5 md:hidden"
            aria-label="Toggle menu"
          >
            <motion.span animate={mobileOpen ? { rotate: 45, y: 6 } : { rotate: 0, y: 0 }} className="block h-0.5 w-5 bg-white" />
            <motion.span animate={mobileOpen ? { opacity: 0 } : { opacity: 1 }} className="block h-0.5 w-5 bg-white" />
            <motion.span animate={mobileOpen ? { rotate: -45, y: -6 } : { rotate: 0, y: 0 }} className="block h-0.5 w-5 bg-white" />
          </button>
        </div>
      </motion.nav>

      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, x: '100%' }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: '100%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            className="fixed inset-0 z-40 bg-black pt-24 px-8 md:hidden"
          >
            <div className="flex flex-col gap-8">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileOpen(false)}
                  className="text-2xl font-semibold text-white/60 hover:text-white"
                >
                  {link.label}
                </a>
              ))}
              <a
                href="#lead-form"
                onClick={() => setMobileOpen(false)}
                className="mt-4 inline-flex items-center justify-center rounded-full bg-primary-600 px-8 py-3.5 text-base font-semibold text-white"
              >
                Book Demo
              </a>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add website/components/NavbarV2.jsx
git commit -m "feat: create NavbarV2 — dark glassmorphism nav"
```

---

### Task 3: Create HeroV2 with animated background

**Files:**
- Create: `website/components/HeroV2.jsx`

- [ ] **Step 1: Create the hero component**

```jsx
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
          className="flex gap-3 justify-center"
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
```

- [ ] **Step 2: Commit**

```bash
git add website/components/HeroV2.jsx
git commit -m "feat: create HeroV2 — animated grid, orbs, scanline, gradient text"
```

---

### Task 4: Create PhoneShowcase

**Files:**
- Create: `website/components/PhoneShowcase.jsx`

- [ ] **Step 1: Create the phone showcase component**

```jsx
'use client';
import { motion } from 'framer-motion';
import Image from 'next/image';

const PHONES = [
  { src: '/screenshots/menu.png', alt: 'QR Menu', delay: 0.2 },
  { src: '/screenshots/waiter.png', alt: 'AI Waiter', delay: 0, elevated: true },
  { src: '/screenshots/order.png', alt: 'Order Tracking', delay: 0.4 },
];

export default function PhoneShowcase() {
  return (
    <div className="relative flex justify-center gap-5 px-6 pb-36">
      {/* Glow under phones */}
      <div className="absolute bottom-10 left-1/2 -translate-x-1/2 w-[80%] h-[200px] bg-[radial-gradient(ellipse,rgba(234,88,12,0.06),transparent_70%)] pointer-events-none" />

      {PHONES.map((phone) => (
        <motion.div
          key={phone.alt}
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.8 + phone.delay, ease: 'easeOut' }}
          className={`relative w-[180px] sm:w-[200px] rounded-[28px] border-[5px] border-[#1c1c1e] overflow-hidden shadow-[0_40px_80px_rgba(0,0,0,0.6),0_0_0_1px_rgba(255,255,255,0.06)] transition-transform duration-500 hover:-translate-y-2 ${
            phone.elevated ? '-translate-y-6 z-10 sm:w-[220px]' : ''
          }`}
        >
          <Image
            src={phone.src}
            alt={phone.alt}
            width={440}
            height={954}
            className="w-full block"
            priority={phone.elevated}
          />
        </motion.div>
      ))}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add website/components/PhoneShowcase.jsx
git commit -m "feat: create PhoneShowcase — 3 floating phone mockups"
```

---

### Task 5: Create PainSection with matrix effect

**Files:**
- Create: `website/components/PainSection.jsx`

- [ ] **Step 1: Create the pain section component**

```jsx
'use client';
import { motion } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';

const MATRIX_COLS = [
  { words: 'Dead hours\nEmpty cafe\nNo plan\nRevenue lost\n3 PM\nZero traffic\nNo offer', left: '5%', duration: '8s', delay: '0s' },
  { words: 'Wrong order\nPaper chaos\nRefund\nCustomer angry\nGalat order', left: '15%', duration: '12s', delay: '2s' },
  { words: 'Staff left\nMemory gone\nRegular who?\nNo history', left: '28%', duration: '9s', delay: '4s' },
  { words: 'Peak hour\nKitchen jam\nWhat first?\nConfusion', left: '40%', duration: '11s', delay: '1s' },
  { words: 'Paneer expiry\nWaste daily\nNo alerts\nMoney lost', left: '52%', duration: '7s', delay: '3s' },
  { words: 'No upsell\nZero combo\nRevenue leak\nEvery table', left: '65%', duration: '10s', delay: '5s' },
  { words: 'Offers?\nKab?\nKya?\nKoi nahi sochta', left: '78%', duration: '13s', delay: '2s' },
  { words: 'Churn\nLost regular\nNo win-back\nGone forever', left: '90%', duration: '9s', delay: '4s' },
];

const PAINS = [
  { title: 'Dead hours', quote: '"3 PM — cafe is empty. No plan. No offer. Just staring at empty tables."' },
  { title: 'Order chaos', quote: '"Captain writes on paper. Wrong item goes. Customer never comes back."' },
  { title: 'Regulars vanish', quote: '"New staff. Customer history? Gone. Your best customer feels like a stranger."' },
  { title: 'Kitchen panic', quote: '"Rush hour. 12 orders. Nobody knows what to make first. Pure chaos."' },
];

export default function PainSection() {
  return (
    <section className="relative py-40 px-6 overflow-hidden">
      {/* Matrix background */}
      <div className="absolute inset-0 opacity-[0.12] pointer-events-none overflow-hidden">
        {MATRIX_COLS.map((col, i) => (
          <div
            key={i}
            className="absolute top-[-100%] font-mono text-sm text-primary-600 leading-relaxed opacity-60"
            style={{
              left: col.left,
              writingMode: 'vertical-lr',
              animation: `matrixFall ${col.duration} linear infinite`,
              animationDelay: col.delay,
              whiteSpace: 'pre',
            }}
          >
            {col.words}
          </div>
        ))}
      </div>

      {/* Content */}
      <div className="relative z-10 max-w-[900px] mx-auto">
        <ScrollReveal>
          <p className="text-xs font-bold tracking-[2px] uppercase text-primary-600 text-center mb-4">
            Sound familiar?
          </p>
          <h2 className="text-[clamp(32px,5vw,56px)] font-bold tracking-[-1.5px] leading-[1.1] text-center mb-[72px]">
            Every restaurant owner
            <br />
            knows <span className="text-white/20">this feeling.</span>
          </h2>
        </ScrollReveal>

        <div className="grid grid-cols-1 sm:grid-cols-2">
          {PAINS.map((pain, i) => (
            <motion.div
              key={pain.title}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-60px' }}
              transition={{ duration: 0.5, delay: i * 0.1 }}
              className="group relative p-12 sm:p-[52px_40px] border border-primary-600/[0.08] overflow-hidden transition-all duration-400 cursor-default"
            >
              {/* Hover glow */}
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(234,88,12,0.04),transparent_70%)] opacity-0 group-hover:opacity-100 transition-opacity duration-400" />

              <h3 className="relative text-[22px] font-bold tracking-[-0.5px] mb-2.5">
                <span
                  className="inline-block w-2 h-2 rounded-sm bg-primary-600 mr-3 align-middle"
                  style={{ animation: 'glitchDot 3s infinite' }}
                />
                {pain.title}
              </h3>
              <p className="relative text-[15px] text-white/40 leading-relaxed italic pl-5 border-l-2 border-primary-600/20">
                {pain.quote}
              </p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add website/components/PainSection.jsx
git commit -m "feat: create PainSection — matrix falling text, glitch dots, pain cards"
```

---

### Task 6: Create BrainSection with parallax scroll

**Files:**
- Create: `website/components/BrainSection.jsx`

- [ ] **Step 1: Create the brain section component**

```jsx
'use client';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import Image from 'next/image';
import ScrollReveal from './ui/ScrollReveal';

const STEPS = [
  {
    num: '01',
    label: 'Daily Pulse',
    title: 'Your morning briefing.',
    desc: '3 lines on WhatsApp at 6 AM. Revenue, best seller, one alert. Every morning, before you even open the shutter.',
    img: '/screenshots/dashboard.png',
  },
  {
    num: '02',
    label: 'Dead Hour Rescue',
    title: 'Empty cafe? Not anymore.',
    desc: 'Brain detects dead hours. Auto-generates an offer. Sends WhatsApp to your customers. You do nothing. They walk in.',
    img: '/screenshots/waiter.png',
  },
  {
    num: '03',
    label: 'Customer Memory',
    title: "Staff changes. Memory doesn\u2019t.",
    desc: "Every regular\u2019s favourite dish, last visit, allergies \u2014 remembered forever. Not in the waiter\u2019s head. In the brain.",
    img: '/screenshots/menu.png',
  },
  {
    num: '04',
    label: 'Churn Recovery',
    title: 'Your regular stopped coming.',
    desc: "Brain detects the pattern. Win-back message sent automatically. You didn\u2019t even notice they were gone.",
    img: '/screenshots/order.png',
  },
];

export default function BrainSection() {
  const [activeIdx, setActiveIdx] = useState(0);
  const stepRefs = useRef([]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const idx = Number(entry.target.dataset.idx);
            setActiveIdx(idx);
          }
        });
      },
      { rootMargin: '-40% 0px -40% 0px', threshold: 0 }
    );

    stepRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, []);

  return (
    <section id="brain" className="bg-[#fafafa]">
      {/* Header */}
      <div className="text-center pt-32 pb-20 px-6">
        <ScrollReveal>
          <p className="text-xs font-bold tracking-[2px] uppercase text-primary-600 mb-4">
            Meet the Brain
          </p>
          <h2 className="text-[clamp(32px,5vw,56px)] font-bold tracking-[-1.5px] leading-[1.1] text-[#111]">
            It detects. It decides.
            <br />
            <span className="text-black/15">It acts.</span>
          </h2>
        </ScrollReveal>
      </div>

      {/* Parallax scroll */}
      <div className="max-w-[1100px] mx-auto px-6 grid grid-cols-1 lg:grid-cols-2 gap-20">
        {/* Left: scroll steps */}
        <div className="pb-48">
          {STEPS.map((step, i) => (
            <div
              key={step.num}
              ref={(el) => (stepRefs.current[i] = el)}
              data-idx={i}
              className="min-h-[70vh] flex items-center"
            >
              <div
                className={`transition-all duration-600 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                  activeIdx === i
                    ? 'opacity-100 translate-y-0'
                    : 'opacity-[0.2] translate-y-5'
                }`}
              >
                <p className="text-[11px] font-bold text-primary-600 tracking-[1.5px] uppercase mb-3">
                  {step.num} — {step.label}
                </p>
                <h3 className="text-[28px] font-bold tracking-[-0.8px] text-[#111] mb-2">
                  {step.title}
                </h3>
                <p className="text-base text-[#888] leading-relaxed max-w-[360px]">
                  {step.desc}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Right: sticky phone */}
        <div className="hidden lg:flex sticky top-1/2 -translate-y-1/2 h-fit justify-center items-center py-10">
          <div className="w-[260px] rounded-[32px] border-[6px] border-[#e0e0e0] overflow-hidden shadow-[0_40px_80px_rgba(0,0,0,0.1)] bg-white relative aspect-[9/19.5]">
            {STEPS.map((step, i) => (
              <Image
                key={step.num}
                src={step.img}
                alt={step.label}
                fill
                className={`object-cover object-top transition-opacity duration-500 ${
                  activeIdx === i ? 'opacity-100' : 'opacity-0'
                }`}
                sizes="260px"
                priority={i === 0}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add website/components/BrainSection.jsx
git commit -m "feat: create BrainSection — parallax scroll with sticky phone swap"
```

---

### Task 7: Create FeatureRows and StatsBar

**Files:**
- Create: `website/components/FeatureRows.jsx`
- Create: `website/components/StatsBar.jsx`

- [ ] **Step 1: Create FeatureRows**

```jsx
import Image from 'next/image';
import ScrollReveal from './ui/ScrollReveal';

const FEATURES = [
  {
    img: '/screenshots/menu.png',
    alt: 'QR Menu',
    title: 'Scan. Order.\nDone.',
    desc: 'No app. No waiter. Customer scans QR, orders from their phone. Kitchen gets it instantly.',
    reverse: false,
  },
  {
    img: '/screenshots/kds.png',
    alt: 'Kitchen Display',
    title: "Kitchen knows what\u2019s first.",
    desc: 'Smart sequencing. AI priority. No shouting. Every dish in the right order, at the right time.',
    reverse: true,
  },
];

export default function FeatureRows() {
  return (
    <div id="features" className="bg-[#fafafa]">
      {FEATURES.map((feat) => (
        <div
          key={feat.alt}
          className={`max-w-[1100px] mx-auto px-6 py-24 lg:py-32 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-20 items-center ${
            feat.reverse ? 'lg:direction-rtl' : ''
          }`}
        >
          <ScrollReveal
            direction={feat.reverse ? 'right' : 'left'}
            className={feat.reverse ? 'lg:order-2' : ''}
          >
            <div className="rounded-2xl overflow-hidden shadow-[0_24px_60px_rgba(0,0,0,0.08)] border border-black/5">
              <Image
                src={feat.img}
                alt={feat.alt}
                width={600}
                height={1300}
                className="w-full block"
              />
            </div>
          </ScrollReveal>

          <ScrollReveal
            direction={feat.reverse ? 'left' : 'right'}
            className={feat.reverse ? 'lg:order-1' : ''}
          >
            <h3 className="text-[clamp(28px,3.5vw,44px)] font-bold tracking-[-1.2px] leading-[1.1] text-[#111] mb-3.5 whitespace-pre-line">
              {feat.title}
            </h3>
            <p className="text-[15px] text-[#888] leading-relaxed">
              {feat.desc}
            </p>
          </ScrollReveal>
        </div>
      ))}
    </div>
  );
}
```

- [ ] **Step 2: Create StatsBar**

```jsx
import ScrollReveal from './ui/ScrollReveal';

const STATS = [
  { num: '5 min', label: 'to go live' },
  { num: '0', label: 'app downloads' },
  { num: '30%', label: 'higher AOV' },
];

export default function StatsBar() {
  return (
    <div className="bg-[#fafafa] border-y border-black/[0.06]">
      <div className="flex flex-col sm:flex-row justify-center items-center gap-12 sm:gap-24 py-20 sm:py-24 px-6">
        {STATS.map((stat) => (
          <ScrollReveal key={stat.label}>
            <div className="text-center">
              <div className="text-[56px] font-bold tracking-[-3px] text-[#111] leading-none">
                {stat.num}
              </div>
              <div className="text-[13px] text-[#999] mt-1">{stat.label}</div>
            </div>
          </ScrollReveal>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Commit**

```bash
git add website/components/FeatureRows.jsx website/components/StatsBar.jsx
git commit -m "feat: create FeatureRows and StatsBar — alternating showcases + 3 stat numbers"
```

---

### Task 8: Create PricingMinimal

**Files:**
- Create: `website/components/PricingMinimal.jsx`

- [ ] **Step 1: Create the pricing component**

```jsx
import ScrollReveal from './ui/ScrollReveal';

const TIERS = [
  { name: 'Starter', price: '\u20B9999', featured: false },
  { name: 'Growth', price: '\u20B92,499', featured: true },
  { name: 'Pro', price: '\u20B94,999', featured: false },
];

export default function PricingMinimal() {
  return (
    <section id="pricing" className="bg-[#fafafa] py-32 px-6">
      <div className="max-w-[900px] mx-auto text-center">
        <ScrollReveal>
          <p className="text-xs font-bold tracking-[2px] uppercase text-primary-600 mb-4">
            Pricing
          </p>
          <h2 className="text-[clamp(32px,5vw,48px)] font-bold tracking-[-1.5px] text-[#111] mb-2">
            Simple. No surprises.
          </h2>
          <p className="text-sm text-[#999] mb-14">
            No setup fees. No commissions. Cancel anytime.
          </p>
        </ScrollReveal>

        <div className="grid grid-cols-1 sm:grid-cols-3">
          {TIERS.map((tier) => (
            <ScrollReveal key={tier.name}>
              <div
                className={`py-14 px-8 text-center border border-black/[0.06] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_20px_40px_rgba(0,0,0,0.06)] ${
                  tier.featured
                    ? 'bg-[#111] text-white border-[#111]'
                    : 'bg-white'
                }`}
              >
                <div
                  className={`text-xs font-semibold uppercase tracking-[1.5px] mb-5 ${
                    tier.featured ? 'text-primary-600' : 'text-[#999]'
                  }`}
                >
                  {tier.name}
                </div>
                <div
                  className={`text-[44px] font-bold tracking-[-2px] ${
                    tier.featured ? 'text-white' : 'text-[#111]'
                  }`}
                >
                  {tier.price}
                </div>
                <div className={`text-[13px] mt-1 ${tier.featured ? 'text-white/35' : 'text-[#999]'}`}>
                  /month
                </div>
              </div>
            </ScrollReveal>
          ))}
        </div>

        <p className="mt-8 text-sm text-[#999]">
          Full feature comparison on{' '}
          <a href="/pricing" className="text-primary-600 hover:underline">
            pricing page
          </a>
        </p>
      </div>
    </section>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add website/components/PricingMinimal.jsx
git commit -m "feat: create PricingMinimal — 3-tier homepage pricing"
```

---

### Task 9: Create CTAForm

**Files:**
- Create: `website/components/CTAForm.jsx`

- [ ] **Step 1: Create the CTA form component**

This reuses the `getApiBase()` logic from the existing `LeadForm.jsx` and submits to the same `/public/leads` endpoint.

```jsx
'use client';
import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

function getApiBase() {
  if (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'restrobomb.com' || host === 'www.restrobomb.com') {
      return 'https://app.restrobomb.com/api/v1';
    }
  }
  return 'http://localhost:5000/api/v1';
}

export default function CTAForm() {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`${getApiBase()}/public/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || undefined,
          phone: phone.trim() || undefined,
          source: 'website_v3_cta',
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Something went wrong');
      }
      setSubmitted(true);
    } catch (err) {
      setError(err.message || 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  };

  const inputClass =
    'flex-1 rounded-[14px] border border-white/[0.08] bg-white/5 px-5 py-4 text-sm text-white outline-none transition-colors focus:border-primary-600/40 placeholder:text-white/20';

  return (
    <section id="lead-form" className="relative bg-[#0a0a0a] py-40 px-6 text-center overflow-hidden">
      {/* Subtle glow */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-[radial-gradient(circle,rgba(234,88,12,0.06),transparent_60%)] pointer-events-none" />

      <div className="relative z-10">
        <h2 className="text-[clamp(36px,5.5vw,64px)] font-bold tracking-[-2px] text-white mb-3.5">
          See it live.
          <br />
          15 minutes.
        </h2>
        <p className="text-base text-white/30 mb-13">
          No commitment. No card. Just a demo at your restaurant.
        </p>

        <AnimatePresence mode="wait">
          {submitted ? (
            <motion.div
              key="done"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="text-center"
            >
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-500/10">
                <svg className="h-8 w-8 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                </svg>
              </div>
              <p className="text-xl font-semibold text-white mb-1">We&apos;ll be in touch!</p>
              <p className="text-sm text-white/40">Our team will reach out within 24 hours.</p>
            </motion.div>
          ) : (
            <motion.form
              key="form"
              onSubmit={handleSubmit}
              className="flex flex-col sm:flex-row gap-2 max-w-[520px] mx-auto"
            >
              <input
                type="text"
                placeholder="Your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
              />
              <input
                type="tel"
                placeholder="Phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className={inputClass}
              />
              <button
                type="submit"
                disabled={loading}
                className="shrink-0 rounded-[14px] bg-primary-600 px-7 py-4 text-sm font-semibold text-white shadow-[0_0_30px_rgba(234,88,12,0.2)] transition-all hover:scale-[1.03] disabled:opacity-50"
              >
                {loading ? 'Sending...' : 'Book Demo'}
              </button>
            </motion.form>
          )}
        </AnimatePresence>

        {error && (
          <p className="mt-4 text-sm text-red-400">{error}</p>
        )}
      </div>
    </section>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add website/components/CTAForm.jsx
git commit -m "feat: create CTAForm — dark CTA section with inline lead form"
```

---

### Task 10: Create FooterV2

**Files:**
- Create: `website/components/FooterV2.jsx`

- [ ] **Step 1: Create the footer component**

```jsx
export default function FooterV2() {
  return (
    <footer className="bg-black border-t border-white/[0.04] px-6 py-10">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row justify-between items-center gap-4">
        <div>
          <div className="text-sm font-semibold text-white">RestroBomb</div>
          <div className="text-xs text-white/25 mt-0.5">Your restaurant&apos;s brain.</div>
        </div>
        <div className="flex gap-6">
          {[
            { label: 'Privacy', href: '/privacy' },
            { label: 'Terms', href: '/terms' },
            { label: 'Blog', href: '/blog' },
            { label: 'Pricing', href: '/pricing' },
          ].map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-xs text-white/25 hover:text-white/50 transition-colors"
            >
              {link.label}
            </a>
          ))}
        </div>
      </div>
    </footer>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add website/components/FooterV2.jsx
git commit -m "feat: create FooterV2 — minimal dark footer"
```

---

### Task 11: Wire up homepage — replace page.js

**Files:**
- Modify: `website/app/page.js`
- Modify: `website/components/ClientProviders.jsx` (check if SegmentProvider needs removal for homepage)

- [ ] **Step 1: Check ClientProviders**

Read `website/components/ClientProviders.jsx` to see if SegmentProvider wraps globally. If so, leave it (other pages like /pricing still need it). The homepage components just won't use it.

- [ ] **Step 2: Replace page.js**

```jsx
import NavbarV2 from '../components/NavbarV2';
import HeroV2 from '../components/HeroV2';
import PhoneShowcase from '../components/PhoneShowcase';
import PainSection from '../components/PainSection';
import BrainSection from '../components/BrainSection';
import FeatureRows from '../components/FeatureRows';
import StatsBar from '../components/StatsBar';
import PricingMinimal from '../components/PricingMinimal';
import FaqSection from '../components/FaqSection';
import CTAForm from '../components/CTAForm';
import FooterV2 from '../components/FooterV2';
import StructuredData from '../components/StructuredData';

const HOME_FAQS = [
  { q: 'Do my customers need to download an app?', a: 'No. RestroBomb works as a Progressive Web App that opens in any smartphone browser. Customers scan the QR code and the menu loads instantly — no app store, no download, no friction.' },
  { q: 'How long does it take to set up?', a: 'Most restaurants go live in under 5 minutes. Add your menu, print QR codes, and you\'re ready. No technician visits, no hardware needed.' },
  { q: 'What happens if the internet goes down?', a: 'The Kitchen Display continues showing existing orders during brief outages and syncs automatically when connectivity returns.' },
  { q: 'How much does it cost?', a: 'Plans start at \u20B9999/month for cafes. No setup fees, no per-order commissions, no annual lock-in. Cancel anytime.' },
  { q: 'What is the Daily Pulse?', a: 'Every morning at 6 AM, you get a WhatsApp message with 3 lines: yesterday\'s revenue, your best seller, and one alert. No app to open, no dashboard to check.' },
  { q: 'Can I use this with my existing POS?', a: 'RestroBomb is a complete platform — QR ordering, kitchen display, analytics, inventory, and AI brain. It replaces your existing tools, not adds on top of them.' },
];

const ORG_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'RestroBomb',
  url: 'https://restrobomb.com',
  logo: 'https://restrobomb.com/logo-light.png',
  description: 'Restaurant management platform with QR ordering, kitchen display, and AI brain. Plans from \u20B9999/mo.',
  areaServed: 'IN',
};

const APP_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'RestroBomb',
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web',
  description: 'Restaurant management platform with QR ordering, kitchen display system, AI-powered daily pulse, customer memory, and churn recovery.',
  offers: {
    '@type': 'AggregateOffer',
    priceCurrency: 'INR',
    lowPrice: '999',
    highPrice: '9599',
    offerCount: '7',
  },
};

export default function Home() {
  return (
    <main>
      <StructuredData data={ORG_SCHEMA} />
      <StructuredData data={APP_SCHEMA} />
      <NavbarV2 />
      <HeroV2 />
      <PhoneShowcase />
      <PainSection />
      {/* Dark to light transition */}
      <div className="h-[200px] bg-gradient-to-b from-black to-[#fafafa]" />
      <BrainSection />
      <FeatureRows />
      <StatsBar />
      <PricingMinimal />
      <FaqSection
        questions={HOME_FAQS}
        title="Questions?"
        subtitle=""
      />
      <CTAForm />
      <FooterV2 />
    </main>
  );
}
```

- [ ] **Step 3: Verify build**

Run: `cd website && npm run build 2>&1 | tail -10`
Expected: Build succeeds

- [ ] **Step 4: Run dev server and visually verify**

Run: `cd website && npm run dev`
Open: `http://localhost:3000`

Verify:
- Dark hero with animated grid, orbs, scan line
- 3 phone mockups below hero
- Matrix-style pain section
- Dark → light gradient transition
- Brain parallax scroll (phone swaps on scroll)
- Feature rows with screenshots
- Stats bar
- Minimal pricing
- FAQ
- Dark CTA form
- Dark footer

- [ ] **Step 5: Commit**

```bash
git add website/app/page.js
git commit -m "feat: wire up redesigned homepage — all new sections"
```

---

### Task 12: Fix FaqSection for new dark/light context

**Files:**
- Modify: `website/components/FaqSection.jsx`

- [ ] **Step 1: Read current FaqSection**

Read `website/components/FaqSection.jsx` to check if it uses SegmentContext or hard-coded colors that won't work on the light `#fafafa` background.

- [ ] **Step 2: Update if needed**

The FAQ sits in the light section (before the dark CTA). Ensure text colors use `text-[#111]` for questions and `text-[#888]` for answers. Remove any `useSegment` dependency if present. Keep the accordion behavior.

- [ ] **Step 3: Commit if changes were made**

```bash
git add website/components/FaqSection.jsx
git commit -m "fix: update FaqSection colors for light background context"
```

---

### Task 13: Final visual polish and responsive fixes

**Files:**
- Modify: various components as needed

- [ ] **Step 1: Test mobile (375px viewport)**

Run dev server, resize to 375px width. Check each section:
- Hero: text doesn't overflow, CTAs stack vertically on small screens
- Phones: center or hide on very small screens
- Pain: cards go single column
- Brain: phone column hidden on mobile (text only)
- Features: stack to single column
- Stats: stack vertically
- Pricing: stack vertically
- CTA form: inputs stack

- [ ] **Step 2: Fix any overflow, spacing, or readability issues**

Adjust Tailwind responsive classes as needed.

- [ ] **Step 3: Commit**

```bash
git add -A website/components/
git commit -m "fix: responsive polish for mobile viewports"
```

---

### Task 14: Build and deploy

- [ ] **Step 1: Production build**

```bash
cd website && npm run build
```

Expected: Build succeeds with no errors.

- [ ] **Step 2: Push to git**

```bash
git push origin main
```

- [ ] **Step 3: Deploy on server (if applicable)**

```bash
ssh user@server
cd /var/www/restrobomb/website
git pull origin main
npm install
npm run build
pm2 restart restrobomb-website  # or however the website is served
```
