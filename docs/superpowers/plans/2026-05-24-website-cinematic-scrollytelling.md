# Website Cinematic Scrollytelling — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/` as a cinematic 8-scene scrollytelling story; mechanically restyle 15 inner pages with new tokens and shared Nav/Foot; generate Higgsfield assets within a 32-credit budget.

**Architecture:** Next.js 16 App Router static export. Home page is a sequence of `position: sticky` pinned scenes choreographed by Framer Motion `useScroll`. 5 scenes use Higgsfield-generated MP4/WebM video (Seedance 1.5 Pro, 9:16, 4s); 3 scenes use Higgsfield stills (Seedream 4.5) animated in-browser via Ken Burns + parallax. Inner pages keep their layouts; only tokens + Nav/Foot change.

**Tech Stack:** Next.js 16 (App Router, static export), React 19, Tailwind CSS 4 (inline `@theme` in `globals.css`), Framer Motion 12, Anton (new font via `next/font/google`), Plausible Analytics, Higgsfield MCP tools for asset generation, ffmpeg for video transcoding.

**Spec:** `docs/superpowers/specs/2026-05-24-website-cinematic-scrollytelling-design.md`

**Working directory:** All paths relative to `website/` unless explicitly prefixed with `docs/`.

**Testing note:** `website/` has no test runner. Tasks below use:
- **Inline node smoke scripts** for pure functions (validation regex, scroll math) — written into the task, run once, deleted
- **Manual verification gates** for visual components — explicit browser checks against `npm run dev`
- **Build verification** (`npm run build`) at end-of-phase commits to catch type/import errors
- **Lighthouse audit** at the end for performance/a11y/SEO gates

---

## File Inventory

### New files

| Path | Purpose |
|---|---|
| `website/app/globals.css` | (modify) extended `@theme` block — new color/motion tokens, new font var |
| `website/app/layout.js` | (modify) register Anton font, add Plausible script |
| `website/components/Nav.jsx` | Unified nav (replaces Navbar.jsx + NavbarV2.jsx) |
| `website/components/Foot.jsx` | Unified footer with `variant` prop |
| `website/public/logo-mark.svg` | Small monogram for nav |
| `website/public/logo-wordmark.svg` | Full wordmark for footer + finale |
| `website/components/scrollytelling/CopyReveal.jsx` | Scroll-progress text reveal primitive |
| `website/components/scrollytelling/AmbientBackdrop.jsx` | Desktop-only blurred bg extension of scene video/still |
| `website/components/scrollytelling/ParticleLayer.jsx` | Rain/steam/dust CSS animations |
| `website/components/scrollytelling/SceneVideo.jsx` | Video player with lazy load + IntersectionObserver |
| `website/components/scrollytelling/SceneStill.jsx` | Still with Ken Burns + parallax |
| `website/components/scrollytelling/PinnedScene.jsx` | Reusable pinned-section shell |
| `website/components/scrollytelling/ChapterMarker.jsx` | "Before"/"After" act indicator |
| `website/components/scrollytelling/SmashCutBreak.jsx` | Act-break text-card section |
| `website/components/scrollytelling/FinaleCTA.jsx` | End-of-scroll lead-capture section |
| `website/app/(home)/_scenes/scene-config.js` | Single source of truth for 8 scenes |
| `website/app/(home)/_scenes/Scene01Door.jsx` | Scene 1 (video) |
| `website/app/(home)/_scenes/Scene02WrongOrder.jsx` | Scene 2 (video) |
| `website/app/(home)/_scenes/Scene03PassFire.jsx` | Scene 3 (video) |
| `website/app/(home)/_scenes/Scene04Ledger.jsx` | Scene 4 (still) |
| `website/app/(home)/_scenes/Scene05Scan.jsx` | Scene 5 (still) |
| `website/app/(home)/_scenes/Scene06Kds.jsx` | Scene 6 (video) |
| `website/app/(home)/_scenes/Scene07Brain.jsx` | Scene 7 (still) |
| `website/app/(home)/_scenes/Scene08Chai.jsx` | Scene 8 (video) |
| `website/app/page.js` | (rewrite) cinematic home shell |
| `website/public/images/scenes/scene-{01..08}-hero.webp` | 8 Higgsfield stills |
| `website/public/videos/scenes/scene-{01,02,03,06,08}.mp4` | 5 Higgsfield videos (H.264) |
| `website/public/videos/scenes/scene-{01,02,03,06,08}.webm` | 5 Higgsfield videos (AV1) |

### Modified files

15 inner page files (mechanical Nav/Foot swap + hex-color audit) — listed under Task 5.

### Deleted files

27 home-only components + 5 stale public SVGs + 2 oversized logo PNGs — listed under Task 16.

---

## Phase A — Foundation (no Higgsfield credits used)

### Task 1: Update design tokens + register Anton font + add Plausible

**Files:**
- Modify: `website/app/globals.css`
- Modify: `website/app/layout.js`
- Modify: `website/package.json` (no new deps; verify Framer Motion 12 + qrcode.react already present)

- [ ] **Step 1: Read current globals.css to find the `@theme` block**

Run: `head -60 website/app/globals.css`
Expected: existing `@theme` block with `--color-primary-*` and `--font-sans` definitions.

- [ ] **Step 2: Replace the `@theme` block with the new token set**

Edit `website/app/globals.css`. Replace whatever `@theme` block exists with:

```css
@theme {
  /* Surfaces */
  --color-surface-base: #050505;
  --color-surface-raised: #0d0d0d;
  --color-surface-border: #1f1f1f;
  --color-surface-elevated: #161616;

  /* Type */
  --color-text-primary: #f5f5f5;
  --color-text-secondary: #a3a3a3;
  --color-text-tertiary: #6b6b6b;
  --color-text-inverse: #050505;

  /* Brand — tonal Before/After */
  --color-ember-500: #d94a26;
  --color-ember-600: #b53a1c;
  --color-amber-500: #f59e0b;
  --color-amber-400: #fbbf24;
  --color-amber-300: #fcd34d;

  --color-primary: var(--color-amber-500);
  --color-primary-hover: var(--color-amber-400);

  /* Semantic */
  --color-success: #22c55e;
  --color-danger: #ef4444;

  /* Motion */
  --ease-cinema: cubic-bezier(0.22, 1, 0.36, 1);
  --ease-snap: cubic-bezier(0.6, 0, 0.2, 1);
  --duration-fast: 200ms;
  --duration-base: 480ms;
  --duration-slow: 900ms;

  /* Fonts */
  --font-body: var(--font-dm-sans);
  --font-heading: var(--font-instrument-sans);
  --font-display: var(--font-anton);
}
```

Leave existing legacy `--color-primary-50..900` definitions in the file but un-themed (just CSS custom properties, not under `@theme`) — they're still referenced by some inner-page components and the hex audit in Task 14 will migrate or delete them.

- [ ] **Step 3: Register Anton font in layout.js**

Edit `website/app/layout.js`. Find the existing `Instrument_Sans` and `DM_Sans` imports and add `Anton`. Find the `<html>` element's `className` and add `anton.variable`.

```jsx
import { Instrument_Sans, DM_Sans, Anton } from "next/font/google";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-instrument-sans",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-dm-sans",
  display: "swap",
});

const anton = Anton({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-anton",
  display: "swap",
});

// in the render:
<html lang="en" className={`${instrumentSans.variable} ${dmSans.variable} ${anton.variable}`}>
```

- [ ] **Step 4: Add Plausible script tag**

In the same `layout.js`, inside `<head>` (or via Next.js `<Script>`), add:

```jsx
import Script from "next/script";

// inside the <html><body>...
<Script
  defer
  data-domain="restrobomb.com"
  src="https://plausible.io/js/script.js"
  strategy="afterInteractive"
/>
```

- [ ] **Step 5: Verify the build still compiles**

Run: `cd website && npm run build`
Expected: build succeeds; `out/` regenerates with new font + token output.

- [ ] **Step 6: Commit**

```bash
git add website/app/globals.css website/app/layout.js
git commit -m "feat(website): add cinematic design tokens, Anton font, Plausible analytics"
```

---

### Task 2: Create logo SVG assets

**Files:**
- Create: `website/public/logo-mark.svg`
- Create: `website/public/logo-wordmark.svg`

- [ ] **Step 1: Create logo-mark.svg (R-with-flame monogram)**

Create `website/public/logo-mark.svg`:

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" fill="none">
  <rect x="2" y="2" width="36" height="36" rx="8" fill="currentColor" opacity="0.08"/>
  <path d="M11 30 V10 H22 a6 6 0 0 1 0 12 H15 m7 0 l7 8" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="31" cy="11" r="2.5" fill="#f59e0b"/>
</svg>
```

- [ ] **Step 2: Create logo-wordmark.svg ("RESTROBOMB" in Anton)**

Create `website/public/logo-wordmark.svg`:

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 32" fill="none">
  <text x="0" y="26" font-family="Anton, Impact, sans-serif" font-size="32" font-weight="400" letter-spacing="0.04em" fill="currentColor">RESTROBOMB</text>
  <circle cx="232" cy="8" r="3" fill="#f59e0b"/>
</svg>
```

- [ ] **Step 3: Visual smoke check**

Run: `cd website && npm run dev` (background, kill after check)
Open: http://localhost:3000/logo-mark.svg and http://localhost:3000/logo-wordmark.svg
Expected: both SVGs render; mark shows an R-shape with an amber dot top-right; wordmark shows "RESTROBOMB" with amber dot.

- [ ] **Step 4: Commit**

```bash
git add website/public/logo-mark.svg website/public/logo-wordmark.svg
git commit -m "feat(website): add SVG logo mark and wordmark"
```

---

### Task 3: Build unified `<Nav />` component

**Files:**
- Create: `website/components/Nav.jsx`

- [ ] **Step 1: Write Nav.jsx**

Create `website/components/Nav.jsx`:

```jsx
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { motion, useScroll, useMotionValueEvent } from "framer-motion";

const PRODUCT_LINKS = [
  { href: "/features/qr-ordering", label: "QR Ordering" },
  { href: "/features/kitchen-display", label: "Kitchen Display" },
  { href: "/features/ai-engine", label: "AI Engine" },
  { href: "/features/inventory", label: "Inventory" },
  { href: "/features/analytics", label: "Analytics" },
];

const COMPARE_LINKS = [
  { href: "/vs/petpooja", label: "vs Petpooja" },
  { href: "/vs/dotpe", label: "vs DotPe" },
  { href: "/vs/posist", label: "vs POSist" },
];

export default function Nav({ variant = "transparent" }) {
  const [scrolled, setScrolled] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { scrollY } = useScroll();

  useMotionValueEvent(scrollY, "change", (latest) => {
    setScrolled(latest > window.innerHeight * 0.8);
  });

  const isSolid = variant === "solid" || scrolled;
  const ctaHref = variant === "transparent" ? "#finale" : "#";

  return (
    <>
      <header
        className={`fixed top-0 inset-x-0 z-50 h-16 transition-colors duration-300 ${
          isSolid ? "bg-surface-base/85 backdrop-blur border-b border-surface-border" : "bg-transparent"
        }`}
      >
        <nav className="mx-auto max-w-7xl h-full px-4 sm:px-6 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-text-primary">
            <img src="/logo-mark.svg" alt="RestroBomb" className="h-8 w-8" />
            <span className="font-display tracking-wider text-lg hidden sm:inline">RESTROBOMB</span>
          </Link>

          <ul className="hidden md:flex items-center gap-8 text-sm text-text-secondary">
            <li className="group relative">
              <button className="hover:text-text-primary transition-colors">Features</button>
              <div className="absolute top-full left-0 mt-2 w-56 rounded-lg bg-surface-raised border border-surface-border opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all">
                {PRODUCT_LINKS.map((link) => (
                  <Link key={link.href} href={link.href} className="block px-4 py-2 hover:bg-surface-elevated text-text-secondary hover:text-text-primary">
                    {link.label}
                  </Link>
                ))}
              </div>
            </li>
            <li><Link href="/pricing" className="hover:text-text-primary transition-colors">Pricing</Link></li>
            <li className="group relative">
              <button className="hover:text-text-primary transition-colors">Compare</button>
              <div className="absolute top-full left-0 mt-2 w-44 rounded-lg bg-surface-raised border border-surface-border opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all">
                {COMPARE_LINKS.map((link) => (
                  <Link key={link.href} href={link.href} className="block px-4 py-2 hover:bg-surface-elevated text-text-secondary hover:text-text-primary">
                    {link.label}
                  </Link>
                ))}
              </div>
            </li>
            <li><Link href="/blog" className="hover:text-text-primary transition-colors">Blog</Link></li>
          </ul>

          <Link
            href={ctaHref}
            className="hidden md:inline-flex items-center px-4 py-2 rounded-md bg-amber-500 text-surface-base font-medium text-sm hover:bg-amber-400 transition-colors"
          >
            Book Demo
          </Link>

          <button
            onClick={() => setDrawerOpen(true)}
            className="md:hidden p-2 text-text-primary"
            aria-label="Open menu"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
        </nav>
      </header>

      {drawerOpen && (
        <div className="fixed inset-0 z-[60] md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setDrawerOpen(false)} />
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 top-0 bottom-0 w-[85%] max-w-sm bg-surface-base p-6 flex flex-col"
          >
            <button onClick={() => setDrawerOpen(false)} className="self-end p-2 text-text-primary" aria-label="Close menu">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="6" y1="6" x2="18" y2="18" />
                <line x1="6" y1="18" x2="18" y2="6" />
              </svg>
            </button>
            <div className="flex-1 mt-8 space-y-1 text-text-secondary">
              {PRODUCT_LINKS.map((link) => (
                <Link key={link.href} href={link.href} className="block px-3 py-3 hover:bg-surface-elevated rounded-md" onClick={() => setDrawerOpen(false)}>{link.label}</Link>
              ))}
              <Link href="/pricing" className="block px-3 py-3 hover:bg-surface-elevated rounded-md" onClick={() => setDrawerOpen(false)}>Pricing</Link>
              {COMPARE_LINKS.map((link) => (
                <Link key={link.href} href={link.href} className="block px-3 py-3 hover:bg-surface-elevated rounded-md" onClick={() => setDrawerOpen(false)}>{link.label}</Link>
              ))}
              <Link href="/blog" className="block px-3 py-3 hover:bg-surface-elevated rounded-md" onClick={() => setDrawerOpen(false)}>Blog</Link>
              <Link href="/faq" className="block px-3 py-3 hover:bg-surface-elevated rounded-md" onClick={() => setDrawerOpen(false)}>FAQ</Link>
            </div>
            <Link
              href={ctaHref}
              className="block text-center px-4 py-3 rounded-md bg-amber-500 text-surface-base font-medium"
              onClick={() => setDrawerOpen(false)}
            >
              Book Demo
            </Link>
          </motion.div>
        </div>
      )}
    </>
  );
}
```

- [ ] **Step 2: Manual verification**

Run: `cd website && npm run dev` (background)
Open: http://localhost:3000
Verify (still shows old home page, but Nav can be wired via temporary import):
- Add temporary `import Nav from "@/components/Nav";` and `<Nav variant="transparent" />` to `app/page.js` at the top of the returned JSX
- Confirm nav is transparent at top, becomes solid after scrolling past first viewport
- Confirm Features and Compare dropdowns show on hover (desktop)
- Confirm hamburger opens a right-side drawer on mobile width (resize browser to <768px)
- Confirm logo mark renders correctly
- Remove the temporary import + render before committing

- [ ] **Step 3: Commit**

```bash
git add website/components/Nav.jsx
git commit -m "feat(website): add unified Nav with transparent/solid variants and mobile drawer"
```

---

### Task 4: Build unified `<Foot />` component with variants

**Files:**
- Create: `website/components/Foot.jsx`

- [ ] **Step 1: Write Foot.jsx**

Create `website/components/Foot.jsx`:

```jsx
import Link from "next/link";

const LEGAL_LINKS = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "mailto:hello@restrobomb.com", label: "Contact" },
];

const PRODUCT_COLUMN = [
  { href: "/features/qr-ordering", label: "QR Ordering" },
  { href: "/features/kitchen-display", label: "Kitchen Display" },
  { href: "/features/ai-engine", label: "AI Engine" },
  { href: "/features/inventory", label: "Inventory" },
  { href: "/features/analytics", label: "Analytics" },
];

const COMPARE_COLUMN = [
  { href: "/vs/petpooja", label: "vs Petpooja" },
  { href: "/vs/dotpe", label: "vs DotPe" },
  { href: "/vs/posist", label: "vs POSist" },
];

const RESOURCES_COLUMN = [
  { href: "/blog", label: "Blog" },
  { href: "/faq", label: "FAQ" },
  { href: "/roi-calculator", label: "ROI Calculator" },
  { href: "/pricing", label: "Pricing" },
];

const COMPANY_COLUMN = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "mailto:hello@restrobomb.com", label: "Contact" },
];

export default function Foot({ variant = "full" }) {
  if (variant === "minimal") {
    return (
      <footer className="bg-surface-base border-t border-surface-border py-8">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-text-tertiary">
          <img src="/logo-wordmark.svg" alt="RestroBomb" className="h-5 text-text-secondary" />
          <span>© 2026 RestroBomb</span>
          <ul className="flex gap-6">
            {LEGAL_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className="hover:text-text-primary transition-colors">{link.label}</Link>
              </li>
            ))}
          </ul>
        </div>
      </footer>
    );
  }

  return (
    <footer className="bg-surface-base border-t border-surface-border py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8 mb-12 text-sm">
          <FooterColumn title="Product" links={PRODUCT_COLUMN} />
          <FooterColumn title="Compare" links={COMPARE_COLUMN} />
          <FooterColumn title="Resources" links={RESOURCES_COLUMN} />
          <FooterColumn title="Company" links={COMPANY_COLUMN} />
        </div>
        <div className="pt-8 border-t border-surface-border flex flex-col sm:flex-row items-center justify-between gap-4">
          <img src="/logo-wordmark.svg" alt="RestroBomb" className="h-6 text-text-secondary" />
          <span className="text-sm text-text-tertiary">© 2026 RestroBomb. Built for restaurants in India.</span>
        </div>
      </div>
    </footer>
  );
}

function FooterColumn({ title, links }) {
  return (
    <div>
      <h3 className="font-medium text-text-primary mb-4">{title}</h3>
      <ul className="space-y-2 text-text-secondary">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="hover:text-text-primary transition-colors">{link.label}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
```

- [ ] **Step 2: Manual verification**

Temporarily add `<Foot variant="minimal" />` and `<Foot variant="full" />` side-by-side at the bottom of `app/page.js`. Run `npm run dev`. Confirm:
- Minimal: single row, wordmark + © + 3 links
- Full: 4-column grid that collapses to 2 columns on mobile
- Both render in dark surface colors
Remove the temp before committing.

- [ ] **Step 3: Commit**

```bash
git add website/components/Foot.jsx
git commit -m "feat(website): add unified Foot with minimal/full variants"
```

---

### Task 5: Swap Nav + Foot across 15 inner pages

**Files (modify):**
- `website/app/pricing/page.js`
- `website/app/faq/page.js`
- `website/app/roi-calculator/page.js`
- `website/app/features/qr-ordering/page.js`
- `website/app/features/kitchen-display/page.js`
- `website/app/features/ai-engine/page.js`
- `website/app/features/inventory/page.js`
- `website/app/features/analytics/page.js`
- `website/app/vs/petpooja/page.js`
- `website/app/vs/dotpe/page.js`
- `website/app/vs/posist/page.js`
- `website/app/blog/page.js`
- `website/app/blog/[slug]/page.js`
- `website/app/privacy/page.js`
- `website/app/terms/page.js`

- [ ] **Step 1: Read one page to learn the existing pattern**

Run: `cat website/app/pricing/page.js`
Identify the imports for `Navbar` / `NavbarV2` / `Footer` / `FooterV2` and where they're rendered in the JSX.

- [ ] **Step 2: For each of the 15 files, apply this mechanical swap**

For each file:
1. Replace any `import Navbar from "@/components/Navbar"` or `NavbarV2` with `import Nav from "@/components/Nav"`
2. Replace any `import Footer from "@/components/Footer"` or `FooterV2` with `import Foot from "@/components/Foot"`
3. Replace JSX `<Navbar ... />` or `<NavbarV2 ... />` with `<Nav variant="solid" />`
4. Replace JSX `<Footer ... />` or `<FooterV2 ... />` with `<Foot variant="full" />`
5. Save

- [ ] **Step 3: Verify the build still compiles**

Run: `cd website && npm run build`
Expected: build succeeds across all 15 routes.

- [ ] **Step 4: Manual spot-check**

Run: `cd website && npm run dev`
Visit: http://localhost:3000/pricing, /faq, /features/qr-ordering, /vs/petpooja, /blog
Verify: every page shows the new Nav at top (solid variant) and the new Foot at bottom (full variant).

- [ ] **Step 5: Commit**

```bash
git add website/app/
git commit -m "refactor(website): swap inner pages to unified Nav+Foot components"
```

---

## Phase B — Scrollytelling primitives (no Higgsfield credits used; placeholder visuals)

### Task 6: Build `<CopyReveal />` primitive

**Files:**
- Create: `website/components/scrollytelling/CopyReveal.jsx`

- [ ] **Step 1: Write CopyReveal.jsx**

Create `website/components/scrollytelling/CopyReveal.jsx`:

```jsx
"use client";

import { motion, useScroll, useTransform } from "framer-motion";
import { useRef } from "react";

/**
 * Reveals content based on scroll progress through its parent section.
 * Reveal window: 15%→30% fade in, hold to 70%, fade out 70%→85%.
 */
export default function CopyReveal({ children, target, className = "" }) {
  const { scrollYProgress } = useScroll({
    target,
    offset: ["start end", "end start"],
  });

  const opacity = useTransform(scrollYProgress, [0.15, 0.30, 0.70, 0.85], [0, 1, 1, 0]);
  const y = useTransform(scrollYProgress, [0.15, 0.30], [12, 0]);

  return (
    <motion.div style={{ opacity, y }} className={className}>
      {children}
    </motion.div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add website/components/scrollytelling/CopyReveal.jsx
git commit -m "feat(website): add CopyReveal scroll-progress primitive"
```

---

### Task 7: Build `<AmbientBackdrop />` and `<ParticleLayer />`

**Files:**
- Create: `website/components/scrollytelling/AmbientBackdrop.jsx`
- Create: `website/components/scrollytelling/ParticleLayer.jsx`

- [ ] **Step 1: Write AmbientBackdrop.jsx**

Create `website/components/scrollytelling/AmbientBackdrop.jsx`:

```jsx
"use client";

import { motion, useScroll, useTransform } from "framer-motion";

/**
 * Desktop-only blurred backdrop that extends a scene's visual edge-to-edge.
 * Uses the same asset URL as the scene's foreground; CSS does the blur.
 */
export default function AmbientBackdrop({ src, type, target }) {
  const { scrollYProgress } = useScroll({ target, offset: ["start end", "end start"] });
  const scale = useTransform(scrollYProgress, [0, 1], [1, 1.03]);
  const y = useTransform(scrollYProgress, [0, 1], ["0%", "-2%"]);

  return (
    <motion.div
      aria-hidden="true"
      style={{ scale, y }}
      className="absolute inset-0 hidden lg:block overflow-hidden pointer-events-none"
    >
      {type === "video" ? (
        <video
          src={src}
          autoPlay
          muted
          playsInline
          loop
          className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-40 saturate-50 scale-110"
        />
      ) : (
        <img
          src={src}
          alt=""
          className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-40 saturate-50 scale-110"
        />
      )}
      <div className="absolute inset-0 bg-surface-base/40" />
    </motion.div>
  );
}
```

- [ ] **Step 2: Write ParticleLayer.jsx**

Create `website/components/scrollytelling/ParticleLayer.jsx`:

```jsx
"use client";

import { motion, useScroll, useTransform } from "framer-motion";

/**
 * Optional scene particles: rain, steam, dust, etc.
 * Each "type" is a pure CSS animation defined in globals.css.
 */
export default function ParticleLayer({ type, target }) {
  const { scrollYProgress } = useScroll({ target, offset: ["start end", "end start"] });
  const opacity = useTransform(scrollYProgress, [0.1, 0.3, 0.7, 0.9], [0, 0.6, 0.6, 0]);

  if (!type) return null;

  return (
    <motion.div
      aria-hidden="true"
      style={{ opacity }}
      className={`absolute inset-0 pointer-events-none particles particles--${type}`}
    />
  );
}
```

- [ ] **Step 3: Add particle keyframes to globals.css**

Append to `website/app/globals.css`:

```css
.particles { mix-blend-mode: screen; }

.particles--rain::before,
.particles--rain::after {
  content: "";
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(180deg, transparent 95%, rgba(180, 200, 220, 0.4) 100%);
  background-size: 3px 80px;
  animation: rainFall 0.6s linear infinite;
}
.particles--rain::after {
  background-size: 2px 60px;
  animation-duration: 0.4s;
  opacity: 0.6;
}

@keyframes rainFall {
  from { background-position: 0 0; }
  to { background-position: 0 80px; }
}

.particles--steam {
  background-image: radial-gradient(ellipse at 20% 80%, rgba(255, 240, 220, 0.15), transparent 50%),
                    radial-gradient(ellipse at 70% 70%, rgba(255, 200, 180, 0.1), transparent 50%);
  animation: steamDrift 12s ease-in-out infinite alternate;
}

@keyframes steamDrift {
  from { background-position: 0 0, 0 0; }
  to { background-position: 30px -40px, -20px -60px; }
}

.particles--dust {
  background-image: radial-gradient(circle at 30% 30%, rgba(255, 220, 180, 0.04) 1px, transparent 1px);
  background-size: 60px 60px;
  animation: dustFloat 30s linear infinite;
}

@keyframes dustFloat {
  from { background-position: 0 0; }
  to { background-position: 60px 60px; }
}

.particles--lamp-flicker {
  background: radial-gradient(circle at 50% 30%, rgba(255, 200, 100, 0.1), transparent 60%);
  animation: lampFlicker 4s ease-in-out infinite;
}

@keyframes lampFlicker {
  0%, 100% { opacity: 0.7; }
  50% { opacity: 1; }
  52% { opacity: 0.6; }
  54% { opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .particles { display: none; }
}
```

- [ ] **Step 4: Commit**

```bash
git add website/components/scrollytelling/AmbientBackdrop.jsx website/components/scrollytelling/ParticleLayer.jsx website/app/globals.css
git commit -m "feat(website): add AmbientBackdrop and ParticleLayer scene primitives"
```

---

### Task 8: Build `<SceneVideo />` and `<SceneStill />`

**Files:**
- Create: `website/components/scrollytelling/SceneVideo.jsx`
- Create: `website/components/scrollytelling/SceneStill.jsx`

- [ ] **Step 1: Write SceneVideo.jsx**

Create `website/components/scrollytelling/SceneVideo.jsx`:

```jsx
"use client";

import { useEffect, useRef, useState } from "react";

/**
 * 9:16 video that auto-plays when in view and pauses when out.
 * Drops its src when more than 2 scenes behind for memory management.
 */
export default function SceneVideo({ mp4, webm, poster, alt = "" }) {
  const videoRef = useRef(null);
  const [shouldLoad, setShouldLoad] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.4) {
            if (!shouldLoad) setShouldLoad(true);
            el.play().catch(() => {});
          } else {
            el.pause();
            if (entry.boundingClientRect.bottom < -window.innerHeight * 2) {
              setShouldLoad(false);
              el.currentTime = 0;
            }
          }
        });
      },
      { threshold: [0, 0.4, 1] }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldLoad]);

  const prefersReducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  if (prefersReducedMotion) {
    return (
      <img
        src={poster}
        alt={alt}
        className="absolute inset-0 w-full h-full object-cover"
      />
    );
  }

  return (
    <video
      ref={videoRef}
      poster={poster}
      muted
      playsInline
      loop
      preload="metadata"
      aria-hidden="true"
      className="absolute inset-0 w-full h-full object-cover"
    >
      {shouldLoad && webm && <source src={webm} type="video/webm" />}
      {shouldLoad && <source src={mp4} type="video/mp4" />}
    </video>
  );
}
```

- [ ] **Step 2: Write SceneStill.jsx**

Create `website/components/scrollytelling/SceneStill.jsx`:

```jsx
"use client";

import { motion, useScroll, useTransform } from "framer-motion";

/**
 * Still image with Ken Burns (pan + zoom) driven by scroll progress.
 */
export default function SceneStill({ src, alt = "", target, direction = "in" }) {
  const { scrollYProgress } = useScroll({ target, offset: ["start end", "end start"] });

  const scale = useTransform(
    scrollYProgress,
    [0, 1],
    direction === "in" ? [1.0, 1.12] : [1.12, 1.0]
  );
  const x = useTransform(scrollYProgress, [0, 1], ["0%", direction === "in" ? "-2%" : "2%"]);

  const prefersReducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  if (prefersReducedMotion) {
    return <img src={src} alt={alt} className="absolute inset-0 w-full h-full object-cover" />;
  }

  return (
    <motion.img
      src={src}
      alt={alt}
      style={{ scale, x }}
      className="absolute inset-0 w-full h-full object-cover"
    />
  );
}
```

- [ ] **Step 3: Commit**

```bash
git add website/components/scrollytelling/SceneVideo.jsx website/components/scrollytelling/SceneStill.jsx
git commit -m "feat(website): add SceneVideo and SceneStill foreground primitives"
```

---

### Task 9: Build `<PinnedScene />` shell + `<ChapterMarker />`

**Files:**
- Create: `website/components/scrollytelling/PinnedScene.jsx`
- Create: `website/components/scrollytelling/ChapterMarker.jsx`

- [ ] **Step 1: Write ChapterMarker.jsx**

Create `website/components/scrollytelling/ChapterMarker.jsx`:

```jsx
"use client";

import { motion, useScroll, useTransform } from "framer-motion";

export default function ChapterMarker({ label, target }) {
  const { scrollYProgress } = useScroll({ target, offset: ["start end", "start start"] });
  const opacity = useTransform(scrollYProgress, [0, 0.5, 1], [0, 1, 0.6]);

  return (
    <motion.div
      style={{ opacity }}
      className="absolute top-8 left-1/2 -translate-x-1/2 text-xs uppercase tracking-[0.3em] text-text-tertiary z-10"
    >
      {label}
    </motion.div>
  );
}
```

- [ ] **Step 2: Write PinnedScene.jsx**

Create `website/components/scrollytelling/PinnedScene.jsx`:

```jsx
"use client";

import { useRef } from "react";
import AmbientBackdrop from "./AmbientBackdrop";
import ParticleLayer from "./ParticleLayer";
import SceneVideo from "./SceneVideo";
import SceneStill from "./SceneStill";
import CopyReveal from "./CopyReveal";
import ChapterMarker from "./ChapterMarker";

/**
 * Pinned-section shell. Composes ambient backdrop + foreground (video or still) +
 * particles + scrollable copy. Each section is 150vh tall, with a 100vh sticky stage.
 */
export default function PinnedScene({ scene }) {
  const sectionRef = useRef(null);

  return (
    <section
      id={`scene-${scene.id}`}
      ref={sectionRef}
      className="relative h-[150vh] bg-surface-base"
    >
      {/* SR-only h2 carries the narrative for screen readers + JS-disabled crawlers */}
      <h2 className="sr-only">{scene.narrative}</h2>

      <div className="sticky top-0 h-screen w-full overflow-hidden">
        {scene.chapter && <ChapterMarker label={scene.chapter} target={sectionRef} />}

        {scene.ambient && (
          <AmbientBackdrop
            src={scene.ambient.src}
            type={scene.ambient.type}
            target={sectionRef}
          />
        )}

        {/* Foreground 9:16 frame */}
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="relative aspect-[9/16] h-full max-h-[100vh] w-auto bg-black overflow-hidden lg:rounded-sm lg:shadow-2xl">
            {scene.kind === "video" ? (
              <SceneVideo
                mp4={scene.video.mp4}
                webm={scene.video.webm}
                poster={scene.video.poster}
                alt={scene.narrative}
              />
            ) : (
              <SceneStill
                src={scene.still.src}
                alt={scene.narrative}
                target={sectionRef}
                direction={scene.still.kenBurns || "in"}
              />
            )}
          </div>
        </div>

        {scene.particles && <ParticleLayer type={scene.particles} target={sectionRef} />}

        {/* Copy layer */}
        <CopyReveal target={sectionRef} className="absolute inset-0 flex items-end lg:items-center pointer-events-none">
          <div className="w-full px-6 pb-24 lg:pb-0 lg:px-16 lg:max-w-md">
            {scene.diegetic && (
              <p className="text-amber-300 text-sm mb-3 font-medium tracking-wide drop-shadow-md">
                {scene.diegetic}
              </p>
            )}
            <p className="font-display text-3xl lg:text-5xl leading-tight text-text-primary drop-shadow-2xl">
              <span className="bg-black/60 px-2 py-1 box-decoration-clone">{scene.narrative}</span>
            </p>
          </div>
        </CopyReveal>
      </div>
    </section>
  );
}
```

- [ ] **Step 3: Commit**

```bash
git add website/components/scrollytelling/PinnedScene.jsx website/components/scrollytelling/ChapterMarker.jsx
git commit -m "feat(website): add PinnedScene shell and ChapterMarker"
```

---

### Task 10: Build `<SmashCutBreak />` and `<FinaleCTA />`

**Files:**
- Create: `website/components/scrollytelling/SmashCutBreak.jsx`
- Create: `website/components/scrollytelling/FinaleCTA.jsx`

- [ ] **Step 1: Write SmashCutBreak.jsx**

Create `website/components/scrollytelling/SmashCutBreak.jsx`:

```jsx
"use client";

import { motion, useScroll, useTransform } from "framer-motion";
import { useRef } from "react";

const CARDS = [
  { text: "Tired of a POS that crashes every Friday?", window: [0.10, 0.20, 0.35, 0.40] },
  { text: "Tired of paying yearly for support that ghosts you?", window: [0.40, 0.50, 0.65, 0.70] },
  { text: "There's a better way.", window: [0.70, 0.80, 0.92, 0.95] },
];

export default function SmashCutBreak() {
  const sectionRef = useRef(null);
  const { scrollYProgress } = useScroll({ target: sectionRef, offset: ["start end", "end start"] });

  return (
    <section ref={sectionRef} className="relative h-screen bg-black">
      <div className="sticky top-0 h-screen flex items-center justify-center px-6">
        {CARDS.map((card, i) => (
          <SmashCard key={i} text={card.text} window={card.window} scrollProgress={scrollYProgress} />
        ))}
      </div>
    </section>
  );
}

function SmashCard({ text, window, scrollProgress }) {
  const opacity = useTransform(scrollProgress, window, [0, 1, 1, 0]);
  const scale = useTransform(scrollProgress, [window[0], window[1]], [0.95, 1]);

  return (
    <motion.p
      style={{ opacity, scale }}
      className="absolute font-display text-4xl lg:text-7xl text-text-primary text-center uppercase tracking-tight max-w-4xl leading-tight"
    >
      {text}
    </motion.p>
  );
}
```

- [ ] **Step 2: Write FinaleCTA.jsx**

Create `website/components/scrollytelling/FinaleCTA.jsx`:

```jsx
"use client";

import { useState } from "react";

const PHONE_REGEX = /^[6-9]\d{9}$/;

function resolveApiBase() {
  if (process.env.NEXT_PUBLIC_API_URL) return process.env.NEXT_PUBLIC_API_URL;
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "restrobomb.com" || host === "www.restrobomb.com") {
      return "https://app.restrobomb.com/api/v1";
    }
  }
  return "http://localhost:5000/api/v1";
}

function normalizePhone(raw) {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("91") && digits.length === 12) return digits.slice(2);
  if (digits.startsWith("0") && digits.length === 11) return digits.slice(1);
  return digits;
}

export default function FinaleCTA() {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [state, setState] = useState("idle"); // idle | submitting | success | error
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    const trimmedName = name.trim();
    const normalizedPhone = normalizePhone(phone);
    if (trimmedName.length < 2) {
      setError("Please enter your name");
      return;
    }
    if (!PHONE_REGEX.test(normalizedPhone)) {
      setError("Please enter a valid 10-digit Indian mobile number");
      return;
    }
    setState("submitting");
    try {
      const res = await fetch(`${resolveApiBase()}/public/leads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmedName, phone: normalizedPhone, source: "home_finale" }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setState("success");
      if (typeof window !== "undefined" && window.dataLayer) {
        window.dataLayer.push({ event: "demo_lead_submitted" });
      }
      if (typeof window !== "undefined" && window.plausible) {
        window.plausible("demo_lead_submitted");
      }
    } catch (err) {
      console.error(err);
      setState("error");
      setError("Something went wrong. Please try again.");
    }
  }

  return (
    <section id="finale" className="relative min-h-screen bg-surface-base flex items-center justify-center px-6 py-24">
      <div className="max-w-2xl w-full text-center">
        <h2 className="font-display text-5xl lg:text-7xl text-text-primary uppercase tracking-tight leading-tight mb-12">
          Your Friday.<br />Without the fire.
        </h2>

        {state === "success" ? (
          <p className="text-text-secondary text-lg">
            Got it. We'll call within 24 hours. — RestroBomb team
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 max-w-md mx-auto">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              autoComplete="name"
              className="w-full px-4 py-3 bg-surface-raised border border-surface-border rounded-md text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-amber-500"
              disabled={state === "submitting"}
            />
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Mobile number"
              autoComplete="tel"
              className="w-full px-4 py-3 bg-surface-raised border border-surface-border rounded-md text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-amber-500"
              disabled={state === "submitting"}
            />
            {error && <p className="text-danger text-sm">{error}</p>}
            <button
              type="submit"
              disabled={state === "submitting"}
              className="w-full px-6 py-3 rounded-md bg-amber-500 text-surface-base font-medium hover:bg-amber-400 transition-colors disabled:opacity-60"
            >
              {state === "submitting" ? "Sending…" : "Book a 15-min demo →"}
            </button>
          </form>
        )}

        <div className="mt-16 flex justify-center">
          <img src="/logo-wordmark.svg" alt="" className="h-5 text-text-tertiary" />
        </div>
      </div>
    </section>
  );
}
```

- [ ] **Step 3: TDD the phone normalization helper inline**

Run this one-shot node script to verify the regex + normalizer:

```bash
cd website && node -e '
const PHONE_REGEX = /^[6-9]\d{9}$/;
function normalizePhone(raw) {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("91") && digits.length === 12) return digits.slice(2);
  if (digits.startsWith("0") && digits.length === 11) return digits.slice(1);
  return digits;
}
const cases = [
  ["9876543210", true],
  ["+91 98765 43210", true],
  ["091-9876543210", true],
  ["91 9876543210", true],
  ["12345", false],
  ["1234567890", false],
  ["abcdefghij", false],
];
let pass = 0, fail = 0;
for (const [input, expected] of cases) {
  const got = PHONE_REGEX.test(normalizePhone(input));
  if (got === expected) { pass++; } else { fail++; console.error("FAIL", input, "expected", expected, "got", got); }
}
console.log(`${pass}/${cases.length} passed`);
process.exit(fail ? 1 : 0);
'
```

Expected: `7/7 passed`. If anything fails, fix the regex/normalizer before continuing.

- [ ] **Step 4: Commit**

```bash
git add website/components/scrollytelling/SmashCutBreak.jsx website/components/scrollytelling/FinaleCTA.jsx
git commit -m "feat(website): add SmashCutBreak and FinaleCTA sections"
```

---

### Task 11: Define scene config + 8 scene components

**Files:**
- Create: `website/app/(home)/_scenes/scene-config.js`
- Create: 8 scene wrapper files

- [ ] **Step 1: Write scene-config.js**

Create `website/app/(home)/_scenes/scene-config.js`:

```js
/**
 * Single source of truth for all 8 scenes.
 * Asset paths assume Higgsfield outputs land under /public/{images,videos}/scenes/.
 */
export const SCENES = [
  {
    id: "01",
    kind: "video",
    chapter: "Before",
    narrative: "Friday, 9:14 PM. You're already losing tables you don't have.",
    diegetic: "Sir, 20 minute aur.",
    particles: "rain",
    video: {
      mp4: "/videos/scenes/scene-01.mp4",
      webm: "/videos/scenes/scene-01.webm",
      poster: "/images/scenes/scene-01-hero.webp",
    },
    ambient: { src: "/videos/scenes/scene-01.mp4", type: "video" },
  },
  {
    id: "02",
    kind: "video",
    chapter: "Before",
    narrative: "One wrong order. One angry table. One refund you'll eat.",
    diegetic: "Bhaiya, ye nahi mangaya tha.",
    particles: null,
    video: {
      mp4: "/videos/scenes/scene-02.mp4",
      webm: "/videos/scenes/scene-02.webm",
      poster: "/images/scenes/scene-02-hero.webp",
    },
    ambient: { src: "/videos/scenes/scene-02.mp4", type: "video" },
  },
  {
    id: "03",
    kind: "video",
    chapter: "Before",
    narrative: "Twelve tickets behind. The kitchen can't see what's coming next.",
    diegetic: "Table 7 ka kahan hai!",
    particles: "steam",
    video: {
      mp4: "/videos/scenes/scene-03.mp4",
      webm: "/videos/scenes/scene-03.webm",
      poster: "/images/scenes/scene-03-hero.webp",
    },
    ambient: { src: "/videos/scenes/scene-03.mp4", type: "video" },
  },
  {
    id: "04",
    kind: "still",
    chapter: "Before",
    narrative: "Three hours after closing. The numbers still don't add up.",
    diegetic: null,
    particles: "lamp-flicker",
    still: { src: "/images/scenes/scene-04-hero.webp", kenBurns: "in" },
    ambient: { src: "/images/scenes/scene-04-hero.webp", type: "image" },
  },
  {
    id: "05",
    kind: "still",
    chapter: "After",
    narrative: "No app. No queue. No waiter waiting on you.",
    diegetic: "Scan. Order. Done.",
    particles: null,
    still: { src: "/images/scenes/scene-05-hero.webp", kenBurns: "in" },
    ambient: { src: "/images/scenes/scene-05-hero.webp", type: "image" },
  },
  {
    id: "06",
    kind: "video",
    chapter: "After",
    narrative: "Every order. Every station. Every second accounted for.",
    diegetic: "Table 7 — 4 items — 6 min",
    particles: "steam",
    video: {
      mp4: "/videos/scenes/scene-06.mp4",
      webm: "/videos/scenes/scene-06.webm",
      poster: "/images/scenes/scene-06-hero.webp",
    },
    ambient: { src: "/videos/scenes/scene-06.mp4", type: "video" },
  },
  {
    id: "07",
    kind: "still",
    chapter: "After",
    narrative: "The AI watches what you can't. Stock. Trends. Tomorrow's prep.",
    diegetic: null,
    particles: null,
    still: { src: "/images/scenes/scene-07-hero.webp", kenBurns: "out" },
    ambient: { src: "/images/scenes/scene-07-hero.webp", type: "image" },
  },
  {
    id: "08",
    kind: "video",
    chapter: "After",
    narrative: "Friday closed at 11:30. Numbers already done. So is the chai.",
    diegetic: null,
    particles: "lamp-flicker",
    video: {
      mp4: "/videos/scenes/scene-08.mp4",
      webm: "/videos/scenes/scene-08.webm",
      poster: "/images/scenes/scene-08-hero.webp",
    },
    ambient: { src: "/videos/scenes/scene-08.mp4", type: "video" },
  },
];
```

- [ ] **Step 2: Add placeholder scene assets**

Since real assets come in Phase C, drop in placeholders so the page renders:

```bash
mkdir -p website/public/images/scenes website/public/videos/scenes
cd website/public/images/scenes
for i in 01 02 03 04 05 06 07 08; do
  printf 'P6\n540 960\n255\n' > scene-$i-hero.ppm
  # Generate a 1KB solid-color placeholder webp using ImageMagick if available, else use a colored PNG
  if command -v convert >/dev/null 2>&1; then
    convert -size 540x960 xc:'#1a1a1a' -fill '#f59e0b' -gravity center -pointsize 80 -annotate 0 "$i" scene-$i-hero.webp
  else
    # Fallback: a 1x1 dark pixel WebP via raw bytes (54-byte placeholder)
    printf 'RIFF\x24\x00\x00\x00WEBPVP8 \x18\x00\x00\x000\x01\x00\x9d\x01\x2a\x01\x00\x01\x00\x02\x00\x34\x25\xa4\x00\x03p\x00\xfe\xfb\x94\x00\x00' > scene-$i-hero.webp
  fi
  rm scene-$i-hero.ppm
done
cd ../videos/scenes
# Empty placeholder MP4/WebM so the page doesn't 404; videos will show as black until Phase C
touch scene-01.mp4 scene-01.webm scene-02.mp4 scene-02.webm scene-03.mp4 scene-03.webm scene-06.mp4 scene-06.webm scene-08.mp4 scene-08.webm
cd -
```

- [ ] **Step 3: Write the 8 scene component files**

Each is a thin wrapper around `<PinnedScene scene={SCENES[N]} />`. Create one per scene; they exist as separate files mainly for clarity and to make it easy to spot-customize a single scene later.

For each scene 1-8, create `website/app/(home)/_scenes/Scene{NN}{Name}.jsx`:

```jsx
// Scene01Door.jsx
import PinnedScene from "@/components/scrollytelling/PinnedScene";
import { SCENES } from "./scene-config";

export default function Scene01Door() {
  return <PinnedScene scene={SCENES[0]} />;
}
```

Repeat for Scene02WrongOrder (index 1), Scene03PassFire (2), Scene04Ledger (3), Scene05Scan (4), Scene06Kds (5), Scene07Brain (6), Scene08Chai (7).

- [ ] **Step 4: Commit**

```bash
git add website/app/\(home\)/_scenes/ website/public/images/scenes/ website/public/videos/scenes/
git commit -m "feat(website): add scene config, 8 scene wrappers, placeholder assets"
```

---

### Task 12: Rewrite `/` home page using all the scrollytelling components

**Files:**
- Modify: `website/app/page.js` (full rewrite)

- [ ] **Step 1: Replace app/page.js entirely**

Replace `website/app/page.js` with:

```jsx
import Nav from "@/components/Nav";
import Foot from "@/components/Foot";
import SmashCutBreak from "@/components/scrollytelling/SmashCutBreak";
import FinaleCTA from "@/components/scrollytelling/FinaleCTA";
import Scene01Door from "./(home)/_scenes/Scene01Door";
import Scene02WrongOrder from "./(home)/_scenes/Scene02WrongOrder";
import Scene03PassFire from "./(home)/_scenes/Scene03PassFire";
import Scene04Ledger from "./(home)/_scenes/Scene04Ledger";
import Scene05Scan from "./(home)/_scenes/Scene05Scan";
import Scene06Kds from "./(home)/_scenes/Scene06Kds";
import Scene07Brain from "./(home)/_scenes/Scene07Brain";
import Scene08Chai from "./(home)/_scenes/Scene08Chai";

export const metadata = {
  title: "RestroBomb — Restaurant Management Software India | QR Ordering, KDS & AI Brain",
  description: "India's smartest restaurant management platform. QR scan-to-order, real-time kitchen display, AI-powered daily pulse & analytics. Cafe plans from ₹999/month. No app download needed.",
};

export default function Home() {
  return (
    <main className="bg-surface-base text-text-primary">
      <a href="#finale" className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] bg-amber-500 text-surface-base px-4 py-2 rounded">
        Skip to demo form
      </a>
      <Nav variant="transparent" />

      {/* Act I — Before */}
      <Scene01Door />
      <Scene02WrongOrder />
      <Scene03PassFire />
      <Scene04Ledger />

      {/* Act break */}
      <SmashCutBreak />

      {/* Act II — After */}
      <Scene05Scan />
      <Scene06Kds />
      <Scene07Brain />
      <Scene08Chai />

      {/* Finale */}
      <FinaleCTA />

      <Foot variant="minimal" />
    </main>
  );
}
```

- [ ] **Step 2: Verify build**

Run: `cd website && npm run build`
Expected: build succeeds.

- [ ] **Step 3: Manual verification gate**

Run: `cd website && npm run dev`
Open: http://localhost:3000
Verify:
- Nav appears transparent at top
- Scrolling reveals 8 placeholder scenes (orange numbers 01-08 on dark background, or solid blocks)
- Between scene 4 and scene 5, the smash-cut text cards fade in sequence as you scroll
- After scene 8, the finale section appears with the "Your Friday. Without the fire." headline and the 2-field form
- Form: try submitting with empty fields → see "Please enter your name". Try with bad phone → "Please enter a valid 10-digit Indian mobile number". Try with `Test` + `9876543210` → if backend is reachable, see success state; if not, see error
- Footer at the very bottom is the minimal variant
- Refresh with browser DevTools "Reduce motion" enabled → confirm scenes show as still images (or solid colors with placeholders), no Ken Burns/parallax

- [ ] **Step 4: Commit**

```bash
git add website/app/page.js
git commit -m "feat(website): rewrite home as cinematic 8-scene scrollytelling"
```

---

## Phase C — Higgsfield asset generation (uses credits)

### Task 13: Generate 8 hero stills via Higgsfield (8 credits)

This task is interactive — the operator runs the MCP tool calls, reviews each output, and re-rolls weak ones. Each re-roll = 1 additional credit.

**Files (output):**
- `website/public/images/scenes/scene-{01..08}-hero.webp` (overwrite placeholders)

- [ ] **Step 1: Confirm credit balance ≥ 8**

Use the `mcp__claude_ai_Higgsfield__balance` tool. Confirm `credits` field ≥ 8. If less, abort and top up.

- [ ] **Step 2: For each scene 01-08, run one Seedream 4.5 generation**

Use the `mcp__claude_ai_Higgsfield__generate_image` tool with these prompts. Aspect ratio: **9:16**. Quality: **basic** (1 credit). Save outputs to the matching `scene-NN-hero.webp` path under `website/public/images/scenes/`.

**Scene 01 — door**
> Vertical 9:16. Low POV from inside a small Indian dining restaurant looking through a glass door toward the entrance. Monsoon rain streaking the glass, six people crowded in the vestibule waiting, one customer checking their phone, a hostess gesturing apologetically. Cool fluorescent 5500K lighting, slight desaturation, handheld 35mm street-photography feel, shallow depth of field. Real-photo aesthetic, no text.

**Scene 02 — wrong order**
> Vertical 9:16. Over-the-shoulder POV of a waiter in a small Indian restaurant scribbling on a paper notepad, an irritated middle-aged customer pointing at a menu. Background: tables, soft kitchen smoke. Cool fluorescent grade, slight desaturation, handheld documentary feel. Real-photo aesthetic, no text.

**Scene 03 — pass on fire**
> Vertical 9:16. Tight close-up on a stainless-steel kitchen pass in an Indian restaurant during a Friday dinner rush. A paper-ticket spike with a stack of curling KOT slips, an overhead heat lamp, a sweating chef's hands moving across a tava. Steam, slight smoke, oily reflections. Cool fluorescent grade, heavy contrast, handheld feel. Real-photo aesthetic, no text.

**Scene 04 — ledger**
> Vertical 9:16. Top-down still life shot in a closed Indian restaurant at 11:47 PM. A handwritten paper ledger book under a warm desk lamp, a calculator showing a numeric figure, a half-eaten paratha on a steel plate, a clock visible in the corner showing 11:47, a man's hand resting on his forehead (out of focus, edge of frame). Warm tungsten lamp light, deep shadows, melancholy atmosphere. Real-photo aesthetic, no text.

**Scene 05 — scan**
> Vertical 9:16. Close-up still of a smartphone held over a small QR code printed on a stand-up table card, on a clean polished wooden restaurant table. Warm golden bulb light from above, a glass of water with condensation beading, a folded paper menu visible at the edge. Phone screen glowing slightly. Cinematic warm tungsten 3200K grade, soft bokeh background of dining room. Real-photo aesthetic, no text.

**Scene 06 — KDS**
> Vertical 9:16. POV behind a kitchen pass in a modern Indian restaurant kitchen. A wall-mounted dark-themed kitchen display screen showing colorful order cards in different stages. A chef's hands cleanly plating in foreground, no paper tickets, no chaos. Warm tungsten grade, stabilized cinematic feel, controlled steam, golden hour interior light. Real-photo aesthetic, no text on screen.

**Scene 07 — Brain notices**
> Vertical 9:16. Tight cinematic still of a modern laptop screen showing a clean dashboard notification card with a soft glow, sitting on a wooden table in a warm-lit Indian restaurant. Background bokeh of dining tables and golden lamp lights. Warm tungsten 3200K grade, shallow depth of field, ARRI Alexa look. Real-photo aesthetic, no readable text on the screen.

**Scene 08 — chai**
> Vertical 9:16. From behind the shoulder of a man sitting at a window-side table in a closed Indian restaurant at 11:30 PM. A small chai cup steaming in front of him, a laptop showing a colorful dashboard, hands wrapped around the cup, a single warm bulb above. Window glow from outside, soft outdoor reflections. Peaceful, no tension. Warm tungsten grade, cinematic stabilized frame. Real-photo aesthetic, no text.

Confirm cost: after generating all 8, total = 8 credits. Balance should drop by 8.

- [ ] **Step 3: Review gate — all 8 stills together**

Open all 8 generated `.webp` files. For each:
- Does it match the scene description?
- Does the tonal grade match (cool for 01-04, warm for 05-08)?
- Any artifacts that would be jarring on a marketing site?

If a scene is weak, re-roll once (+1 credit). Budget allows up to 3 re-rolls (~3 of the 3.2-credit buffer).

- [ ] **Step 4: Save accepted stills to repo**

Overwrite the placeholder files at `website/public/images/scenes/scene-NN-hero.webp` with the accepted Higgsfield outputs.

- [ ] **Step 5: Commit**

```bash
git add website/public/images/scenes/
git commit -m "feat(website): add 8 Higgsfield hero stills for scrollytelling scenes"
```

---

### Task 14: Generate 5 videos via Seedance 1.5 Pro (24 credits) + transcode

This task is interactive — operator runs each MCP call, reviews, and re-rolls if needed. Each video re-roll = 4.8 additional credits (avoid if possible).

**Files (output):**
- `website/public/videos/scenes/scene-{01,02,03,06,08}.mp4`
- `website/public/videos/scenes/scene-{01,02,03,06,08}.webm`

- [ ] **Step 1: Confirm credit balance ≥ 24**

Use `mcp__claude_ai_Higgsfield__balance`. Confirm `credits` ≥ 24.

- [ ] **Step 2: For each video scene (01, 02, 03, 06, 08), run one Seedance 1.5 Pro image-to-video generation**

Use the `mcp__claude_ai_Higgsfield__generate_video` tool with:
- model_id: `seedance_1_5`
- start_image: the matching `scene-NN-hero.webp` from Task 13
- duration: `4`
- resolution: `720p`
- aspect_ratio: `9:16`

Motion prompts:

**Scene 01:** *Subtle handheld camera drift, queue shifting slightly, one customer checking their phone, the hostess gently shaking her head. Rain continues to streak the glass. 4 seconds.*

**Scene 02:** *The waiter scribbles, looks up, the customer's pointing finger holds. Slight zoom-in over the shoulder. Subtle frustration in the body language. 4 seconds.*

**Scene 03:** *Steam rising through frame, heat-lamp glow, chef's hands moving fast across the tava, one KOT slip curls at the edge from heat, a bell visible but not ringing. Subtle handheld drift. 4 seconds.*

**Scene 06:** *Order cards on the KDS slide gently across status columns, chef's hands plate in foreground, soft steam rising, golden warm light. Stabilized smooth tracking, no shake. 4 seconds.*

**Scene 08:** *Steam rising slowly from the chai cup, a gentle breath movement of the man, warm window glow flickers subtly. Peaceful, almost still. Stabilized frame, no shake. 4 seconds.*

Total: 5 × 4.8 = 24 credits. Balance drops by 24.

- [ ] **Step 3: Review gate — each video**

Watch each generated video. Accept or re-roll. Budget: ~1 re-roll allowed (drops you to ~3 credits remaining out of starting 35.2; safe margin until 2026-06-19 grant).

- [ ] **Step 4: Transcode each accepted video to MP4 + WebM**

Save accepted Higgsfield MP4 outputs to a working directory (e.g. `/tmp/higgsfield-raw/`). For each:

```bash
cd /tmp/higgsfield-raw
for scene in scene-01 scene-02 scene-03 scene-06 scene-08; do
  ffmpeg -y -i "${scene}-raw.mp4" \
    -c:v libx264 -crf 23 -preset slow -movflags +faststart -an \
    "${scene}.mp4"
  ffmpeg -y -i "${scene}-raw.mp4" \
    -c:v libsvtav1 -crf 35 -preset 6 -an \
    "${scene}.webm"
done
ls -lh *.mp4 *.webm
```

Expected: each MP4 < 1 MB, each WebM < 700 KB. If a file exceeds budget, increase CRF (lower quality) and re-encode.

- [ ] **Step 5: Move transcoded files into repo**

```bash
cd /tmp/higgsfield-raw
cp scene-01.mp4 scene-01.webm scene-02.mp4 scene-02.webm scene-03.mp4 scene-03.webm scene-06.mp4 scene-06.webm scene-08.mp4 scene-08.webm \
  /Users/dashdub/Documents/SaaS/restrobomb.nosync/website/public/videos/scenes/
```

- [ ] **Step 6: Verify in browser**

Run `cd website && npm run dev`. Scroll through home. Confirm each of the 5 video scenes plays smoothly when in view and pauses when out. Confirm stills still work for scenes 04, 05, 07.

- [ ] **Step 7: Commit**

```bash
git add website/public/videos/scenes/
git commit -m "feat(website): add 5 Higgsfield-generated video scenes (MP4 + WebM)"
```

---

## Phase D — Cleanup, audit, verification

### Task 15: Hex-color audit pass on inner-page components

The token swap in Task 1 doesn't automatically migrate hardcoded hex colors in component files. Find and replace them.

**Files (audit + modify):**
- All `website/components/*.jsx` that are still in use after Task 16 deletions

- [ ] **Step 1: Find every hardcoded hex color in components**

Run:
```bash
cd website && grep -rEn "#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3}\b" components/ app/ --include='*.jsx' --include='*.js' --include='*.css' | grep -v node_modules | grep -v 'logo-mark\|logo-wordmark\|globals.css'
```

Review the output. For each match in a file that survives Task 16:
- If the hex matches a token (e.g. `#f59e0b` → `--color-amber-500`), replace the hex usage with the Tailwind class (`bg-amber-500`, `text-amber-500`, etc.)
- If the hex is brand-arbitrary (e.g. `#1a1a1a`), replace with the nearest surface token
- If the hex is in an SVG path or critical to a third-party component, leave it but add a comment

- [ ] **Step 2: Verify build**

Run: `cd website && npm run build`
Expected: builds clean.

- [ ] **Step 3: Manual spot-check inner pages**

Run: `cd website && npm run dev`. Visit /pricing, /features/qr-ordering, /vs/petpooja. Confirm colors look consistent with the new dark + amber palette — no lingering bright orange or off-tones from the old `#f97316`.

- [ ] **Step 4: Commit**

```bash
git add website/
git commit -m "refactor(website): migrate hardcoded hex colors to token classes"
```

---

### Task 16: Delete stale components and assets

**Files (delete):**

- [ ] **Step 1: Delete home-only components no longer imported anywhere**

```bash
cd website/components
rm -f Hero.jsx HeroV2.jsx Navbar.jsx NavbarV2.jsx Footer.jsx FooterV2.jsx \
  Pricing.jsx PricingMinimal.jsx PainSection.jsx BrainSection.jsx \
  FeatureRows.jsx FeatureGrid.jsx FeatureShowcase.jsx PhoneShowcase.jsx \
  Stats.jsx StatsBar.jsx DemoSection.jsx WhoItsFor.jsx Differentiation.jsx \
  Problem.jsx Solution.jsx HowItWorks.jsx QSRSpotlight.jsx \
  RestaurantSpotlight.jsx WaitlistSection.jsx CTAForm.jsx FaqSection.jsx \
  ClientProviders.jsx
cd -
```

If any of these files don't exist, the `rm -f` silently skips them — fine.

- [ ] **Step 2: Delete stale public assets**

```bash
cd website/public
rm -f file.svg window.svg globe.svg next.svg vercel.svg
rm -f logo-light.png logo-dark.png
cd -
```

- [ ] **Step 3: Verify SegmentContext is still wired (since we removed ClientProviders.jsx)**

If `ClientProviders.jsx` was wrapping `<SegmentProvider>`, move that wrapping directly into `app/layout.js`:

```jsx
// in layout.js, around the children render
import { SegmentProvider } from "@/context/SegmentContext";

// inside the return:
<SegmentProvider>{children}</SegmentProvider>
```

- [ ] **Step 4: Verify build**

Run: `cd website && npm run build`
Expected: build succeeds. If any "Module not found" errors appear, an inner page or kept component still imports a deleted file — fix the import (likely a leftover from Task 5).

- [ ] **Step 5: Verify routes still render**

Run: `cd website && npm run dev`
Open: /, /pricing, /faq, /roi-calculator, /features/qr-ordering, /features/kitchen-display, /vs/petpooja, /vs/dotpe, /vs/posist, /blog, /privacy, /terms
Confirm all render without errors and with the new design.

- [ ] **Step 6: Commit**

```bash
git add website/
git commit -m "chore(website): remove stale components and oversized logo assets"
```

---

### Task 17: Lighthouse audit + accessibility verification

This task confirms the spec's Definition of Done.

- [ ] **Step 1: Build production output**

```bash
cd website && npm run build
```

Expected: `out/` directory populated.

- [ ] **Step 2: Serve the static output locally**

```bash
cd website && npx serve out -p 4173
```

Run in background. Note: `out/` is a static export, so all routing works as plain files.

- [ ] **Step 3: Run Lighthouse on the home page (mobile preset)**

```bash
npx lighthouse http://localhost:4173 --preset=mobile --output=html --output-path=/tmp/lighthouse-home-mobile.html --chrome-flags="--headless"
```

Expected per spec §20:
- Performance ≥ 85
- Accessibility ≥ 95
- SEO ≥ 95

If Performance < 85, mitigation order per spec §13: drop video bitrate → drop video resolution to 540p → drop scene count. Apply minimum mitigation needed.

If Accessibility < 95, review the report's specific failures and fix (likely contrast issues on copy over video — increase scrim opacity).

- [ ] **Step 4: Run Lighthouse on the home page (desktop preset)**

```bash
npx lighthouse http://localhost:4173 --preset=desktop --output=html --output-path=/tmp/lighthouse-home-desktop.html --chrome-flags="--headless"
```

Expected: Performance ≥ 95 desktop.

- [ ] **Step 5: Manual reduced-motion verification**

On macOS: System Settings → Accessibility → Display → enable "Reduce motion."
On Chrome DevTools: Rendering panel → "Emulate CSS media feature prefers-reduced-motion: reduce."

Reload http://localhost:4173. Confirm:
- All 8 scenes show as still images (no video playback, no Ken Burns, no parallax)
- Smash-cut cards still appear but with simple opacity fades (no scale animation)
- Particles are hidden
- Page is still fully readable and navigable

- [ ] **Step 6: Check out/ build size**

```bash
du -sh website/out/
```

Expected: ≤ 25 MB total (per spec §20).

- [ ] **Step 7: Verify form submission end-to-end against staging backend**

In the browser at http://localhost:4173, scroll to finale, submit a test lead. If staging API base is reachable, confirm:
- Success state appears
- A lead with `source: "home_finale"` lands in the backend `leads` collection (operator verifies via DB/dashboard)

If staging isn't reachable from local: skip this step, manual-verify against production after deploy.

- [ ] **Step 8: Commit (any tuning fixes from steps 3-5)**

If any mitigation changes were applied:

```bash
git add website/
git commit -m "perf/a11y(website): tune assets and copy contrast to meet Lighthouse targets"
```

---

### Task 18: Final cleanup and deploy-ready commit

- [ ] **Step 1: Verify git status is clean**

Run: `cd /Users/dashdub/Documents/SaaS/restrobomb.nosync && git status website/`
Expected: no uncommitted changes to `website/`.

- [ ] **Step 2: Document the new asset directories in README**

If `website/README.md` exists, append:

```markdown
## Cinematic scrollytelling assets

- `public/images/scenes/scene-{01..08}-hero.webp` — 8 Higgsfield-generated stills (Seedream 4.5)
- `public/videos/scenes/scene-{01,02,03,06,08}.{mp4,webm}` — 5 Higgsfield-generated videos (Seedance 1.5 Pro), transcoded via ffmpeg
- `public/logo-{mark,wordmark}.svg` — current logo set (replaces removed logo-{light,dark}.png)

To regenerate any scene, see `docs/superpowers/specs/2026-05-24-website-cinematic-scrollytelling-design.md` §7 (Higgsfield pipeline).
```

- [ ] **Step 3: Commit README**

```bash
git add website/README.md
git commit -m "docs(website): document cinematic scene asset locations"
```

- [ ] **Step 4: Final summary**

Print:
- Total Higgsfield credits used (8 stills + 5 videos + any re-rolls)
- Lighthouse scores (mobile + desktop)
- `out/` build size
- Number of commits in this PR/branch

Done. The new home is ready for deploy review.

---

## Self-Review (filled in by plan author)

**Spec coverage:**

| Spec section | Plan task(s) |
|---|---|
| §1 Goal | All tasks |
| §3 Decisions locked | Tasks 1, 3-12 |
| §4 8-scene script | Tasks 11, 13, 14 |
| §5 File architecture | Tasks 1-12, 16 |
| §6 Motion system | Tasks 6-10 |
| §7 Higgsfield pipeline | Tasks 13, 14 |
| §8 Design tokens | Task 1 |
| §9 Nav | Task 3 |
| §10 Foot | Task 4 |
| §11 Inner-pages restyle | Task 5 |
| §12 Finale CTA | Task 10 |
| §13 Performance budget | Task 17 |
| §14 Accessibility | Tasks 6-10 (a11y-aware primitives), Task 17 (verification) |
| §15 SEO | Task 12 (metadata preserved) |
| §16 Analytics | Task 1 (Plausible script) |
| §17 Deploy | Implicit (no pipeline changes) |
| §18 Risks | Task 13/14 review gates address risk #1; Task 17 perf gates address risk #3 |
| §20 Definition of done | Task 17 |

No gaps.

**Placeholder scan:** verified — every code step contains real code; every command step contains exact commands with expected output.

**Type consistency:** verified — `SCENES` array shape used in `scene-config.js` matches what `PinnedScene` destructures; `Nav` `variant` prop values (`transparent` / `solid`) used consistently; `Foot` `variant` values (`minimal` / `full`) used consistently.
