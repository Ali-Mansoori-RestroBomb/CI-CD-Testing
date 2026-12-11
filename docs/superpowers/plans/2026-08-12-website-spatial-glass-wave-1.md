# Website Spatial Glass — Wave 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the light "paper + serif" marketing shell with the spatial-glass system and ship the new hero — an advisor feed of RestroBomb brain advice climbing a 3D staircase — across every route that shares the site shell.

**Architecture:** Tailwind v4 `@theme` tokens in `app/globals.css` define one dark glass system. A `MeshBackdrop` renders four drifting blurred orbs plus grain behind page content. Panels are a single `.glass` utility. The hero's escalator is pure CSS 3D — one shared keyframe, per-card negative `animation-delay` driven by a `--t` custom property so JS can scrub it without a rAF loop. Card copy lives in `data/advisorCards.js`, validated by a node:test.

**Tech Stack:** Next.js 16 (App Router, Turbopack), React 19, Tailwind CSS v4, `next/font/google`, `node:test`, `sharp` (dev-only, for the OG raster).

## Global Constraints

- **Spec:** `docs/superpowers/specs/2026-08-12-website-spatial-glass-redesign-design.md`. Every value below is copied from it.
- **Brand:** ember `#d35224`, cream `#fbf4e2`, logo ink `#111`. Tagline: "Your restaurant, thinking ahead."
- **Surfaces:** void `#090613`; glass `rgba(255,255,255,.10)`; border `rgba(255,255,255,.22)`; inset highlight `rgba(255,255,255,.34)`; blur `24px` + `saturate(170%)`. Always pair `-webkit-backdrop-filter` with `backdrop-filter`.
- **Naming:** orb classes are `.rb-orb*`, button classes are `.rb-btn*`. Never reuse a class name across a decorative element and an interactive one — the prototype shipped a bug where `.sp-b1` was both an orb and a button and the CTAs inherited `width:660px; border-radius:50%`.
- **Grids holding a 3D stage** use `grid-template-columns: minmax(0,1fr) minmax(0,1fr)` with `min-width:0` on children.
- **Max 8 blurred surfaces per viewport.** Above that, Safari and mid-range Android drop frames.
- **No invented numbers.** Only figures from `data/stats.json` or values verifiable in the codebase. The brain chip reads "Brain awake" with no count.
- **Copy register:** advisor card text is Hinglish, matching `sling-agentic-module/src/orchestrator/advisor.py` ("Paneer khatam — reorder karo, warna 6 dishes ruk jayengi").
- **Feed header** reads "Sample day · Sip & Kush" — never "Live".
- **Motion:** entrances `cubic-bezier(.22,1,.36,1)`; **single-direction** continuous loops are linear, so there is no velocity jump at the wrap point (marquee, escalator); alternating oscillations that reverse rather than wrap may ease — the mesh orbs use `ease-in-out … alternate` deliberately. Every continuous loop pauses on container hover; `prefers-reduced-motion: reduce` gets a static result, not a slower loop.
- **Test command:** `npm test` runs `node --test lib/*.test.js`. New tests must live in `lib/` to be picked up.
- **Working directory:** `/Users/dashdub/Documents/SaaS/website/website` for all npm commands. Git commands run from `/Users/dashdub/Documents/SaaS/website`.
- **Branch:** `feat/website-revamp`. Commit after every task.

---

### Task 1: Token system, fonts, and the mesh backdrop

**Files:**
- Modify: `app/globals.css` (replace the two `@theme` blocks and the light-theme leftovers)
- Modify: `app/layout.js:1-31` (fonts), `app/layout.js:75-76` (html/body classes)
- Create: `components/site/MeshBackdrop.jsx`

**Interfaces:**
- Produces: CSS utilities `.glass`, `.glass-strong`, `.rb-orb`, `.rb-grain`; Tailwind colour utilities `bg-void`, `text-hi`, `text-mid`, `text-low`, `text-ember`, `text-cream`, `border-glassline`; font utilities `font-sans`, `font-deva`.
- Produces: `<MeshBackdrop />` — a server component, no props, absolutely positioned, `aria-hidden`. Parent must be `relative` and `overflow-hidden`.

- [ ] **Step 1: Add the Devanagari font and drop the retired ones**

In `app/layout.js`, replace the font imports and declarations (lines 1–31) with:

```js
import { Instrument_Sans, Tiro_Devanagari_Hindi } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { SegmentProvider } from "../context/SegmentContext";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-sans-src",
  display: "swap",
});

const tiroDeva = Tiro_Devanagari_Hindi({
  subsets: ["devanagari", "latin"],
  weight: "400",
  variable: "--font-deva-src",
  display: "swap",
});
```

Keep `DM_Sans`, `Anton` and `Instrument_Serif` imports **only** if a grep still finds consumers; Task 8 removes the last of them. Run this first to find out:

```bash
grep -rn "font-serif\|font-display\|font-heading\|font-anton" app components | grep -v node_modules
```

If that returns rows, leave the three fonts declared and keep their `variable` names as they are; the class list on `<html>` keeps them too. If it returns nothing, delete them.

- [ ] **Step 2: Update the html/body element**

`app/layout.js`, replace lines 75–76:

```jsx
    <html lang="en" className={`scroll-smooth ${instrumentSans.variable} ${tiroDeva.variable}`}>
      <body className="bg-void text-hi font-sans antialiased">
```

(If Step 1 kept the legacy fonts, keep their `.variable` entries in the `className` string too.)

- [ ] **Step 3: Replace the theme in globals.css**

Replace everything in `app/globals.css` from the first `@theme {` through the closing brace of the second `@theme` block (the "Revamp (light) theme tokens" one) with:

```css
@import "tailwindcss";

@theme {
  /* Surfaces */
  --color-void: #090613;
  --color-glass: rgba(255, 255, 255, 0.10);
  --color-glass-strong: rgba(255, 255, 255, 0.14);
  --color-glassline: rgba(255, 255, 255, 0.22);

  /* Text */
  --color-hi: #f7f5ff;
  --color-mid: rgba(247, 245, 255, 0.70);
  --color-low: rgba(247, 245, 255, 0.50);

  /* Brand — straight off RB_Primary logo.svg */
  --color-ember: #d35224;
  --color-cream: #fbf4e2;
  --color-ink: #111111;

  /* Advisor severities */
  --color-urgent: #ffb3b3;
  --color-acting: #ffd79b;
  --color-done: #b8ffd9;
  --color-info: #c6d5ff;

  /* Mesh */
  --color-mesh-indigo: #5b3bff;
  --color-mesh-aqua: #00c2c7;
  --color-mesh-ember: #ff7a3d;
  --color-mesh-magenta: #ff3dae;

  /* Motion */
  --ease-cinema: cubic-bezier(0.22, 1, 0.36, 1);

  /* Type */
  --font-sans: var(--font-sans-src), ui-sans-serif, system-ui, sans-serif;
  --font-deva: var(--font-deva-src), ui-serif, Georgia, serif;
}

html { scroll-behavior: smooth; }

body {
  background: var(--color-void);
  color: var(--color-hi);
  /* Do NOT add overflow-x: hidden here — it makes <body> a scroll container and
     breaks position: sticky. Clip on the overflowing child instead. */
}

/* ── Glass ── */
.glass {
  background: var(--color-glass);
  backdrop-filter: blur(24px) saturate(170%);
  -webkit-backdrop-filter: blur(24px) saturate(170%);
  border: 1px solid var(--color-glassline);
  box-shadow: 0 26px 60px -24px rgba(0, 0, 0, 0.8), inset 0 1px 0 rgba(255, 255, 255, 0.34);
}
/* Long-form text sits on this — higher opacity keeps body copy above 4.5:1. */
.glass-strong { background: var(--color-glass-strong); }

/* ── Mesh backdrop ── */
.rb-orb { position: absolute; border-radius: 50%; filter: blur(84px); pointer-events: none; }
.rb-orb-a { width: 660px; height: 540px; left: -140px; top: -190px;
  background: radial-gradient(circle, var(--color-mesh-indigo), transparent 66%);
  animation: rb-drift-a 18s ease-in-out infinite alternate; }
.rb-orb-b { width: 600px; height: 500px; right: -90px; top: -120px;
  background: radial-gradient(circle, var(--color-mesh-aqua), transparent 66%);
  animation: rb-drift-b 22s ease-in-out infinite alternate; }
.rb-orb-c { width: 700px; height: 470px; left: 32%; bottom: -260px;
  background: radial-gradient(circle, var(--color-mesh-ember), transparent 66%);
  animation: rb-drift-c 20s ease-in-out infinite alternate; }
.rb-orb-d { width: 420px; height: 380px; right: 14%; bottom: -170px;
  background: radial-gradient(circle, var(--color-mesh-magenta), transparent 68%);
  animation: rb-drift-a 26s ease-in-out infinite alternate; }
@keyframes rb-drift-a { to { transform: translate(96px, 64px) scale(1.15); } }
@keyframes rb-drift-b { to { transform: translate(-74px, 86px) scale(1.10); } }
@keyframes rb-drift-c { to { transform: translate(-96px, -54px) scale(1.17); } }

.rb-grain {
  position: absolute; inset: 0; opacity: 0.42; pointer-events: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)' opacity='.13'/%3E%3C/svg%3E");
}

/* ── Scroll reveal (kept — components/site/Reveal.jsx depends on it) ── */
.site-reveal { opacity: 0; transform: translateY(20px);
  transition: opacity .7s var(--ease-cinema), transform .7s var(--ease-cinema); }
.site-reveal.is-visible { opacity: 1; transform: none; }

/* ── Marquee (kept — components/site/Marquee.jsx depends on it) ── */
@keyframes rb-marquee { from { transform: translateX(0); } to { transform: translateX(-50%); } }
.marquee-track { animation: rb-marquee 30s linear infinite; }
.marquee-track:hover { animation-play-state: paused; }

@media (prefers-reduced-motion: reduce) {
  .site-reveal { opacity: 1; transform: none; transition: none; }
  .marquee-track { animation: none; }
  .rb-orb-a, .rb-orb-b, .rb-orb-c, .rb-orb-d { animation: none; }
}

/* Mobile: cut compositing cost. Spec §5 — 3D stays, blur and saturation drop. */
@media (max-width: 720px) {
  .glass { backdrop-filter: blur(14px) saturate(130%); -webkit-backdrop-filter: blur(14px) saturate(130%); }
  .rb-grain { display: none; }
  .rb-orb-a, .rb-orb-b, .rb-orb-c, .rb-orb-d { animation: none; }
}
```

Everything below the old light-theme block that belongs to the retired scrollytelling components (`.particles*`, `.scene-section`, `.lenis*`, `.wave-bar`, `.ribbon-drift`, `.panel-float`, `@keyframes steamRise/fadeUp/bounce-down`) stays for now — Wave 4 deletes it with those components. Do not delete it in this task; `app/blog` and the legacy inner pages still reference some of it.

**Legacy tokens stay too.** 18 files across `/privacy`, `/terms`, `/faq`, `/glossary`, `/blog`, `/pricing` plus `components/Nav.jsx`, `components/Foot.jsx`, `components/ui/Button.jsx`, `BlogCard`, `BlogLayout`, `Breadcrumbs`, `ComparisonDeepDive`, `FaqSection`, `FeatureDeepDivePage`, `LeadForm`, `QuickAnswer` and `RoiCalculator` render off the old dark tokens. Those routes do not migrate until Wave 4, so deleting their tokens breaks live pages. Append this block to the new `@theme`, verbatim:

```css
  /* ── Legacy dark tokens — Wave 4 deletes these with the pages that use them.
     Do not build anything new on them. ── */
  --color-surface-base: #050505;
  --color-surface-raised: #0d0d0d;
  --color-surface-border: #1f1f1f;
  --color-surface-elevated: #161616;
  --color-text-primary: #f5f5f5;
  --color-text-secondary: #a3a3a3;
  --color-text-tertiary: #8a8a8a;
  --color-text-inverse: #050505;
  --color-ember-500: #d94a26;
  --color-ember-600: #b53a1c;
  --color-amber-500: #f59e0b;
  --color-amber-400: #fbbf24;
  --color-amber-300: #fcd34d;
  --color-primary: var(--color-amber-500);
  --color-primary-hover: var(--color-amber-400);
  --color-success: #22c55e;
  --color-danger: #ef4444;
  --ease-snap: cubic-bezier(0.6, 0, 0.2, 1);
  --duration-fast: 200ms;
  --duration-base: 480ms;
  --duration-slow: 900ms;
  --font-heading: var(--font-sans-src), ui-sans-serif, system-ui, sans-serif;
  --font-display: var(--font-anton), ui-sans-serif, system-ui, sans-serif;
  --font-serif: var(--font-instrument-serif), ui-serif, Georgia, serif;
```

The legacy `:root` block of plain custom properties (`--color-primary-50` … `--color-primary-900`, `--color-surface`, `--color-dark*`) also stays — it is read by inner-page components directly.

**One exception: delete its `--font-sans` line.** Tailwind v4 compiles `@theme` into `@layer theme`, and unlayered declarations beat layered ones regardless of source order — so a plain `:root { --font-sans: var(--font-body) }` silently overrides the new `--font-sans` and leaves the whole site rendering in DM Sans. Nothing depends on it: the only consumer of the `font-sans` utility in the repo is `app/layout.js` itself. Every other legacy token is safe, because `--font-sans` is the only name that collides between the two blocks.

Because these tokens survive, the three legacy fonts (`DM_Sans`, `Anton`, `Instrument_Serif`) stay declared in `app/layout.js` with their existing `variable` names, and their `.variable` classes stay on `<html>`. Step 1's grep will confirm consumers exist; it is there to catch the day they stop existing, not to license deleting them now.

- [ ] **Step 4: Create the mesh backdrop component**

Create `components/site/MeshBackdrop.jsx`:

```jsx
/**
 * Four drifting blurred orbs + grain. Decorative only.
 * Parent must be `relative overflow-hidden`; content above it needs `relative z-10`.
 */
export default function MeshBackdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <span className="rb-orb rb-orb-a" />
      <span className="rb-orb rb-orb-b" />
      <span className="rb-orb rb-orb-c" />
      <span className="rb-orb rb-orb-d" />
      <span className="rb-grain" />
    </div>
  );
}
```

- [ ] **Step 5: Verify the build compiles and the page is dark**

```bash
cd /Users/dashdub/Documents/SaaS/website/website
npm run build 2>&1 | tail -20
```

Expected: build succeeds, all 20 routes prerender. Tailwind will warn about nothing; unknown utility classes on not-yet-migrated pages (e.g. `bg-paper`) silently produce no CSS, which is expected until Task 8.

Then start the dev server and confirm the body is `#090613`:

```bash
npm run dev &
sleep 8
curl -s http://localhost:3000/ | grep -c 'bg-void'
```

Expected: `1` or more.

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/app/globals.css website/app/layout.js website/components/site/MeshBackdrop.jsx
git commit -m "feat(website): spatial-glass token system, Devanagari font, mesh backdrop"
```

---

### Task 2: Glass primitives — panel, buttons, chips

**Files:**
- Create: `components/site/GlassPanel.jsx`
- Create: `components/site/StatusChips.jsx`
- Modify: `components/site/Button.jsx` (whole file)

**Interfaces:**
- Consumes: `.glass` from Task 1.
- Produces: `<GlassPanel as="div" strong={false} className="">{children}</GlassPanel>`
- Produces: `<BrainChip />` and `<ChotuChip href="#chotu" />` from `StatusChips.jsx` (named exports).
- Produces: `Button` with `variant` in `'solid' | 'ghost' | 'ember'`, `size` in `'lg' | 'md'`, plus the existing `href` / `track` / `className` props. **Callers across the site currently pass `variant="secondary"` — the new map keeps `secondary` as an alias of `ghost` so nothing breaks before Task 8.**

- [ ] **Step 1: Create GlassPanel**

```jsx
/** A frosted surface. `strong` raises opacity for long-form text (spec §8). */
export default function GlassPanel({ as: Tag = 'div', strong = false, className = '', children, ...rest }) {
  return (
    <Tag className={`glass ${strong ? 'glass-strong' : ''} rounded-3xl ${className}`} {...rest}>
      {children}
    </Tag>
  );
}
```

- [ ] **Step 2: Rewrite Button**

Replace the whole of `components/site/Button.jsx`:

```jsx
'use client';
import Link from 'next/link';
import { trackEvent } from '../../lib/lead';

const VARIANTS = {
  solid: 'bg-gradient-to-b from-white to-[#e4ddff] text-[#170d2e] shadow-[0_16px_38px_-14px_rgba(255,255,255,.5)] hover:to-white',
  ghost: 'text-hi bg-glass border border-glassline hover:bg-glass-strong',
  secondary: 'text-hi bg-glass border border-glassline hover:bg-glass-strong', // legacy alias
  ember: 'bg-ember text-cream hover:brightness-110',
};
const SIZES = { lg: 'px-6 py-3.5 text-sm', md: 'px-5 py-2.5 text-sm' };

export default function Button({ href, variant = 'solid', size = 'lg', track, className = '', children, ...rest }) {
  return (
    <Link
      href={href}
      onClick={track ? () => trackEvent('cta_click', { cta: track }) : undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all ${VARIANTS[variant] ?? VARIANTS.solid} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </Link>
  );
}
```

- [ ] **Step 3: Create the status chips**

Create `components/site/StatusChips.jsx`:

```jsx
import Link from 'next/link';

/** Green pulse — the brain is running. No call count: no public endpoint exists (spec §6). */
export function BrainChip({ className = '' }) {
  return (
    <span className={`inline-flex items-center gap-2 rounded-full border border-[rgba(184,255,217,.28)] bg-[rgba(184,255,217,.10)] px-3 py-1.5 text-[11.5px] text-done ${className}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-[#6ee7b7] shadow-[0_0_10px_#6ee7b7] motion-safe:animate-pulse" />
      Brain awake
    </span>
  );
}

/** Chotu lives here, not in a banner. Three bars imply voice without claiming it ships. */
export function ChotuChip({ href = '#chotu', className = '' }) {
  return (
    <Link
      href={href}
      className={`inline-flex items-center gap-2 rounded-full border border-[rgba(255,196,107,.30)] bg-[rgba(255,196,107,.10)] px-3 py-1.5 text-[11.5px] text-acting transition-colors hover:bg-[rgba(255,196,107,.18)] ${className}`}
    >
      <span aria-hidden="true" className="flex h-2.5 items-end gap-[1.5px]">
        <i className="w-[2px] rounded-sm bg-acting motion-safe:animate-[rb-wave_.9s_ease-in-out_infinite] h-1" />
        <i className="w-[2px] rounded-sm bg-acting motion-safe:animate-[rb-wave_.9s_ease-in-out_infinite] h-2.5 [animation-delay:.15s]" />
        <i className="w-[2px] rounded-sm bg-acting motion-safe:animate-[rb-wave_.9s_ease-in-out_infinite] h-1.5 [animation-delay:.3s]" />
      </span>
      Chotu · soon
    </Link>
  );
}
```

- [ ] **Step 4: Add the waveform keyframe**

Append to `app/globals.css`, directly after the `.rb-grain` rule:

```css
@keyframes rb-wave { 0%, 100% { height: 3px; } 50% { height: 10px; } }
```

- [ ] **Step 5: Verify build**

```bash
cd /Users/dashdub/Documents/SaaS/website/website && npm run build 2>&1 | tail -8
```

Expected: succeeds. `Button` is imported by `Hero`, `SegmentPage`, `StickyDemoBar`, `PlanCard` and `app/page.js` — the `secondary` alias keeps all of them compiling.

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/components/site/GlassPanel.jsx website/components/site/StatusChips.jsx website/components/site/Button.jsx website/app/globals.css
git commit -m "feat(website): glass panel, dark button variants, brain and Chotu chips"
```

---

### Task 3: Advisor card data (TDD)

**Files:**
- Create: `data/advisorCards.js`
- Create: `lib/advisorCards.test.js`

**Interfaces:**
- Produces: `export const ADVISOR_CARDS` — an array of 12 objects, each `{ id, severity, label, amount, text, action, skill, href }`, all strings except `action` which may be `null` (a card that reports something already done has no button).
- Produces: `export const SEVERITIES = ['urgent', 'acting', 'done', 'info']`.
- Consumed by: `AdvisorEscalator` (Task 4).

- [ ] **Step 1: Write the failing test**

Create `lib/advisorCards.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ADVISOR_CARDS, SEVERITIES } from '../data/advisorCards.js';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');

test('every advisor card is completely specified', () => {
  assert.ok(ADVISOR_CARDS.length >= 8, 'need at least 8 cards to fill the escalator');
  for (const card of ADVISOR_CARDS) {
    assert.ok(card.id, `card missing id: ${JSON.stringify(card)}`);
    assert.ok(SEVERITIES.includes(card.severity), `bad severity on ${card.id}: ${card.severity}`);
    assert.ok(card.label, `${card.id} missing label`);
    assert.ok(card.amount, `${card.id} missing amount`);
    assert.ok(card.text, `${card.id} missing text`);
    assert.ok(card.skill, `${card.id} missing skill`);
    assert.ok(card.href, `${card.id} missing href`);
  }
});

test('card ids are unique', () => {
  const ids = ADVISOR_CARDS.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('every card href resolves to a real route', () => {
  for (const card of ADVISOR_CARDS) {
    const routeDir = join(appDir, card.href.replace(/^\//, ''));
    assert.ok(
      existsSync(join(routeDir, 'page.js')),
      `${card.id} points at ${card.href} but app${card.href}/page.js does not exist`
    );
  }
});

test('no card claims a live feed or an unverifiable platform number', () => {
  for (const card of ADVISOR_CARDS) {
    assert.doesNotMatch(card.text, /\bLive\b/, `${card.id} says "Live" — the feed is a sample day`);
  }
});
```

- [ ] **Step 2: Run it and watch it fail**

```bash
cd /Users/dashdub/Documents/SaaS/website/website && npm test 2>&1 | tail -12
```

Expected: FAIL — `Cannot find module '.../data/advisorCards.js'`.

- [ ] **Step 3: Write the data**

Create `data/advisorCards.js`. Every entry maps to a shipped brain capability; `skill` names the orchestrator or service behind it.

```js
/**
 * Curated advisor advice for the hero escalator.
 *
 * These are illustrative, not a live feed — the header above them says
 * "Sample day · Sip & Kush" for exactly that reason. Each one mirrors advice
 * `sling-agentic-module/src/orchestrator/advisor.py` genuinely produces, in the
 * same Hinglish register, ranked the same way (rupee impact × urgency × confidence).
 */
export const SEVERITIES = ['urgent', 'acting', 'done', 'info'];

export const ADVISOR_CARDS = [
  {
    id: 'stock-out',
    severity: 'urgent',
    label: 'Urgent',
    amount: '₹400 at stake',
    text: 'Paneer khatam — reorder karo, warna 6 dishes ruk jayengi.',
    action: 'Add 2 kg Paneer',
    skill: 'advisor + add_ingredient_stock',
    href: '/features/inventory',
  },
  {
    id: 'auto-86',
    severity: 'acting',
    label: 'Acting now',
    amount: 'medium risk',
    text: 'Paneer Tikka ko 86 kar rahe hain — stock zero hai.',
    action: null,
    skill: 'stockMutator + risk_scorer (15s auto-approve)',
    href: '/features/inventory',
  },
  {
    id: 'dead-hour',
    severity: 'done',
    label: 'Done · 20:41',
    amount: '+11 orders',
    text: '4–6pm dead hour bhara — 20% off cold coffee, khud activate kiya.',
    action: null,
    skill: 'dead_hour + offer_engine',
    href: '/features/ai-engine',
  },
  {
    id: 'prep-tomorrow',
    severity: 'info',
    label: 'Tomorrow',
    amount: '₹2,100 upside',
    text: 'Friday 1.6× chalta hai — 40 paneer portions, 6kg rice prep kar lo.',
    action: 'Add to prep list',
    skill: 'prep_predictor',
    href: '/features/ai-engine',
  },
  {
    id: 'pricing',
    severity: 'acting',
    label: 'Pricing',
    amount: '₹90/plate margin',
    text: 'Cheese cost 18% up — Margherita ₹20 badha do, demand nahi girega.',
    action: 'Apply new price',
    skill: 'pricing_suggestions (HIGH risk — needs confirm)',
    href: '/features/analytics',
  },
  {
    id: 'churn',
    severity: 'info',
    label: 'Customers',
    amount: '37 slipping away',
    text: '37 regulars 3 hafte se nahi aaye — win-back offer bhej dein?',
    action: 'Send win-back',
    skill: 'churn + customer_nudge',
    href: '/features/analytics',
  },
  {
    id: 'kitchen-jam',
    severity: 'urgent',
    label: 'Kitchen',
    amount: '4 min slower',
    text: 'Tandoor station 8:30pm par jam ho raha hai — sequence badal doon?',
    action: 'Resequence',
    skill: 'kitchen/bottlenecks + kitchen/sequence',
    href: '/features/kitchen-display',
  },
  {
    id: 'reviews',
    severity: 'done',
    label: 'Reviews',
    amount: '4.2 → 4.5',
    text: '3 naye Google reviews — jawab likh diya, bhejne se pehle dekh lo.',
    action: 'Review & send',
    skill: 'review_responder',
    href: '/features/analytics',
  },
  {
    id: 'menu-doctor',
    severity: 'info',
    label: 'Menu',
    amount: '6 dead items',
    text: '6 dishes mahine bhar mein ek baar bhi nahi bike — menu se hata dein?',
    action: 'See the six',
    skill: 'menu_doctor',
    href: '/features/analytics',
  },
  {
    id: 'par-level',
    severity: 'acting',
    label: 'Stock levels',
    amount: '₹6,400 locked',
    text: 'Rice ka par level zyada hai — 18kg se 12kg kar do, paisa fasta nahi rahega.',
    action: 'Accept new par',
    skill: 'par_suggester (nightly)',
    href: '/features/inventory',
  },
  {
    id: 'qr-adoption',
    severity: 'info',
    label: 'QR ordering',
    amount: '38% of tables',
    text: 'Sirf 38% tables QR se order kar rahe hain — table tent badal ke dekho.',
    action: 'See table-wise',
    skill: 'pulse',
    href: '/features/qr-ordering',
  },
  {
    id: 'swiggy-unmapped',
    severity: 'urgent',
    label: 'Aggregator',
    amount: '3 items dark',
    text: '3 Swiggy items map nahi hue — stock khatam hone par bhi bikte rahenge.',
    action: 'Map them now',
    skill: 'AggregatorAlert (unmapped_item)',
    href: '/features/inventory',
  },
];
```

- [ ] **Step 4: Run the tests**

```bash
cd /Users/dashdub/Documents/SaaS/website/website && npm test 2>&1 | tail -10
```

Expected: PASS — 6 tests (2 pre-existing in `lead.test.js`, 4 new).

If the href test fails, the route genuinely does not exist: check `ls app/features/` and point the card at one that does. Do not delete the assertion.

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/data/advisorCards.js website/lib/advisorCards.test.js
git commit -m "feat(website): curated advisor card set with route and register validation"
```

---

### Task 4: The escalator

**Files:**
- Create: `components/site/AdvisorEscalator.jsx`
- Modify: `app/globals.css` (append the escalator block)

**Interfaces:**
- Consumes: `ADVISOR_CARDS` from Task 3; `.glass` from Task 1.
- Produces: `<AdvisorEscalator cards={ADVISOR_CARDS} />` — a client component. `cards` defaults to `ADVISOR_CARDS`; it takes the first 6 (more than 6 on one flight crowds the treads).

- [ ] **Step 1: Add the escalator CSS**

Append to `app/globals.css`:

```css
/* ══ Advisor escalator — cards climbing a staircase into depth ══
   One shared keyframe; each card offset by its index via --i, so N cards
   need no duplication and the loop is seamless. --t lets JS scrub the whole
   flight without a requestAnimationFrame loop. */
.rb-esc {
  position: relative; height: 430px; overflow: hidden;
  perspective: 1500px; perspective-origin: 60% 45%;
  -webkit-mask-image: linear-gradient(120deg, transparent, #000 20%, #000 78%, transparent);
  mask-image: linear-gradient(120deg, transparent, #000 20%, #000 78%, transparent);
}
.rb-tread {
  position: absolute; height: 2px; width: 230px;
  background: linear-gradient(90deg, rgba(255,255,255,.02), rgba(255,255,255,.16), rgba(255,255,255,.02));
  transform: rotateY(-26deg) rotateX(4deg);
}
.rb-tread::before {
  content: ''; position: absolute; right: 0; top: 0; width: 2px; height: 66px;
  background: linear-gradient(180deg, rgba(255,255,255,.14), transparent);
}
.rb-step {
  position: absolute; left: 0; top: 0; width: 298px; height: 134px;
  text-align: left; cursor: pointer;
  animation: rb-climb 21s linear infinite;
  animation-delay: calc(-1s * var(--t, 0) - 3.5s * var(--i));
}
.rb-esc[data-paused='true'] .rb-step { animation-play-state: paused; }
@keyframes rb-climb {
  0%   { transform: translate3d(560px, 330px, 0) rotateY(-26deg) rotateX(4deg) scale(1.06); opacity: 0; }
  9%   { opacity: 1; }
  84%  { opacity: 1; }
  100% { transform: translate3d(-330px, -190px, 0) rotateY(-26deg) rotateX(4deg) scale(.8); opacity: 0; }
}
.rb-step:focus-visible { outline: 2px solid var(--color-acting); outline-offset: 4px; border-radius: 20px; }

@media (max-width: 720px) {
  .rb-esc { height: 330px; perspective: 1100px; }
  .rb-step { width: 240px; height: 118px; }
  .rb-tread:nth-of-type(n+4) { display: none; }
  @keyframes rb-climb {
    0%   { transform: translate3d(360px, 240px, 0) rotateY(-26deg) rotateX(4deg) scale(1.04); opacity: 0; }
    9%   { opacity: 1; }
    84%  { opacity: 1; }
    100% { transform: translate3d(-230px, -140px, 0) rotateY(-26deg) rotateX(4deg) scale(.82); opacity: 0; }
  }
}

/* Static stack — reduced motion, and any viewport too narrow for the flight. */
@media (prefers-reduced-motion: reduce), (max-width: 380px) {
  .rb-esc { height: auto; perspective: none; overflow: visible;
    -webkit-mask-image: none; mask-image: none;
    display: flex; flex-direction: column; gap: 10px; }
  .rb-tread { display: none; }
  .rb-step { position: static; width: 100%; height: auto;
    animation: none; transform: none; opacity: 1; }
  .rb-step:nth-of-type(n+5) { display: none; }
}
```

- [ ] **Step 2: Build the component**

Create `components/site/AdvisorEscalator.jsx`:

```jsx
'use client';
import { useEffect, useRef, useState } from 'react';
import { ADVISOR_CARDS } from '../../data/advisorCards';

const SEVERITY_CLASS = {
  urgent: 'text-urgent border-[rgba(255,110,110,.34)] bg-[rgba(255,110,110,.18)]',
  acting: 'text-acting border-[rgba(255,196,107,.36)] bg-[rgba(255,196,107,.18)]',
  done:   'text-done border-[rgba(110,231,183,.32)] bg-[rgba(110,231,183,.15)]',
  info:   'text-info border-[rgba(150,180,255,.30)] bg-[rgba(150,180,255,.15)]',
};

const TREADS = [
  { left: -40, top: 352 }, { left: 130, top: 266 }, { left: 300, top: 180 },
  { left: 470, top: 94 },  { left: 640, top: 8 },
];

export default function AdvisorEscalator({ cards = ADVISOR_CARDS }) {
  const steps = cards.slice(0, 6);
  const [paused, setPaused] = useState(false);
  const [open, setOpen] = useState(null);
  const stage = useRef(null);
  const scrub = useRef(0);
  const dialog = useRef(null);
  const opener = useRef(null);

  /* Dialog a11y: Escape must close it, so the listener goes on the document —
     binding onKeyDown to the overlay div only fires when focus is already
     inside it, and focus stays on the card that opened it. Focus moves into
     the dialog on open and returns to that card on close. */
  useEffect(() => {
    if (!open) { opener.current?.focus(); return; }
    dialog.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') setOpen(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const drag = useRef(null);
  const moved = useRef(0);

  /** Walk the flight by `d` seconds of animation time. */
  const step = (d) => {
    if (!stage.current) return;
    scrub.current = Math.max(0, scrub.current + d);
    stage.current.style.setProperty('--t', scrub.current.toFixed(2));
  };

  /** Wheel scrubs the flight: pause, then walk --t forward or back. */
  const onWheel = (e) => {
    setPaused(true);
    step(e.deltaY * 0.02);
  };

  /** Drag does the same, horizontally — one card per ~120px pulled. */
  const onPointerDown = (e) => {
    drag.current = e.clientX;
    moved.current = 0;
    setPaused(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (drag.current === null) return;
    const dx = e.clientX - drag.current;
    drag.current = e.clientX;
    moved.current += Math.abs(dx);
    step(-dx * 0.03);
  };
  /* Touch has no hover, so `mouseleave` never fires to un-pause after a swipe.
     Without this, the first finger-swipe past the hero freezes the flight for
     the rest of the session on every phone wide enough to render the 3D
     (381-720px — which is most of them). Mouse keeps hover-pause semantics. */
  const onPointerUp = (e) => {
    drag.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (e.pointerType !== 'mouse') setPaused(false);
  };

  return (
    <>
      <div
        ref={stage}
        className="rb-esc"
        data-paused={paused}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {TREADS.map((t) => (
          <span key={`${t.left}-${t.top}`} aria-hidden="true" className="rb-tread" style={{ left: t.left, top: t.top }} />
        ))}

        {steps.map((card, i) => (
          <button
            key={card.id}
            type="button"
            className="rb-step glass rounded-[20px] px-4 py-3.5"
            style={{ '--i': i }}
            onClick={(e) => {
              /* A scrub ends in a native click on the card it started over.
                 Past ~8px of travel, treat it as a drag, not a tap. */
              if (moved.current > 8) { moved.current = 0; return; }
              opener.current = e.currentTarget;
              setOpen(card);
            }}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
          >
            <span className="mb-2 flex items-center justify-between">
              <span className={`rounded-full border px-2.5 py-0.5 text-[10px] uppercase tracking-[.11em] ${SEVERITY_CLASS[card.severity]}`}>
                {card.label}
              </span>
              <span className="text-[12px] text-low">{card.amount}</span>
            </span>
            <span className="block text-[13.5px] leading-[1.45] text-hi/95">{card.text}</span>
            {card.action && (
              <span className="mt-2.5 inline-block rounded-full bg-gradient-to-b from-[#ffd9a8] to-[#ffa05c] px-3.5 py-1.5 text-[12px] font-semibold text-[#231108]">
                {card.action}
              </span>
            )}
          </button>
        ))}
      </div>

      {open && (
        <div
          ref={dialog}
          tabIndex={-1}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 outline-none"
          role="dialog"
          aria-modal="true"
          aria-label={open.text}
          onClick={() => setOpen(null)}
        >
          <div className="glass max-w-md rounded-3xl p-6" onClick={(e) => e.stopPropagation()}>
            <p className="text-[10px] uppercase tracking-[.14em] text-low">Behind this advice</p>
            <p className="mt-3 text-[15px] leading-relaxed text-hi">{open.text}</p>
            <p className="mt-4 font-mono text-[12px] text-acting">{open.skill}</p>
            <a href={open.href} className="mt-5 inline-block rounded-full border border-glassline px-4 py-2 text-[13px] text-hi hover:bg-glass">
              See how it works →
            </a>
          </div>
        </div>
      )}
    </>
  );
}
```

- [ ] **Step 3: Verify it builds and renders**

```bash
cd /Users/dashdub/Documents/SaaS/website/website && npm run build 2>&1 | tail -6
```

Expected: succeeds. The component is not mounted anywhere yet — Task 5 does that. This step only proves it compiles.

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/components/site/AdvisorEscalator.jsx website/app/globals.css
git commit -m "feat(website): advisor escalator — CSS-3D staircase with scrub, pause and static fallback"
```

---

### Task 5: The hero

**Files:**
- Modify: `components/site/Hero.jsx` (whole file)
- Modify: `data/site.js:23-28` (hero copy)
- Delete: `components/site/HeroVisual.jsx`, `components/site/GradientWave.jsx`

**Interfaces:**
- Consumes: `MeshBackdrop`, `AdvisorEscalator`, `Button`, `BrainChip`, `SITE.hero`, `SITE.stats`.
- Produces: `<Hero />`, unchanged signature — `app/page.js` keeps working.

- [ ] **Step 1: Update the hero copy**

In `data/site.js`, replace the `hero` object (lines 23–28):

```js
  hero: {
    eyebrow: 'The restaurant brain · 23 skills, always on',
    headline: 'Every other POS\nhands you a report.\nOurs hands you',
    headlineAccent: 'the fix.',
    sub: 'Ranked by the rupees at stake, written the way your manager would say it — with the button that does it already attached.',
    ctaPrimary: 'Book a demo',
    ctaSecondary: 'Watch the brain work',
  },
```

- [ ] **Step 2: Rewrite the hero**

Replace the whole of `components/site/Hero.jsx`:

```jsx
import { SITE } from '../../data/site';
import Button from './Button';
import MeshBackdrop from './MeshBackdrop';
import AdvisorEscalator from './AdvisorEscalator';
import { BrainChip } from './StatusChips';
import { IconArrowRight } from './icons';

export default function Hero() {
  const { hero, stats } = SITE;
  return (
    <section className="relative overflow-hidden pb-20 pt-10 md:pb-28">
      <MeshBackdrop />

      <div className="relative z-10 mx-auto grid w-[min(1240px,93%)] items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <p className="text-[12px] uppercase tracking-[.17em] text-low">{hero.eyebrow}</p>

          <h1 className="mt-5 whitespace-pre-line text-[42px] font-semibold leading-[1.01] tracking-[-.042em] md:text-[66px]">
            <span className="bg-gradient-to-b from-white to-white/60 bg-clip-text text-transparent">
              {hero.headline}
            </span>{' '}
            <span className="bg-[linear-gradient(110deg,#FBF4E2,#F0A64A_38%,#D35224)] bg-clip-text text-transparent">
              {hero.headlineAccent}
            </span>
          </h1>

          <p className="mt-6 max-w-[450px] text-base leading-[1.62] text-mid">{hero.sub}</p>

          <div className="mt-8 flex flex-wrap items-center gap-3.5">
            <Button href="/book-demo" track="home_hero">
              {hero.ctaPrimary}
              <IconArrowRight width={17} height={17} />
            </Button>
            <Button href="#features" variant="ghost" track="home_hero_how">{hero.ctaSecondary}</Button>
          </div>

          {/* A <dl> group may contain only <dt> then <dd> — a trailing <p> is invalid
              markup, and a visible label beside an sr-only <dt> makes screen readers
              announce it twice. So the label IS the <dt>, and flex-col-reverse puts the
              number on top visually while keeping <dt> first in the DOM. */}
          <dl className="mt-11 flex flex-wrap gap-9">
            {stats.map((s) => (
              <div key={s.label} className="flex flex-col-reverse">
                <dt className="mt-1 text-[11.5px] text-low">{s.label}</dt>
                <dd className="text-[30px] font-semibold tracking-[-.03em] tabular-nums text-hi">
                  {s.value.toLocaleString('en-IN')}{s.suffix}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div>
          <div className="mb-3.5 flex items-baseline justify-between px-1">
            <h2 className="text-[15.5px] font-semibold tracking-[-.012em]">
              Aaj kya karna hai
              <span lang="hi" className="ml-2.5 font-deva text-[17px] font-normal text-mid">आज क्या करना है</span>
            </h2>
            <span className="text-[11.5px] text-low">Sample day · Sip &amp; Kush</span>
          </div>
          <AdvisorEscalator />
          <p className="mt-3 px-1 text-[11px] text-low">
            Illustrative advice in the brain&rsquo;s own words. Hover to pause, scroll to step through.
          </p>
        </div>
      </div>

      <div className="relative z-10 mx-auto mt-10 w-[min(1240px,93%)] lg:hidden">
        <BrainChip />
      </div>
    </section>
  );
}
```

- [ ] **Step 3: Delete the retired hero visuals**

```bash
cd /Users/dashdub/Documents/SaaS/website/website
grep -rn "HeroVisual\|GradientWave" app components | grep -v node_modules
```

Expected after the rewrite: no rows. Then:

```bash
rm components/site/HeroVisual.jsx components/site/GradientWave.jsx
```

If the grep did return rows, fix those consumers first — do not delete a file something still imports.

- [ ] **Step 4: Verify in the browser**

```bash
cd /Users/dashdub/Documents/SaaS/website/website && npm run build 2>&1 | tail -6 && npm run dev
```

Load `http://localhost:3000/` and confirm, by eye:
1. Dark `#090613` page with four coloured orbs drifting behind.
2. Headline reads "Every other POS hands you a report. Ours hands you **the fix.**" with the last line in cream→ember.
3. Cards climb the staircase from bottom-right, front card flat and readable, treads visible behind.
4. Hovering the flight freezes it; scrolling the wheel over it steps it.
5. Three stats read 31 outlets live, 6,173 orders processed, 5,478 bills generated — **no ₹1.2L, no 88**.

Then check the fallbacks:
- macOS System Settings → Accessibility → Display → Reduce motion **on**, reload: the flight becomes a static stack of four cards, orbs stop.
- Resize to 375px wide: same static stack.
- Resize to 700px: 3D flight at the smaller size, grain gone.

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/components/site/Hero.jsx website/data/site.js
git rm website/components/site/HeroVisual.jsx website/components/site/GradientWave.jsx
git commit -m "feat(website): advisor-feed hero — report vs fix, escalator, real stats"
```

---

### Task 6: The header

**Files:**
- Modify: `components/site/Nav.jsx` (whole file)
- Delete: `components/site/AnnouncementBar.jsx`
- Modify: `app/page.js:2` and `app/page.js:25` (drop the announcement bar)

**Interfaces:**
- Consumes: `BrainChip`, `ChotuChip`, `Button`.
- Produces: `<SiteNav />` — the `sticky` prop is dropped (the pill is always sticky). `app/page.js` currently passes `tone="light" sticky={false}`; both become no-ops via rest props, but Task 6 removes them from the call site anyway.

- [ ] **Step 1: Rewrite the nav**

Replace the whole of `components/site/Nav.jsx`:

```jsx
'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { BrainChip, ChotuChip } from './StatusChips';
import { IconMenu, IconX } from './icons';

const PLATFORM_LINKS = [
  { href: '/features/qr-ordering', label: 'QR ordering', desc: 'Guests scan and order, no app' },
  { href: '/features/kitchen-display', label: 'Kitchen display', desc: 'KOTs on a screen, station-sequenced' },
  { href: '/features/inventory', label: 'Live inventory', desc: 'Auto-86 when stock hits zero' },
  { href: '/features/analytics', label: 'Analytics', desc: 'The day, by channel and by hour' },
  { href: '/for/cafes', label: 'For cafes & QSR', desc: 'Counter billing in seconds' },
  { href: '/for/restaurants', label: 'For dine-in', desc: 'Tables, KOTs, room service' },
];

export default function SiteNav() {
  const [open, setOpen] = useState(false);
  const [tight, setTight] = useState(false);
  const [platformOpen, setPlatformOpen] = useState(false);
  const sheet = useRef(null);
  const toggle = useRef(null);
  const hasOpened = useRef(false);
  const platformTrigger = useRef(null);

  useEffect(() => {
    const onScroll = () => setTight(window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  /* Sheet a11y (spec §4): Escape closes, Tab is trapped inside, focus returns
     to the toggle on close. `hasOpened` exists because this effect also runs on
     mount with open=false — without the guard, every page load below the lg
     breakpoint silently moves focus to the hamburger before the user has read
     anything, and a screen reader opens with "Open menu, button". */
  useEffect(() => {
    if (!open) {
      if (hasOpened.current) toggle.current?.focus();
      return;
    }
    hasOpened.current = true;
    const el = sheet.current;
    const focusables = el.querySelectorAll('a[href], button');
    focusables[0]?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); return; }
      if (e.key !== 'Tab' || focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <header className="sticky top-0 z-50 pt-5">
        <nav
          className={`glass mx-auto flex w-[min(1240px,93%)] items-center justify-between rounded-full pl-5 pr-3 transition-all duration-200 ${tight ? 'py-2' : 'py-2.5'}`}
        >
          <Link href="/" className="flex items-center gap-2.5">
            <img src="/rb-mark.svg" alt="" aria-hidden="true" className="h-6 w-auto" />
            <span className="text-[17.5px] font-semibold tracking-[-.026em]">RestroBomb</span>
          </Link>

          <ul className="hidden items-center gap-7 text-[13px] text-mid lg:flex">
            <li><Link href="#brain" className="text-hi transition-colors hover:text-hi">The Brain</Link></li>
            {/* A hover-only panel puts all six platform links out of reach of a
                keyboard at desktop widths, where the mobile sheet is hidden. So
                this is a real disclosure: hover opens it for pointer users, click
                and Enter/Space open it for everyone, Escape closes it, and moving
                focus out of the group closes it too. */}
            <li
              className="relative"
              onMouseEnter={() => setPlatformOpen(true)}
              onMouseLeave={() => setPlatformOpen(false)}
              onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPlatformOpen(false); }}
              onKeyDown={(e) => {
                /* Refocus the trigger explicitly: closing the panel hides the
                   focused link's ancestor, and the browser drops focus to
                   <body> rather than anywhere useful. */
                if (e.key === 'Escape') { setPlatformOpen(false); platformTrigger.current?.focus(); }
              }}
            >
              <button
                ref={platformTrigger}
                type="button"
                aria-expanded={platformOpen}
                aria-controls="platform-menu"
                onClick={() => setPlatformOpen((v) => !v)}
                className="transition-colors hover:text-hi"
              >
                Platform
              </button>
              <div
                id="platform-menu"
                className={`glass absolute left-1/2 top-full mt-3 w-[420px] -translate-x-1/2 rounded-3xl p-2 transition-all ${platformOpen ? 'visible opacity-100' : 'invisible opacity-0'}`}
              >
                {PLATFORM_LINKS.map((l) => (
                  <Link key={l.href} href={l.href} className="block rounded-2xl px-3 py-2.5 hover:bg-glass">
                    <span className="block text-[13.5px] text-hi">{l.label}</span>
                    <span className="block text-[11.5px] text-low">{l.desc}</span>
                  </Link>
                ))}
              </div>
            </li>
            <li><Link href="#chotu" className="transition-colors hover:text-hi">Chotu</Link></li>
            <li><Link href="/pricing" className="transition-colors hover:text-hi">Pricing</Link></li>
          </ul>

          <div className="flex items-center gap-3">
            <span className="hidden xl:inline-flex"><BrainChip /></span>
            <span className="hidden xl:inline-flex"><ChotuChip /></span>
            <Link
              href="/book-demo"
              className="hidden rounded-full bg-gradient-to-b from-white to-[#e8e2ff] px-5 py-2.5 text-[13px] font-semibold text-[#170d2e] shadow-[0_8px_22px_-8px_rgba(255,255,255,.55)] md:inline-flex"
            >
              Book a demo
            </Link>
            <button ref={toggle} onClick={() => setOpen(true)} className="p-2 text-hi lg:hidden" aria-label="Open menu">
              <IconMenu />
            </button>
          </div>
        </nav>
      </header>

      {open && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <div ref={sheet} role="dialog" aria-modal="true" aria-label="Menu" className="glass absolute bottom-0 right-0 top-0 flex w-[86%] max-w-sm flex-col rounded-l-3xl p-6">
            <button onClick={() => setOpen(false)} className="self-end p-2 text-hi" aria-label="Close menu"><IconX /></button>
            <div className="mt-4 flex-1 space-y-1">
              <Link href="#brain" onClick={() => setOpen(false)} className="block rounded-2xl px-3 py-3 text-hi hover:bg-glass">The Brain</Link>
              {PLATFORM_LINKS.map((l) => (
                <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="block rounded-2xl px-3 py-3 text-mid hover:bg-glass">{l.label}</Link>
              ))}
              <Link href="/pricing" onClick={() => setOpen(false)} className="block rounded-2xl px-3 py-3 text-hi hover:bg-glass">Pricing</Link>
            </div>
            <div className="mb-4 flex gap-2"><BrainChip /><ChotuChip /></div>
            <Link href="/book-demo" onClick={() => setOpen(false)} className="block rounded-full bg-gradient-to-b from-white to-[#e8e2ff] py-3 text-center font-semibold text-[#170d2e]">
              Book a demo
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
```

- [ ] **Step 2: Remove the announcement bar**

In `app/page.js`: delete the import on line 2 and the `<AnnouncementBar />` on line 25, and change `<SiteNav tone="light" sticky={false} />` to `<SiteNav />`. Then:

```bash
cd /Users/dashdub/Documents/SaaS/website/website
grep -rn "AnnouncementBar" app components | grep -v node_modules
```

Expected: only `components/site/AnnouncementBar.jsx` itself. Then `rm components/site/AnnouncementBar.jsx`.

Leave `SITE.announcement` in `data/site.js` — Task 9's Chotu section reuses the copy.

- [ ] **Step 3: Verify**

```bash
cd /Users/dashdub/Documents/SaaS/website/website && npm run build 2>&1 | tail -6 && npm run dev
```

On `http://localhost:3000/`: the pill floats over the mesh, tightens after 40px of scroll, "Platform" opens a glass panel on hover, the brain and Chotu chips sit left of the CTA above 1280px, and below 1024px the sheet slides in from the right with both chips at its base.

Keyboard pass, all four must hold:
1. Tab through the header — every link and button takes a visible focus ring.
2. Open the sheet with the keyboard: focus lands on its close button.
3. Tab repeatedly inside the sheet: focus cycles and never escapes to the page behind.
4. Press `Escape`: the sheet closes and focus returns to the hamburger toggle.

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/components/site/Nav.jsx website/app/page.js
git rm website/components/site/AnnouncementBar.jsx
git commit -m "feat(website): floating glass header with brain and Chotu chips, no announcement bar"
```

---

### Task 7: The footer

**Files:**
- Modify: `components/site/Footer.jsx` (whole file)

**Interfaces:**
- Consumes: `SITE.claim`. Produces `<SiteFooter />`, signature unchanged.

- [ ] **Step 1: Rewrite the footer onto glass**

Replace the render of `components/site/Footer.jsx` (keep the `COLUMNS` array exactly as it is):

```jsx
export default function SiteFooter() {
  return (
    <footer className="relative mt-24 border-t border-glassline">
      <div className="mx-auto w-[min(1240px,93%)] py-16">
        <div className="grid gap-10 md:grid-cols-5">
          <div className="md:col-span-1">
            <div className="flex items-center gap-2.5">
              <img src="/rb-mark.svg" alt="" aria-hidden="true" className="h-9 w-auto" />
              <span className="text-lg font-semibold tracking-[-.02em]">RestroBomb</span>
            </div>
            <p className="mt-3 text-sm italic text-low">Your restaurant, thinking ahead.</p>
            <p className="mt-4 text-sm text-mid">{SITE.claim}</p>
          </div>
          {COLUMNS.map((col) => (
            <div key={col.heading}>
              <h3 className="text-[11px] font-semibold uppercase tracking-[.14em] text-low">{col.heading}</h3>
              <ul className="mt-4 space-y-2 text-sm">
                {col.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className="text-mid transition-colors hover:text-hi">{l.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-14 flex flex-col gap-2 border-t border-glassline pt-6 text-sm text-low sm:flex-row sm:items-center sm:justify-between">
          <span>© 2026 RestroBomb · Made in Mumbai</span>
          <span>A product of <span className="text-mid">Widski Technologies Pvt Ltd</span></span>
        </div>
      </div>
    </footer>
  );
}
```

- [ ] **Step 2: Verify the attribution survived**

```bash
cd /Users/dashdub/Documents/SaaS/website/website
npm run build 2>&1 | tail -5
npm run dev &
sleep 8
curl -s http://localhost:3000/ | grep -c "Widski Technologies Pvt Ltd"
```

Expected: `1`.

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/components/site/Footer.jsx
git commit -m "feat(website): glass footer keeping the Widski attribution and tagline"
```

---

### Task 8: The rest of the homepage

**Files:**
- Modify: `app/page.js` (section wrappers)
- Modify: `components/site/SectionHeading.jsx`, `Marquee.jsx`, `StatCounter.jsx`, `SegmentCard.jsx`, `PlanCard.jsx`, `FeatureSlider.jsx`, `DemoForm.jsx`, `StickyDemoBar.jsx`, `panels.jsx`

**Interfaces:** No signature changes. This task only swaps light-theme classes for glass ones.

- [ ] **Step 1: Find every light-theme class still in use**

```bash
cd /Users/dashdub/Documents/SaaS/website/website
grep -rn "bg-paper\|text-ink\|border-line\|bg-accent\|text-accent\|font-serif" components/site app/page.js | grep -v node_modules
```

That list is this task's worklist. The mapping is mechanical:

| Old | New |
|---|---|
| `bg-paper`, `bg-paper-raised`, `bg-paper-soft` | remove, or `glass` on a panel |
| `text-ink` | `text-hi` |
| `text-ink-soft` | `text-mid` |
| `text-ink-faint` | `text-low` |
| `border-line` | `border-glassline` |
| `text-accent`, `bg-accent` | `text-ember`, `bg-ember` |
| `font-serif` | remove (Instrument Sans is the only face) |

- [ ] **Step 2: Update SectionHeading**

```jsx
export default function SectionHeading({ eyebrow, title, sub, align = 'center' }) {
  const alignCls = align === 'center' ? 'text-center mx-auto' : 'text-left';
  return (
    <div className={`max-w-2xl ${alignCls} mb-12 md:mb-16`}>
      {eyebrow && <p className="mb-4 text-[12px] font-medium uppercase tracking-[.17em] text-low">{eyebrow}</p>}
      <h2 className="text-[34px] font-semibold leading-[1.05] tracking-[-.035em] text-hi md:text-[44px]">{title}</h2>
      {sub && <p className="mt-5 text-lg text-mid">{sub}</p>}
    </div>
  );
}
```

- [ ] **Step 3: Update Marquee's edge fades and type**

In `components/site/Marquee.jsx`, the two edge-fade divs currently fade `from-paper`. Replace both with `from-void`, drop `font-serif italic text-ink/60` on the name span for `text-2xl md:text-3xl text-mid`, and change the trust line to `text-low`.

- [ ] **Step 4: Update StatCounter**

Change the number wrapper to `text-4xl md:text-5xl font-semibold text-hi tabular-nums` (drop `font-heading font-bold`), and the label to `mt-1 text-sm uppercase tracking-[.14em] text-low`.

- [ ] **Step 5: Put the homepage sections on glass**

In `app/page.js`, wrap the whole page in the mesh and convert each section band. The full replacement for the `<main>` element:

```jsx
    /* No `overflow-hidden` here. `<main>` sits between the document scroller and
       the sticky header, and any ancestor with a non-visible overflow becomes the
       sticky element's containing scroller — which never scrolls, so the nav stops
       pinning and scrolls away with the page. Measured: header top -1500 after a
       1500px scroll with overflow:hidden, 0 with overflow:visible. globals.css
       carries the same warning about <body>. Clip on the child that overflows —
       Hero and the escalator already do.
       (Plain JS block comment, not {'{/* */}'} — a JSX comment does not parse
       before the root element inside `return (...)`.) */
    <main className="relative bg-void text-hi">
      <SiteNav />
      <Hero />

      <section className="relative z-10 border-y border-glassline py-14">
        <div className="mx-auto w-[min(1240px,93%)]"><Marquee /></div>
      </section>

      <section id="features" className="relative z-10 scroll-mt-24 py-24">
        <div className="mx-auto w-[min(1180px,93%)]">
          <Reveal>
            <SectionHeading
              eyebrow="Everything, one system"
              title="Run the whole floor from a single screen."
              sub="Each piece solves a problem you feel every service. Click through — or watch it cycle."
            />
          </Reveal>
          <Reveal delay={80}><FeatureSlider /></Reveal>
        </div>
      </section>

      <section className="relative z-10 border-y border-glassline py-16">
        <div className="mx-auto grid w-[min(1000px,93%)] grid-cols-3 gap-6">
          {SITE.stats.map((s) => (<Reveal key={s.label}><StatCounter {...s} /></Reveal>))}
        </div>
      </section>

      <section className="relative z-10 py-24">
        <div className="mx-auto w-[min(1180px,93%)]">
          <Reveal><SectionHeading title={SITE.howItWorks.title} /></Reveal>
          <div className="grid gap-10 md:grid-cols-3">
            {SITE.howItWorks.steps.map((s, i) => (
              <Reveal key={s.title} delay={i * 120}>
                <div>
                  <span className="glass flex h-11 w-11 items-center justify-center rounded-full text-lg font-semibold">{i + 1}</span>
                  <h3 className="mt-5 text-2xl font-semibold tracking-[-.02em] text-hi">{s.title}</h3>
                  <p className="mt-2 text-mid">{s.desc}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="relative z-10 border-y border-glassline py-24">
        <div className="mx-auto w-[min(1180px,93%)]">
          <Reveal><SectionHeading title={SITE.fork.title} /></Reveal>
          <div className="grid gap-6 md:grid-cols-2">
            <Reveal><SegmentCard {...SITE.fork.cafes} /></Reveal>
            <Reveal delay={120}><SegmentCard {...SITE.fork.restaurants} /></Reveal>
          </div>
        </div>
      </section>

      <section className="relative z-10 py-20 text-center">
        <div className="mx-auto w-[min(760px,93%)]">
          <Reveal>
            <p className="text-3xl font-semibold tracking-[-.03em] text-hi md:text-4xl">{SITE.pricingAnchor.line}</p>
            <p className="mt-3 text-mid">{SITE.pricingAnchor.note}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button href="/pricing" variant="ghost" track="home_pricing_anchor">See pricing</Button>
              <Button href="/book-demo" track="home_pricing_anchor_demo">Book a demo</Button>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-24">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal><SectionHeading title={SITE.finale.title} sub={SITE.finale.sub} /></Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="home_finale" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="home" />
    </main>
```

Add `import GlassPanel from '../components/site/GlassPanel';` at the top.

- [ ] **Step 6: Convert the remaining components**

Work the grep list from Step 1 to zero, applying the mapping table. `SegmentCard`, `PlanCard`, `DemoForm` (inputs need `bg-glass border-glassline text-hi placeholder:text-low`), `StickyDemoBar` (`bg-void/95` → keep, swap `border-line`/`text-ink`), `FeatureSlider` and `panels.jsx` (the mock panels are drawn in light greys — swap their surfaces to `glass` and their text to `text-hi`/`text-mid`).

Re-run the grep after each file. The task is done when it returns nothing under `components/site` and `app/page.js`.

- [ ] **Step 7: Verify contrast and the blur budget**

```bash
cd /Users/dashdub/Documents/SaaS/website/website && npm run build 2>&1 | tail -5 && npm run dev
```

On `http://localhost:3000/`, in DevTools:
1. Count elements with `backdrop-filter` in the first viewport — must be **≤ 8**. If over, drop `.glass` to a plain `bg-white/5` on the least important surfaces (the "how it works" numerals first).
2. Sample body text against the mesh at its lightest point with the contrast picker — must be ≥ 4.5:1.

   **When it fails, darken the panel or brighten the text — do NOT reach for `glass-strong`.** This system is light text on dark glass, and `glass-strong` raises the panel's white opacity, moving the background *toward* the text colour and lowering contrast. Measured on the demo form: the failing placeholder was 4.07:1, `glass-strong` made it worse, and bumping the token from `text-low` to `text-mid` fixed it at 6.35:1. `glass-strong` is only correct for dark text on a light surface, which this wave has none of.

- [ ] **Step 8: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/app/page.js website/components/site
git commit -m "feat(website): homepage sections on the glass system"
```

---

### Task 9: The routes that share the shell

**Files:**
- Modify: `app/book-demo/page.js`, `components/site/SegmentPage.jsx`, `components/site/Faq.jsx`, `components/site/LogoBar.jsx`

**Why this is in Wave 1:** `SiteNav` and `SiteFooter` are imported by `/`, `/book-demo`, `/for/cafes` and `/for/restaurants`. Tasks 6–7 turn those glass everywhere, so these three routes are already half-migrated the moment Task 7 lands. The spec's rule is that a route is light or glass, never both — so they finish here.

- [ ] **Step 1: See what breaks**

```bash
cd /Users/dashdub/Documents/SaaS/website/website && npm run dev
```

Open `http://localhost:3000/book-demo`, `/for/cafes`, `/for/restaurants`. Expect a dark glass header and footer wrapped around light-theme content — light text on light backgrounds in places, invisible copy in others. That is the state this task fixes.

- [ ] **Step 2: Convert the page shells**

In `app/book-demo/page.js` and `components/site/SegmentPage.jsx`, change the outermost wrapper to `className="relative bg-void text-hi"`, add `<MeshBackdrop />` as its first child, and give every direct section `relative z-10`.

**No `overflow-hidden` on that wrapper** — it is an ancestor of the sticky header, and a non-visible overflow there makes it the header's containing scroller, so the nav stops pinning (measured on the homepage: header top -1500 at scrollY 1500 with it, 0 without). `MeshBackdrop` already clips its own orbs internally, so nothing needs the page wrapper to clip. Then apply the same mapping table from Task 8 Step 1 to every class in both files, plus `Faq.jsx` and `LogoBar.jsx`.

- [ ] **Step 3: Verify all four routes**

```bash
cd /Users/dashdub/Documents/SaaS/website/website
grep -rn "bg-paper\|text-ink\|border-line" app/book-demo components/site | grep -v node_modules
```

Expected: nothing. Then reload each of `/`, `/book-demo`, `/for/cafes`, `/for/restaurants` and confirm each is fully dark with no light seams, and that the demo form's inputs are legible (placeholder text at `text-low`, typed text at `text-hi`).

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/app/book-demo website/components/site
git commit -m "feat(website): convert book-demo and segment pages to glass so no route is half-migrated"
```

---

### Task 10: OpenGraph raster and the honesty pass

**Files:**
- Create: `scripts/make-og.mjs`
- Create: `public/og.png` (generated, committed)
- Modify: `package.json` (devDependency + script)
- Modify: `app/layout.js:54-66` (OG + Twitter images)

**Interfaces:** Produces `/og.png` at 1200×630. No code depends on it beyond metadata.

**Why:** `app/layout.js` currently declares `/logo-wordmark.svg` as the OG image. WhatsApp, Facebook and X do not render SVG OG images, so every link preview of the site is blank today — including anything shared on a sales call.

- [ ] **Step 1: Add sharp**

```bash
cd /Users/dashdub/Documents/SaaS/website/website
npm install --save-dev sharp
```

- [ ] **Step 2: Write the generator**

Create `scripts/make-og.mjs`:

```js
/**
 * Rasterises the primary logo onto a 1200x630 OG card.
 * Run manually after a brand change: `npm run og`. The PNG is committed so
 * deploys never depend on sharp.
 */
import sharp from 'sharp';
import { readFileSync } from 'node:fs';

const W = 1200, H = 630, LOGO = 520;

const logo = await sharp(readFileSync('public/rb-logo.svg'))
  .resize(LOGO, LOGO, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toBuffer();

await sharp({
  create: { width: W, height: H, channels: 4, background: { r: 17, g: 17, b: 17, alpha: 1 } },
})
  .composite([{ input: logo, top: Math.round((H - LOGO) / 2), left: Math.round((W - LOGO) / 2) }])
  .png()
  .toFile('public/og.png');

console.log('wrote public/og.png');
```

- [ ] **Step 3: Add the script and run it**

In `package.json`, add to `scripts`: `"og": "node scripts/make-og.mjs"`. Then:

```bash
cd /Users/dashdub/Documents/SaaS/website/website && npm run og && ls -la public/og.png
```

Expected: `wrote public/og.png`, file present, non-trivial size (> 10KB).

- [ ] **Step 4: Point metadata at it**

In `app/layout.js`, inside `openGraph`, replace the `images` line with:

```js
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "RestroBomb — the restaurant OS with a brain" }],
```

and add to `twitter`:

```js
    images: ["/og.png"],
```

- [ ] **Step 5: Sweep for any remaining invented numbers**

```bash
cd /Users/dashdub/Documents/SaaS/website/website
grep -rn "1.2L\|auto-86'd\|412 today\|412 calls" app components data | grep -v node_modules
```

Expected: nothing. Every one of those was mockup fiction. If a row appears, replace it with a `data/stats.json` figure or delete the claim.

- [ ] **Step 6: Full verification**

```bash
cd /Users/dashdub/Documents/SaaS/website/website
npm test 2>&1 | tail -8
npm run build 2>&1 | tail -8
```

Expected: 6 tests pass, 0 fail. Build succeeds, 20 routes prerendered.

Then the wave's performance gate (spec §8) — serve the production build and run Lighthouse against `/`:

```bash
cd /Users/dashdub/Documents/SaaS/website/website
npm start &
sleep 5
npx lighthouse http://localhost:3000/ --only-categories=performance,accessibility \
  --preset=desktop --quiet --chrome-flags="--headless" --output=json --output-path=/tmp/lh-home.json
node -e "const r=require('/tmp/lh-home.json');console.log('LCP',r.audits['largest-contentful-paint'].displayValue,'CLS',r.audits['cumulative-layout-shift'].displayValue,'perf',r.categories.performance.score,'a11y',r.categories.accessibility.score)"
```

Budgets: **LCP ≤ 2.5s, CLS ≤ 0.05, accessibility ≥ 0.95.** If LCP misses, the usual culprit is the four blurred orbs painting before text — give `.rb-orb` `content-visibility: auto` and re-measure. If accessibility misses, read the failing audits before changing anything; contrast against the mesh is the likely cause and `glass-strong` is the fix.

Record the three numbers in the commit message so Wave 2 has a baseline to compare against.

- [ ] **Step 7: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/website
git add website/scripts/make-og.mjs website/public/og.png website/package.json website/package-lock.json website/app/layout.js
git commit -m "fix(website): real PNG OpenGraph card, and remove the invented hero numbers"
git push origin feat/website-revamp
```

---

## What Wave 1 deliberately leaves out

- **The new brain sections** — the night-shift dial and the risk-gate "it acts" demo from the companion. They are their own plan, written once the hero is live and judged at real size.
- **Waves 2–4** — `/pricing`, `/features/*`, blog, FAQ, glossary, ROI calculator, `/vs/*`, privacy, terms. Those routes stay on the old theme until their own plans.
- **Legacy CSS deletion** — `.particles*`, `.scene-section`, `.lenis*`, `panel-float` and friends stay in `globals.css` until the components using them are gone in Wave 4.
- **The legacy `components/Nav.jsx` / `Foot.jsx`** — still serving `/privacy`, `/terms`, `/faq`, `/glossary`. They keep the Widski attribution already added and are deleted in Wave 4.
