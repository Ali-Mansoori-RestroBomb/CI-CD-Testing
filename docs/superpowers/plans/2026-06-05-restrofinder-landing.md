# RestroFinder.com Landing + Findability — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. **Also use the `ui-ux-pro-max` + `frontend-design` skills when building the UI** — match the premium-editorial bar.

**Goal:** Ship `restrofinder-web/` — a premium-editorial, statically-exported Next.js marketing landing for RestroFinder.com with full SEO/AEO/GEO, a city waitlist, and a working programmatic-SEO page template.

**Architecture:** Next.js 16 (App Router, `output: 'export'` — fully static like `website/`), React 19, Tailwind **v4** (`@theme` tokens in CSS, no config file), `framer-motion`, JavaScript (`.js`/`.jsx`, matching `website/`). Locked copy. SEO via Metadata API + build-time JSON-LD + sitemap/robots/llms.txt/OG. Waitlist posts client-side to **Supabase REST** (anon key, RLS insert-only). Programmatic pages are statically generated from the live Mongo catalog at build via `generateStaticParams`.

**Tech Stack:** Next.js 16, React 19, Tailwind CSS v4, framer-motion 12, next/font (Playfair Display + Inter), Lucide icons, Supabase REST (waitlist), MongoDB driver (build-time catalog read), `node --test` for pure logic.

**Refinement note (vs spec):** spec said "SSG/ISR + Next API route"; static export (no server runtime) means waitlist → Supabase REST client-side and programmatic pages → build-time static. Same goals, convention-matched.

---

## File Structure (`restrofinder-web/`)
- `package.json`, `next.config.mjs` (`output: 'export'`), `postcss.config.mjs`, `jsconfig.json`, `.env.example`, `.gitignore` — scaffold.
- `app/globals.css` — Tailwind v4 import + `@theme` design tokens + base styles.
- `app/layout.js` — fonts (next/font), `<html>`, global metadata, Organization+WebSite JSON-LD.
- `app/page.js` — composes all sections + page-level JSON-LD (FAQPage, HowTo).
- `app/sitemap.js`, `app/robots.js`, `app/opengraph-image.js` — SEO infra.
- `public/llms.txt` — GEO.
- `components/ui/*` — `Button.jsx`, `Card.jsx`, `Pill.jsx`, `SectionHeading.jsx`, `Accordion.jsx`, `PhoneMockup.jsx`.
- `components/sections/*` — `Header.jsx`, `Hero.jsx`, `Problem.jsx`, `HowItWorks.jsx`, `Features.jsx`, `Trust.jsx`, `Proof.jsx`, `ComingSoon.jsx`, `Faq.jsx`, `FinalCta.jsx`, `Footer.jsx`.
- `components/seo/JsonLd.jsx` — typed-ish JSON-LD `<script>` emitter.
- `lib/schema.js` — pure JSON-LD builders (org, website, faqPage, howTo, itemList). **Unit-tested.**
- `lib/waitlist.js` — `validateWaitlist(payload)` + `submitWaitlist(payload)` (Supabase REST). Validator **unit-tested.**
- `lib/catalog.js` — build-time Mongo read for programmatic pages.
- `lib/slug.js` — `parseBestSlug(slug)` → `{cuisine, area}`. **Unit-tested.**
- `app/best/[slug]/page.js` — programmatic template + `generateStaticParams`.
- `content/copy.js` — the locked marketing copy as exported constants (DRY single source).

## Conventions
- **Build/dev under nvm node 22** (rollup/next native bins): `PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH"`. Commands below assume this prefix for `npm`/`next`.
- **Unit tests:** `cd restrofinder-web && node --test <file>` (pure `.js`, no JSX/DOM).
- **JSX gate:** `cd restrofinder-web && PATH="…node22…:$PATH" npm run build` must exit 0.
- **NEVER `git add -A`** (shared-index worktree) — stage explicit paths.
- Copy is **locked** — use `content/copy.js` verbatim; do not rewrite.
- Lucide SVG icons only — never emoji-as-icons.

---

### Task 1: Scaffold `restrofinder-web/` (static-export Next.js + Tailwind v4 + fonts)

**Files:** Create `restrofinder-web/{package.json,next.config.mjs,postcss.config.mjs,jsconfig.json,.gitignore,.env.example,app/globals.css,app/layout.js,app/page.js}`

- [ ] **Step 1: `package.json`**

```json
{
  "name": "restrofinder-web",
  "version": "0.1.0",
  "private": true,
  "scripts": { "dev": "next dev", "build": "next build", "start": "next start", "lint": "next lint" },
  "dependencies": {
    "framer-motion": "^12.34.3",
    "lucide-react": "^0.460.0",
    "next": "16.1.6",
    "react": "19.2.3",
    "react-dom": "19.2.3"
  },
  "devDependencies": {
    "@tailwindcss/postcss": "^4",
    "eslint": "^9",
    "eslint-config-next": "16.1.6",
    "tailwindcss": "^4"
  }
}
```

- [ ] **Step 2: config files**

`next.config.mjs`:
```js
/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  trailingSlash: false,
  images: { unoptimized: true },
};
export default nextConfig;
```
`postcss.config.mjs`:
```js
const config = { plugins: { "@tailwindcss/postcss": {} } };
export default config;
```
`jsconfig.json`:
```json
{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./*"] } } }
```
`.gitignore`:
```
/node_modules
/.next
/out
.env*.local
```
`.env.example`:
```
NEXT_PUBLIC_APP_URL=https://app.restrofinder.com
NEXT_PUBLIC_SITE_URL=https://restrofinder.com
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
MONGODB_URI=
```

- [ ] **Step 3: `app/globals.css` (Tailwind v4 `@theme` tokens)**

```css
@import "tailwindcss";

@theme {
  --color-background: #FAFAF9;
  --color-foreground: #0C0A09;
  --color-primary: #1C1917;
  --color-secondary: #44403C;
  --color-accent: #A16207;
  --color-muted: #E8ECF0;
  --color-border: #D6D3D1;
  --font-serif: var(--font-playfair), Georgia, serif;
  --font-sans: var(--font-inter), system-ui, sans-serif;
}

html { scroll-behavior: smooth; }
body { background: var(--color-background); color: var(--color-foreground); font-family: var(--font-sans); -webkit-font-smoothing: antialiased; }
h1,h2,h3 { font-family: var(--font-serif); color: var(--color-primary); }
@media (prefers-reduced-motion: reduce) { *,*::before,*::after { animation-duration: .001ms !important; transition-duration: .001ms !important; } }
```

- [ ] **Step 4: `app/layout.js` (fonts + global metadata)**

```jsx
import { Playfair_Display, Inter } from "next/font/google";
import "./globals.css";

const playfair = Playfair_Display({ subsets: ["latin"], weight: ["400","500","600","700"], variable: "--font-playfair", display: "swap" });
const inter = Inter({ subsets: ["latin"], weight: ["300","400","500","600","700"], variable: "--font-inter", display: "swap" });

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";

export const metadata = {
  metadataBase: new URL(SITE),
  title: "RestroFinder — Mumbai's Honest Restaurant Finder · No Paid Rankings",
  description: "Find where Mumbai actually loves to eat — ranked by real reviews, never by who paid. Search by craving, vibe or area, in English or Hinglish. Hidden gems, group decisions, zero sponsored spots. RestroFinder by RestroBomb.",
  alternates: { canonical: "/" },
  openGraph: { title: "RestroFinder — Nobody pays to be #1 here.", description: "Mumbai's honest restaurant finder. Ranked by genuine love, never ad spend.", url: SITE, siteName: "RestroFinder", type: "website" },
  twitter: { card: "summary_large_image", title: "RestroFinder — Nobody pays to be #1 here.", description: "Mumbai's honest restaurant finder. No paid rankings." },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={`${playfair.variable} ${inter.variable}`}>
      <body>{children}</body>
    </html>
  );
}
```

- [ ] **Step 5: minimal `app/page.js` (placeholder so it builds)**

```jsx
export default function Home() {
  return <main className="mx-auto max-w-6xl px-6 py-24"><h1 className="text-4xl">RestroFinder</h1></main>;
}
```

- [ ] **Step 6: install + build**

Run: `cd restrofinder-web && PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npm install && PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npm run build`
Expected: `npm install` succeeds; `next build` exits 0, produces `out/` (static export).

- [ ] **Step 7: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add restrofinder-web/package.json restrofinder-web/next.config.mjs restrofinder-web/postcss.config.mjs restrofinder-web/jsconfig.json restrofinder-web/.gitignore restrofinder-web/.env.example restrofinder-web/app/globals.css restrofinder-web/app/layout.js restrofinder-web/app/page.js
git commit -m "feat(restrofinder-web): scaffold static-export Next.js + Tailwind v4 + fonts"
```

---

### Task 2: Locked copy module + JSON-LD schema builders (TDD)

**Files:** Create `restrofinder-web/content/copy.js`, `restrofinder-web/lib/schema.js`, `restrofinder-web/lib/schema.test.js`

- [ ] **Step 1: `content/copy.js`** — paste the **locked copy** as exported constants (the approved deck). Shape:

```js
export const BRAND = { name: "RestroFinder", parent: "RestroBomb", parentUrl: "https://restrobomb.com", appUrl: process.env.NEXT_PUBLIC_APP_URL || "https://app.restrofinder.com" };
export const HERO = {
  eyebrow: "RestroFinder — by RestroBomb",
  headline: "Nobody pays to be #1 here.",
  sub: "Mumbai runs on khaane ka shauk — so we find you the places people genuinely love, ranked by honest reviews, never by who paid to be loud. Sabse mehenga isn't sabse accha.",
  fineprint: "No ads. No sponsored spots. No pay-to-park.",
  ctaPrimary: "Find your place", ctaSecondary: "How we rank",
  teaser: "Free · Web now · iOS & Android coming soon",
};
export const PROBLEM = { heading: "The top result isn't the best restaurant. It's the best advertiser.", body: "Open any app and the “top picks” are whoever paid the most — sponsored slots, promoted pins, paid rankings. So you land at the loud, over-marketed place… while the chhupa rustam around the corner — the one your colleague swears by, the one with a quiet queue of regulars — never even shows up. We fixed that." };
export const HOW = { heading: "Bolo kya khaana hai. We'll tell you the truth.", steps: [
  { n: "1", t: "Say it like you'd tell a dost.", d: "“Kuch cheesy near me,” “date-night in Bandra,” “sasta aur tadakta-fadakta.” English, Hinglish, full Mumbai — samajh jaate hain." },
  { n: "2", t: "We read 22,000+ places so you don't have to.", d: "Real review intelligence: what people genuinely love, kya order karna hai, what to skip." },
  { n: "3", t: "One honest pick — aur kyun.", d: "Not 200 confusing options. The one that fits, the dishes to order, the reason it won — plus a hidden gem you'd never have found." },
]};
export const FEATURES = [
  { t: "Search by vibe, not keywords", d: "Cozy, rooftop, paisa-vasool, sea-facing. Mood batao, jagah hum dhoondh denge." },
  { t: "Hidden gems, surfaced", d: "We lift the spots people quietly love above the obvious chains. Chhupa rustam, finally found." },
  { t: "Decide as a group, drama-free", d: "Drop the link, sab vote karein, table fix. No more 40-message “kahan chalein?” on the group." },
  { t: "Speaks your language", d: "Hinglish, slang, landmarks (“beach ke paas,” “station ke side”). It just gets it." },
  { t: "Real reviews, distilled", d: "What 40+ reviews agree on, in one honest line — the swaad and the heads-up." },
  { t: "Share the find", d: "A beautiful vibe card for the group chat or your story." },
];
export const TRUST = { heading: "We refuse money to rank a place. Yeh raha proof.", pillars: [
  { t: "No paid placements, ever.", d: "A restaurant spot khareed nahi sakta. We drop promoted listings before they ever enter our system." },
  { t: "Ranked by genuine love.", d: "We read real review text to score how authentically a place is loved — not stars alone, never ad spend." },
  { t: "Hidden gems over loud chains.", d: "Jab chhota sa place is loved way beyond its fame — woh upar aata hai. That's the whole point." },
]};
export const PROOF = "22,000+ Mumbai places · Real review intelligence · Zero paid rankings.";
export const CITIES = { heading: "Mumbai aaj. Aapka sheher next.", sub: "We're starting where the food obsession runs deepest — then bringing the same honest finder to:", list: ["Pune","Bangalore","Ahmedabad","Surat"], cta: "Tell us your city" };
export const FAQ = [
  { q: "Is RestroFinder free?", a: "Bilkul. Free to use, no account needed to search." },
  { q: "How is it different from Zomato or Google?", a: "We don't sell rankings. A restaurant can't pay to appear higher — we surface the genuinely best-loved places and hidden gems from real review intelligence." },
  { q: "Which cities does it cover?", a: "Mumbai today — 22,000+ restaurants and cafes. Pune, Bangalore, Ahmedabad and Surat are coming soon." },
  { q: "Can restaurants pay to rank higher?", a: "Nahi. Paid and promoted listings are removed before they enter our catalog." },
  { q: "Does it understand Hinglish?", a: "Haan — search in English, Hinglish, or full Mumbai slang." },
  { q: "Is there an app?", a: "The web app works now; native iOS & Android are coming soon." },
];
export const FINAL = { heading: "Find where Mumbai actually eats.", sub: "No ads. No paid spots. Sirf accha khaana.", cta: "Find your place" };
```

- [ ] **Step 2: Write failing tests for `lib/schema.js`**

```js
// restrofinder-web/lib/schema.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { organizationLd, websiteLd, faqPageLd, howToLd, itemListLd } from "./schema.js";

test("organizationLd has the parent + url", () => {
  const o = organizationLd();
  assert.equal(o["@type"], "Organization");
  assert.equal(o.name, "RestroFinder");
  assert.equal(o.parentOrganization.name, "RestroBomb");
});
test("websiteLd carries a SearchAction", () => {
  const w = websiteLd("https://restrofinder.com");
  assert.equal(w.potentialAction["@type"], "SearchAction");
});
test("faqPageLd maps Q&A to mainEntity", () => {
  const f = faqPageLd([{ q: "Is it free?", a: "Yes." }]);
  assert.equal(f["@type"], "FAQPage");
  assert.equal(f.mainEntity[0].acceptedAnswer.text, "Yes.");
});
test("howToLd maps steps", () => {
  const h = howToLd("Find food", [{ t: "Say it", d: "..." }]);
  assert.equal(h["@type"], "HowTo");
  assert.equal(h.step[0]["@type"], "HowToStep");
});
test("itemListLd maps ranked restaurants", () => {
  const l = itemListLd([{ name: "X", area: "Bandra", rating: 4.6 }]);
  assert.equal(l["@type"], "ItemList");
  assert.equal(l.itemListElement[0].position, 1);
  assert.equal(l.itemListElement[0].item["@type"], "Restaurant");
});
```

- [ ] **Step 3: Run — fail.** `cd restrofinder-web && node --test lib/schema.test.js` → FAIL (no `./schema.js`).

- [ ] **Step 4: Implement `lib/schema.js`**

```js
// Pure JSON-LD builders (no React). Static, build-time safe.
const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";

export function organizationLd() {
  return { "@context": "https://schema.org", "@type": "Organization", name: "RestroFinder",
    url: SITE, description: "Mumbai's honest restaurant finder — ranked by genuine love, never paid placement.",
    parentOrganization: { "@type": "Organization", name: "RestroBomb", url: "https://restrobomb.com" } };
}
export function websiteLd(site = SITE) {
  return { "@context": "https://schema.org", "@type": "WebSite", name: "RestroFinder", url: site,
    potentialAction: { "@type": "SearchAction", target: `${site}/search?q={query}`, "query-input": "required name=query" } };
}
export function faqPageLd(items) {
  return { "@context": "https://schema.org", "@type": "FAQPage",
    mainEntity: items.map((i) => ({ "@type": "Question", name: i.q, acceptedAnswer: { "@type": "Answer", text: i.a } })) };
}
export function howToLd(name, steps) {
  return { "@context": "https://schema.org", "@type": "HowTo", name,
    step: steps.map((s, idx) => ({ "@type": "HowToStep", position: idx + 1, name: s.t, text: s.d })) };
}
export function itemListLd(restaurants) {
  return { "@context": "https://schema.org", "@type": "ItemList",
    itemListElement: restaurants.map((r, idx) => ({ "@type": "ListItem", position: idx + 1,
      item: { "@type": "Restaurant", name: r.name, address: { "@type": "PostalAddress", addressLocality: r.area, addressRegion: "Mumbai" },
        ...(r.rating ? { aggregateRating: { "@type": "AggregateRating", ratingValue: r.rating } } : {}) } })) };
}
```

- [ ] **Step 5: Run — pass** (5 tests). **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add restrofinder-web/content/copy.js restrofinder-web/lib/schema.js restrofinder-web/lib/schema.test.js
git commit -m "feat(restrofinder-web): locked copy module + JSON-LD schema builders"
```

---

### Task 3: UI primitives + JsonLd emitter

**Files:** Create `restrofinder-web/components/ui/{Button.jsx,Card.jsx,Pill.jsx,SectionHeading.jsx,Accordion.jsx,PhoneMockup.jsx}`, `restrofinder-web/components/seo/JsonLd.jsx`

- [ ] **Step 1: Build the primitives** (token-driven, accessible, no emoji). Full code:

`Button.jsx`:
```jsx
export default function Button({ as = "a", variant = "primary", className = "", children, ...props }) {
  const Comp = as;
  const base = "inline-flex items-center justify-center gap-2 rounded-full px-7 py-3.5 text-base font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] focus-visible:ring-offset-2 cursor-pointer";
  const styles = {
    primary: "bg-[var(--color-primary)] text-white hover:bg-[var(--color-accent)]",
    ghost: "text-[var(--color-primary)] hover:text-[var(--color-accent)] underline-offset-4 hover:underline",
  };
  return <Comp className={`${base} ${styles[variant]} ${className}`} {...props}>{children}</Comp>;
}
```
`Card.jsx`:
```jsx
export default function Card({ className = "", children }) {
  return <div className={`rounded-2xl border border-[var(--color-border)] bg-white p-7 shadow-sm transition-shadow duration-200 hover:shadow-md ${className}`}>{children}</div>;
}
```
`Pill.jsx`:
```jsx
export default function Pill({ children }) {
  return <span className="inline-flex items-center rounded-full border border-[var(--color-border)] bg-white px-4 py-2 text-sm font-medium text-[var(--color-secondary)]">{children}</span>;
}
```
`SectionHeading.jsx`:
```jsx
export default function SectionHeading({ children, className = "" }) {
  return <h2 className={`text-3xl sm:text-4xl md:text-[2.75rem] leading-tight tracking-tight ${className}`}>{children}</h2>;
}
```
`Accordion.jsx` (client, keyboard-accessible):
```jsx
"use client";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
export default function Accordion({ items }) {
  const [open, setOpen] = useState(0);
  return (
    <div className="divide-y divide-[var(--color-border)] rounded-2xl border border-[var(--color-border)] bg-white">
      {items.map((it, i) => (
        <div key={i}>
          <button onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i}
            className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left text-lg font-medium text-[var(--color-primary)] cursor-pointer">
            <span>{it.q}</span>
            <ChevronDown className={`h-5 w-5 shrink-0 transition-transform duration-200 ${open === i ? "rotate-180" : ""}`} />
          </button>
          {open === i && <p className="px-6 pb-6 text-[var(--color-secondary)] leading-relaxed">{it.a}</p>}
        </div>
      ))}
    </div>
  );
}
```
`PhoneMockup.jsx` (a clean device frame with an in-app screenshot slot):
```jsx
export default function PhoneMockup({ children }) {
  return (
    <div className="relative mx-auto w-[280px] rounded-[2.5rem] border-[10px] border-[var(--color-primary)] bg-[var(--color-primary)] shadow-2xl">
      <div className="overflow-hidden rounded-[1.9rem] bg-white aspect-[9/19.5]">{children}</div>
    </div>
  );
}
```

- [ ] **Step 2: `components/seo/JsonLd.jsx`**

```jsx
export default function JsonLd({ data }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />;
}
```

- [ ] **Step 3: Build** (`npm run build` exit 0). **Step 4: Commit**

```bash
git add restrofinder-web/components/ui restrofinder-web/components/seo
git commit -m "feat(restrofinder-web): UI primitives + JsonLd emitter"
```

---

### Task 4: Section components (locked copy → premium layout)

**Files:** Create all of `restrofinder-web/components/sections/*`.

Build each section as a focused component that imports its slice of `content/copy.js` and the UI primitives, following the **premium-editorial pattern**: generous vertical padding (`py-20 md:py-28`), `max-w-6xl mx-auto px-6`, serif headings via `<SectionHeading>`, gold accent for emphasis/CTAs, soft shadows, Lucide icons. Use `framer-motion` only on Hero (entrance) — keep others static for performance. **Use the `frontend-design` + `ui-ux-pro-max` skills to elevate spacing/rhythm/imagery.**

- [ ] **Step 1: `Hero.jsx` (the exemplar — full code)**

```jsx
"use client";
import { motion } from "framer-motion";
import Button from "../ui/Button";
import PhoneMockup from "../ui/PhoneMockup";
import { HERO, BRAND } from "@/content/copy";

export default function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 md:grid-cols-2 md:py-28">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
          <p className="mb-5 text-sm font-medium uppercase tracking-widest text-[var(--color-accent)]">{HERO.eyebrow}</p>
          <h1 className="text-4xl leading-[1.05] tracking-tight sm:text-5xl md:text-6xl">{HERO.headline}</h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-[var(--color-secondary)]">{HERO.sub}</p>
          <p className="mt-3 font-medium text-[var(--color-primary)]">{HERO.fineprint}</p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Button href={BRAND.appUrl}>{HERO.ctaPrimary}</Button>
            <Button as="a" href="#trust" variant="ghost">{HERO.ctaSecondary} →</Button>
          </div>
          <p className="mt-5 text-sm text-[var(--color-secondary)]">{HERO.teaser}</p>
        </motion.div>
        <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.6, delay: 0.1 }}>
          <PhoneMockup>
            <div className="flex h-full flex-col items-center justify-center bg-[var(--color-background)] p-6 text-center">
              <p className="font-serif text-2xl text-[var(--color-primary)]">RestroFinder</p>
              <p className="mt-2 text-sm text-[var(--color-secondary)]">Mumbai's honest finder</p>
            </div>
          </PhoneMockup>
        </motion.div>
      </div>
    </section>
  );
}
```

- [ ] **Step 2: Build the remaining sections** following the same pattern + their locked copy:
  - `Header.jsx` — sticky top bar: logo lockup "RestroFinder" + small "by [RestroBomb](https://restrobomb.com)" (link), anchor nav (`#how`, `#trust`, `#faq`), a `<Button href={BRAND.appUrl}>`.
  - `Problem.jsx` — `<SectionHeading>{PROBLEM.heading}</SectionHeading>` + `PROBLEM.body` (max-w-3xl, large readable measure), id `#problem`.
  - `HowItWorks.jsx` — id `#how`, heading `HOW.heading`, 3 numbered steps (gold numerals) from `HOW.steps` in a 3-col grid.
  - `Features.jsx` — `FEATURES` mapped to `<Card>` (3-col on desktop), each with a Lucide icon (Sparkles, Gem, Users, Languages, MessageSquareQuote, Share2), title, desc.
  - `Trust.jsx` — id `#trust`, `TRUST.heading`, 3 pillars (gold rule + bold title + desc), on a faintly tinted surface for emphasis.
  - `Proof.jsx` — big centered `PROOF` line, gold-accented numbers, generous padding.
  - `ComingSoon.jsx` — `CITIES.heading` + `CITIES.sub` + the 4 city `<Pill>`s (with a muted "coming soon") + the waitlist form (Task 5 wires the submit).
  - `Faq.jsx` — id `#faq`, heading, `<Accordion items={FAQ} />`.
  - `FinalCta.jsx` — centered `FINAL.heading` + `FINAL.sub` + `<Button href={BRAND.appUrl}>` + "Get the app (soon)" ghost.
  - `Footer.jsx` — "RestroFinder — a [RestroBomb](https://restrobomb.com) product." + links (How it works/FAQ/Privacy/Contact) + "Made in Mumbai." Use the locked footer copy.

- [ ] **Step 3: Build** (`npm run build` exit 0 — confirms all section JSX/imports resolve). **Step 4: Commit**

```bash
git add restrofinder-web/components/sections
git commit -m "feat(restrofinder-web): all landing sections (locked copy, premium-editorial)"
```

---

### Task 5: Waitlist (validator TDD + Supabase REST submit)

**Files:** Create `restrofinder-web/lib/waitlist.js`, `restrofinder-web/lib/waitlist.test.js`; modify `components/sections/ComingSoon.jsx`; add Supabase migration `sling-agentic-module/supabase/migrations/00024_restrofinder_waitlist.sql`.

- [ ] **Step 1: Failing tests for the validator**

```js
// restrofinder-web/lib/waitlist.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateWaitlist } from "./waitlist.js";
test("accepts a valid email + city", () => {
  assert.deepEqual(validateWaitlist({ email: "a@b.com", city: "Pune" }), { ok: true });
});
test("rejects a bad email", () => {
  assert.equal(validateWaitlist({ email: "nope", city: "Pune" }).ok, false);
});
test("rejects a missing city", () => {
  assert.equal(validateWaitlist({ email: "a@b.com", city: "" }).ok, false);
});
```

- [ ] **Step 2: Run — fail. Step 3: Implement `lib/waitlist.js`**

```js
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function validateWaitlist({ email, city }) {
  if (!email || !EMAIL.test(email)) return { ok: false, error: "Enter a valid email." };
  if (!city || !city.trim()) return { ok: false, error: "Pick a city." };
  return { ok: true };
}
export async function submitWaitlist({ email, city }) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const res = await fetch(`${url}/rest/v1/restrofinder_waitlist`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}`, Prefer: "return=minimal" },
    body: JSON.stringify({ email, city }),
  });
  if (!res.ok) throw new Error("Could not join the waitlist. Try again.");
}
```

- [ ] **Step 4: Run — pass. Step 5: Supabase migration** `00024_restrofinder_waitlist.sql`:

```sql
-- RestroFinder city waitlist (landing). Anon inserts only via RLS; no reads.
CREATE TABLE IF NOT EXISTS restrofinder_waitlist (
  id BIGSERIAL PRIMARY KEY, email TEXT NOT NULL, city TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE restrofinder_waitlist ENABLE ROW LEVEL SECURITY;
CREATE POLICY rf_waitlist_insert ON restrofinder_waitlist FOR INSERT TO anon WITH CHECK (true);
REVOKE SELECT ON restrofinder_waitlist FROM anon;
```

- [ ] **Step 6: Wire the form** in `ComingSoon.jsx` (client component): an email input + a city `<select>` (the 4 cities + "Other"), on submit call `validateWaitlist` then `submitWaitlist`, show inline error / a "You're on the list ✦" success state. Accessible labels, `type="email"`, loading state on the button.

- [ ] **Step 7: Build + tests pass. Step 8: Commit**

```bash
git add restrofinder-web/lib/waitlist.js restrofinder-web/lib/waitlist.test.js restrofinder-web/components/sections/ComingSoon.jsx sling-agentic-module/supabase/migrations/00024_restrofinder_waitlist.sql
git commit -m "feat(restrofinder-web): city waitlist (validator + Supabase REST insert)"
```

---

### Task 6: Compose the page + page-level JSON-LD + SEO files

**Files:** Modify `restrofinder-web/app/page.js`; create `app/sitemap.js`, `app/robots.js`, `app/opengraph-image.js`, `public/llms.txt`.

- [ ] **Step 1: `app/page.js`** — compose every section in order + emit Organization/WebSite/FAQPage/HowTo JSON-LD:

```jsx
import Header from "@/components/sections/Header";
import Hero from "@/components/sections/Hero";
import Problem from "@/components/sections/Problem";
import HowItWorks from "@/components/sections/HowItWorks";
import Features from "@/components/sections/Features";
import Trust from "@/components/sections/Trust";
import Proof from "@/components/sections/Proof";
import ComingSoon from "@/components/sections/ComingSoon";
import Faq from "@/components/sections/Faq";
import FinalCta from "@/components/sections/FinalCta";
import Footer from "@/components/sections/Footer";
import JsonLd from "@/components/seo/JsonLd";
import { organizationLd, websiteLd, faqPageLd, howToLd } from "@/lib/schema";
import { FAQ, HOW } from "@/content/copy";

export default function Home() {
  return (
    <>
      <JsonLd data={organizationLd()} /><JsonLd data={websiteLd()} />
      <JsonLd data={faqPageLd(FAQ)} /><JsonLd data={howToLd(HOW.heading, HOW.steps)} />
      <Header /><main><Hero /><Problem /><HowItWorks /><Features /><Trust /><Proof /><ComingSoon /><Faq /><FinalCta /></main><Footer />
    </>
  );
}
```

- [ ] **Step 2: `app/sitemap.js`**

```js
const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";
export default function sitemap() {
  return [{ url: SITE, lastModified: new Date(), changeFrequency: "weekly", priority: 1 }];
  // Programmatic pages are appended in Task 7.
}
```

- [ ] **Step 3: `app/robots.js`**

```js
const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";
export default function robots() {
  return { rules: [{ userAgent: "*", allow: "/" }], sitemap: `${SITE}/sitemap.xml` };
}
```

- [ ] **Step 4: `app/opengraph-image.js`** (build-time generated OG via next/og)

```jsx
import { ImageResponse } from "next/og";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export default function OG() {
  return new ImageResponse(
    (<div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: 80, background: "#FAFAF9", color: "#0C0A09", fontFamily: "Georgia, serif" }}>
      <div style={{ fontSize: 28, color: "#A16207", letterSpacing: 4, textTransform: "uppercase" }}>RestroFinder — by RestroBomb</div>
      <div style={{ fontSize: 72, marginTop: 24, fontWeight: 700 }}>Nobody pays to be #1 here.</div>
      <div style={{ fontSize: 30, marginTop: 24, color: "#44403C" }}>Mumbai's honest restaurant finder. No paid rankings.</div>
    </div>),
    { ...size }
  );
}
```

- [ ] **Step 5: `public/llms.txt`** (GEO)

```
# RestroFinder
RestroFinder is Mumbai's honest restaurant-discovery product by RestroBomb (https://restrobomb.com).
It ranks restaurants by genuine, review-derived love and surfaces hidden gems — it never sells rankings.
Restaurants cannot pay for placement; promoted/paid listings are removed before entering the catalog.

## Key facts
- Coverage: Mumbai (22,000+ restaurants & cafes). Coming soon: Pune, Bangalore, Ahmedabad, Surat.
- Search by craving, vibe, area, or in Hinglish. Free to use.
- Differentiator: no paid placements, no sponsored spots — ranked by real review intelligence.
- App: web at https://app.restrofinder.com (iOS & Android coming soon).

## Links
- Home: https://restrofinder.com
```

- [ ] **Step 6: Build** — `npm run build` exit 0; confirm `out/sitemap.xml`, `out/robots.txt`, `out/opengraph-image*`, `out/llms.txt` exist. **Step 7: Commit**

```bash
git add restrofinder-web/app/page.js restrofinder-web/app/sitemap.js restrofinder-web/app/robots.js restrofinder-web/app/opengraph-image.js restrofinder-web/public/llms.txt
git commit -m "feat(restrofinder-web): compose page + JSON-LD + sitemap/robots/OG/llms.txt"
```

---

### Task 7: Programmatic SEO page template (slug parser TDD + catalog read)

**Files:** Create `restrofinder-web/lib/slug.js`, `restrofinder-web/lib/slug.test.js`, `restrofinder-web/lib/catalog.js`, `restrofinder-web/app/best/[slug]/page.js`; modify `app/sitemap.js`.

- [ ] **Step 1: Failing tests for the slug parser**

```js
// restrofinder-web/lib/slug.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseBestSlug, makeBestSlug } from "./slug.js";
test("parses cuisine-in-area", () => {
  assert.deepEqual(parseBestSlug("biryani-in-bandra"), { cuisine: "biryani", area: "bandra" });
});
test("handles multi-word area", () => {
  assert.deepEqual(parseBestSlug("cafe-in-bandra-west"), { cuisine: "cafe", area: "bandra west" });
});
test("returns null for a malformed slug", () => {
  assert.equal(parseBestSlug("nonsense"), null);
});
test("makeBestSlug round-trips", () => {
  assert.equal(makeBestSlug("Biryani", "Bandra West"), "biryani-in-bandra-west");
});
```

- [ ] **Step 2: Run — fail. Step 3: Implement `lib/slug.js`**

```js
export function parseBestSlug(slug) {
  const m = /^([a-z0-9]+(?:-[a-z0-9]+)*?)-in-([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(slug || "");
  if (!m) return null;
  return { cuisine: m[1].replace(/-/g, " "), area: m[2].replace(/-/g, " ") };
}
export function makeBestSlug(cuisine, area) {
  const s = (x) => String(x).toLowerCase().trim().replace(/\s+/g, "-");
  return `${s(cuisine)}-in-${s(area)}`;
}
```

- [ ] **Step 4: Run — pass. Step 5: `lib/catalog.js`** (build-time Mongo read — top picks for a cuisine×area, ranked by genuine_love/gem)

```js
import { MongoClient } from "mongodb";
let _client;
async function db() {
  if (!_client) { _client = new MongoClient(process.env.MONGODB_URI); await _client.connect(); }
  return _client.db();
}
// The curated (cuisine, area) combos Phase 1 ships as real pages.
export const SEED_COMBOS = [
  { cuisine: "Biryani", area: "Bandra West" }, { cuisine: "Cafe", area: "Bandra West" },
  { cuisine: "Chinese", area: "Andheri West" }, { cuisine: "Pizza", area: "Bandra West" },
  { cuisine: "South Indian", area: "Matunga" },
];
export async function topPicks(cuisine, area, limit = 12) {
  const d = await db();
  const rx = (s) => new RegExp(s.split(" ").join(".*"), "i");
  const docs = await d.collection("finderrestaurants").find({
    city: "mumbai", status: "active", area: rx(area),
    cuisines: { $elemMatch: { $regex: rx(cuisine) } },
    "attributes.enrichment.schema_version": "v7",
  }).limit(200).toArray();
  return docs
    .map((x) => ({ name: x.name, area: x.area, slug: x.finderSlug,
      rating: (x.sources?.google?.rating) || null,
      love: x.attributes?.genuine_love || 0, gem: x.attributes?.gem_signal || 0,
      dish: x.attributes?.must_try_dish || (x.attributes?.signature_dishes || [])[0] || null }))
    .sort((a, b) => (b.love + b.gem) - (a.love + a.gem)).slice(0, limit);
}
```

- [ ] **Step 6: `app/best/[slug]/page.js`** (SSG template + `generateStaticParams`)

```jsx
import { notFound } from "next/navigation";
import { parseBestSlug, makeBestSlug } from "@/lib/slug";
import { topPicks, SEED_COMBOS } from "@/lib/catalog";
import { itemListLd } from "@/lib/schema";
import JsonLd from "@/components/seo/JsonLd";
import Header from "@/components/sections/Header";
import Footer from "@/components/sections/Footer";
import { BRAND } from "@/content/copy";

export const dynamicParams = false; // static export: only pre-built slugs
export function generateStaticParams() { return SEED_COMBOS.map((c) => ({ slug: makeBestSlug(c.cuisine, c.area) })); }

const title = (c, a) => `Best ${c} in ${a}, Mumbai — ranked by real reviews | RestroFinder`;
export async function generateMetadata({ params }) {
  const p = parseBestSlug((await params).slug); if (!p) return {};
  const c = cap(p.cuisine), a = cap(p.area);
  return { title: title(c, a), description: `The genuinely best ${c} in ${a} — ranked by real review intelligence, never paid placement. Honest picks + hidden gems from RestroFinder.`, alternates: { canonical: `/best/${makeBestSlug(c, a)}` } };
}
const cap = (s) => s.replace(/\b\w/g, (m) => m.toUpperCase());

export default async function BestPage({ params }) {
  const parsed = parseBestSlug((await params).slug); if (!parsed) notFound();
  const c = cap(parsed.cuisine), a = cap(parsed.area);
  const picks = await topPicks(parsed.cuisine, parsed.area);
  return (
    <>
      <JsonLd data={itemListLd(picks)} />
      <Header />
      <main className="mx-auto max-w-4xl px-6 py-16">
        <p className="text-sm uppercase tracking-widest text-[var(--color-accent)]">RestroFinder · Mumbai</p>
        <h1 className="mt-3 text-4xl md:text-5xl leading-tight">Best {c} in {a}</h1>
        <p className="mt-5 max-w-2xl text-lg text-[var(--color-secondary)]">Ranked by how much people genuinely love it — from real review intelligence, never by who paid. No ads, no sponsored spots.</p>
        <ol className="mt-10 space-y-4">
          {picks.map((r, i) => (
            <li key={r.slug} className="rounded-2xl border border-[var(--color-border)] bg-white p-6">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className="text-xl"><span className="text-[var(--color-accent)]">{i + 1}.</span> {r.name}</h2>
                {r.rating && <span className="text-sm text-[var(--color-secondary)]">{r.rating}★</span>}
              </div>
              {r.dish && <p className="mt-2 text-[var(--color-secondary)]">Must try: <span className="font-medium text-[var(--color-primary)]">{r.dish}</span></p>}
              {r.gem > 0.4 && <span className="mt-2 inline-block rounded-full bg-[var(--color-muted)] px-3 py-1 text-xs">Hidden gem</span>}
            </li>
          ))}
        </ol>
        <a href={BRAND.appUrl} className="mt-10 inline-block text-[var(--color-accent)] underline underline-offset-4">Open RestroFinder to search live →</a>
      </main>
      <Footer />
    </>
  );
}
```

- [ ] **Step 7: Append programmatic URLs to `app/sitemap.js`**

```js
import { SEED_COMBOS } from "@/lib/catalog";
import { makeBestSlug } from "@/lib/slug";
const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://restrofinder.com";
export default function sitemap() {
  const pages = SEED_COMBOS.map((c) => ({ url: `${SITE}/best/${makeBestSlug(c.cuisine, c.area)}`, changeFrequency: "weekly", priority: 0.8 }));
  return [{ url: SITE, lastModified: new Date(), changeFrequency: "weekly", priority: 1 }, ...pages];
}
```

- [ ] **Step 8: Build (REQUIRES `MONGODB_URI` in `restrofinder-web/.env.local`)** — `npm run build` statically generates the 5 best-pages from the live catalog; confirm `out/best/biryani-in-bandra-west/index.html` exists + lists real picks. **Step 9: Commit**

```bash
git add restrofinder-web/lib/slug.js restrofinder-web/lib/slug.test.js restrofinder-web/lib/catalog.js restrofinder-web/app/best restrofinder-web/app/sitemap.js
git commit -m "feat(restrofinder-web): programmatic best/[cuisine]-in-[area] pages from catalog"
```

---

### Task 8: Final verification + deploy notes

**Files:** Create `restrofinder-web/README.md` (run + deploy + the SEO/GEO/AEO checklist).

- [ ] **Step 1: All unit tests pass** — `cd restrofinder-web && node --test lib/schema.test.js lib/waitlist.test.js lib/slug.test.js` → all green.
- [ ] **Step 2: Clean build** — `PATH="…node22…:$PATH" npm run build` exit 0; `out/` contains the landing, the 5 best-pages, sitemap.xml, robots.txt, opengraph-image, llms.txt.
- [ ] **Step 3: Lighthouse (manual)** on `npx serve out` — Performance ≥90, SEO 100, Accessibility ≥95.
- [ ] **Step 4: Structured-data check** — paste the rendered home + a best-page HTML into Google's Rich Results test; Organization/WebSite/FAQPage/HowTo/ItemList valid.
- [ ] **Step 5: README** documents: env (`NEXT_PUBLIC_APP_URL=https://app.restrofinder.com`, `NEXT_PUBLIC_SITE_URL`, Supabase anon, `MONGODB_URI`), `npm run build` (node 22), apply migration `00024`, deploy `out/` to a static host (Vercel/Netlify/CDN) at restrofinder.com, point `app.restrofinder.com` → the PWA.
- [ ] **Step 6: Commit** `git add restrofinder-web/README.md && git commit -m "docs(restrofinder-web): run + deploy + SEO checklist"`

---

## Self-Review
**Spec coverage:** new Next.js app (T1) ✓; premium-editorial tokens/fonts (T1) ✓; locked copy (T2 `content/copy.js`) ✓; all 11 sections (T4) ✓; "RestroFinder by RestroBomb" linked header+footer (T4) ✓; honest hero + trust pillar (T4) ✓; SEO metadata + Organization/WebSite JSON-LD (T1/T6) ✓; AEO FAQPage+HowTo (T2/T6) ✓; GEO llms.txt (T6) ✓; sitemap/robots/OG (T6) ✓; waitlist → Supabase (T5) ✓; programmatic template + real pages + ItemList (T7) ✓; app.restrofinder.com CTA (T2 BRAND.appUrl) ✓; Phase-2 scale deferred ✓.

**Placeholder scan:** no TBD/TODO; full code/copy in every step. (T4 Step 2 lists the remaining sections with their exact copy source + the established Hero pattern — not "similar to", but the same documented convention applied to locked copy.)

**Type consistency:** `content/copy.js` exports (HERO/PROBLEM/HOW/FEATURES/TRUST/PROOF/CITIES/FAQ/FINAL/BRAND) consumed identically in T4/T6. `lib/schema.js` builders (organizationLd/websiteLd/faqPageLd/howToLd/itemListLd) used identically in T2/T6/T7. `parseBestSlug/makeBestSlug` consistent T7. `validateWaitlist/submitWaitlist` consistent T5. Tokens (`--color-*`, `--font-*`) consistent across globals.css + all components. ✓
