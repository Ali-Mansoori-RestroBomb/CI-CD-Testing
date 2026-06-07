# RestroFinder.com — Landing + Findability Engine — Design

**Date:** 2026-06-05
**Status:** Design (pending user review)
**Branch:** `feat/restaurant-finder-v0`

## Context & goal

RestroFinder.com is the **consumer marketing front door** for the Finder (an honest F&B discovery product for Mumbai). The brand's soul is **"nobody pays to be #1"** — unlike Zomato/Swiggy/Google, restaurants cannot buy a ranking; the catalog literally drops `is_promoted` listings at ingestion, and v7 review-intelligence ranks places by *genuine love* + surfaces *hidden gems* (now live: 47% of the catalog scores ≥0.6 love, 17% are flagged gems).

**Goals:**
1. A **premium-editorial** marketing landing that states the honest truth and converts visitors into the app.
2. **Maximal findability** — SEO + AEO (answer/voice engines, Google AI Overviews) + GEO (cited by ChatGPT/Perplexity/Gemini).
3. A **programmatic SEO engine** (phased) that ranks for long-tail food queries ("best [cuisine] in [area]", "where to eat in [area] for [vibe]") — the real mechanism for topping organic results.
4. **"RestroFinder by RestroBomb"** branding is mandatory; "RestroBomb" always links to `https://restrobomb.com`.

**Non-goal (now):** ranking head terms ("restaurants in Mumbai") short-term — those are owned by incumbents; we win the long tail first and build authority.

## Architecture

A new **`restrofinder-web/`** Next.js 16 (App Router) app — SSG/ISR for SEO, deployed to RestroFinder.com. Mirrors the existing `website/` Next.js patterns. Tailwind for styling, Framer Motion for hero + reveal motion. Independent of `finder-pwa` (the app) and `website/` (the B2B brand).

- The primary CTA **"Find your place"** links to the PWA at **`https://app.restrofinder.com`** (`NEXT_PUBLIC_APP_URL`). The PWA *frontend* moves to that subdomain; its **backend stays the existing Node server + brain (unchanged)** — the landing only links out, it shares no backend.
- The **waitlist** ("Tell us your city") posts to a Next.js Route Handler → Supabase table `restrofinder_waitlist` (the project already runs Supabase; reuse `SUPABASE_URL`/`SUPABASE_SERVICE_KEY` server-side only).

## Design system — "Premium Editorial"

White-dominant, rich, premium (no glass, no neon — this becomes the new brand language the PWA later adopts).

| Token | Value | Use |
|---|---|---|
| `--background` | `#FAFAF9` | warm off-white page base |
| `--foreground` | `#0C0A09` | rich near-black body text |
| `--primary` | `#1C1917` | headings, primary surfaces (warm stone) |
| `--secondary` | `#44403C` | sub-text |
| `--accent` | `#A16207` | **gold** — CTAs, rules, highlights, key numbers |
| `--muted` | `#E8ECF0` | muted surfaces |
| `--border` | `#D6D3D1` | hairline borders |

- **Type:** **Playfair Display** (headings — elegant editorial serif, weights 400–700) + **Inter** (body, 300–700). `next/font` with `display: swap`, preloaded.
- **Feel:** generous whitespace, large serif headlines (clamp to 32–64px), high-quality food photography (WebP/AVIF, `next/image`), **soft shadows + subtle micro-motion (150–300ms)**, gold hairline rules. Full light mode now; dark deferred.
- **Icons:** Lucide (SVG) only — never emoji-as-icons. (The decorative 🇮🇳 in the footer copy is content, not a UI icon.)
- **A11y:** text contrast ≥4.5:1 (verified — gold `#A16207` on white = 4.5:1+), visible focus rings, `prefers-reduced-motion` respected, semantic landmarks + sequential headings.

## Page structure (locked copy)

One scrolling page; copy is **locked** (see the approved content deck). Section components under `restrofinder-web/components/sections/`:

1. **Header** — logo lockup "RestroFinder · *by RestroBomb*" (RestroBomb linked), anchor nav (How it works · Trust · FAQ), CTA "Find your place".
2. **Hero** (`Hero.tsx`) — headline **"Nobody pays to be #1 here."**, the *khaane ka shauk* subhead, primary CTA + "How we rank →", "Free · Web now · iOS & Android coming soon", a phone mockup of the PWA. Framer Motion entrance (staggered, reduced-motion safe).
3. **Problem** (`Problem.tsx`) — "The top result isn't the best restaurant. It's the best advertiser." + *chhupa rustam* body.
4. **HowItWorks** (`HowItWorks.tsx`) — "Bolo kya khaana hai." 3 steps.
5. **Features** (`Features.tsx`) — 6 cards (vibe search · hidden gems · group decision · Hinglish · distilled reviews · vibe-card share).
6. **Trust** (`Trust.tsx`) — "We refuse money to rank a place. Yeh raha proof." 3 pillars.
7. **Proof** (`Proof.tsx`) — "22,000+ Mumbai places · Real review intelligence · Zero paid rankings."
8. **ComingSoon** (`ComingSoon.tsx`) — "Mumbai aaj. Aapka sheher next." Pune · Bangalore · Ahmedabad · Surat + waitlist form.
9. **FAQ** (`Faq.tsx`) — accordion (the 6 locked Q&As); also emitted as `FAQPage` JSON-LD.
10. **FinalCta** (`FinalCta.tsx`) — "Find where Mumbai actually eats." + CTAs.
11. **Footer** (`Footer.tsx`) — "RestroFinder — a *RestroBomb* product" (linked), links, "Made in Mumbai."

## Findability (SEO / AEO / GEO)

**SEO foundation** (`app/`):
- Next.js **Metadata API**: `title`, `description` (locked copy), `metadataBase`, canonical, `openGraph` + `twitter` cards with a custom **OG image** (`app/opengraph-image.tsx` — branded, the headline + lockup).
- **`app/sitemap.ts`** (landing + all programmatic pages) and **`app/robots.ts`** (allow all, link sitemap).
- **JSON-LD** (`components/seo/JsonLd.tsx`): `Organization` (RestroFinder, parent RestroBomb, logo, sameAs), `WebSite` (+ `SearchAction` for sitelinks search box).
- **Core Web Vitals:** SSG, `next/image`, `next/font`, no layout shift (reserved dimensions), minimal JS (Framer Motion lazy on the few animated sections).

**AEO** (answer/voice engines + AI Overviews):
- **`FAQPage`** JSON-LD from the FAQ section (concise, snippet-shaped answers).
- **`HowTo`** JSON-LD from "How it works".
- `speakable` schema on the hero + FAQ for voice assistants.
- Conversational long-tail copy in programmatic pages (below).

**GEO** (LLM citation):
- **`public/llms.txt`** — what RestroFinder is, the no-paid-placement claim, coverage, how it ranks, key URLs. Plain, factual, quotable.
- Clear entity definitions + the unique, citable honesty angle ("the unbiased restaurant finder with no paid placements") woven into copy + schema.

**Programmatic SEO engine** — *Phase 1 ships the pattern; Phase 2 scales it.*
- Route: `app/best/[slug]/page.tsx` where slug = `[cuisine]-in-[area]` (e.g. `biryani-in-bandra`) — SSG/ISR.
- Each page (data from the live catalog + v7): H1 "Best [cuisine] in [area], Mumbai", an intro that states the honest ranking + no-paid-placement promise, a **ranked ItemList** of real picks (love/gem-scored, with the "why" + must-try dish), a "hidden gems" sub-list, an FAQ, internal links to sibling pages, and `ItemList` + `Restaurant` JSON-LD.
- **Phase 1:** the template + **3–5 real pages** (top area×cuisine combos) + their sitemap entries — proves ranking pattern.
- **Phase 2 (separate plan):** generate across the catalog (area × cuisine × vibe) with a build-time data fetch + ISR; internal-linking graph; per-area hub pages.

## Components & boundaries
- `components/sections/*` — one file per section (focused, copy + layout).
- `components/ui/*` — `Button`, `Card`, `Accordion`, `Pill`, `PhoneMockup`, `SectionHeading` (shared, token-driven).
- `components/seo/JsonLd.tsx` — typed JSON-LD emitter.
- `lib/catalog.ts` — server-side catalog read (Mongo, read-only) for the programmatic pages.
- `app/api/waitlist/route.ts` — POST handler → Supabase insert (server-only key).
- `lib/design-tokens.css` / Tailwind theme — the palette + type scale.

## Testing / verification
- **Lighthouse** (CI or manual): Performance ≥90, SEO 100, Accessibility ≥95, Best Practices ≥95 on the landing.
- **Structured-data validation:** Google Rich Results test (or schema validator) passes for Organization, WebSite, FAQPage, HowTo, and the programmatic ItemList/Restaurant.
- **Build:** `next build` clean (run under the project's working Node; see toolchain note).
- **Responsive:** verified at 375 / 768 / 1024 / 1440; no horizontal scroll; reduced-motion honored.
- **Pure-logic unit tests** (`node --test`): slug parsing for `best/[slug]`, the waitlist payload validator, JSON-LD builders (correct shape) — the client app has no component test runner, so JSX is gated by `next build`.

## Phasing
- **Phase 1 (this spec → plan → build):** the premium landing (all sections, locked copy) + SEO/AEO/GEO foundation (metadata, JSON-LD, sitemap, robots, llms.txt, OG image) + waitlist + the programmatic-page template with 3–5 real pages.
- **Phase 2 (own spec/plan):** scale the programmatic engine across the catalog; per-area hubs; testimonials/"as seen in" once available; dark mode.

## Risks / open config
- **`NEXT_PUBLIC_APP_URL`** (the PWA target for "Find your place") must be set — default documented; user confirms the final app subdomain.
- **Head-term ranking is a long game** — the engine targets long-tail first; set expectations.
- **Programmatic-page data freshness** — Phase 1 reads the catalog at build; Phase 2 uses ISR + a revalidation cadence.
- **Hosting** — Next.js SSG/ISR → Vercel (natural) or the existing Node host; deployment is a Phase-1 ops step, documented not coded.
