# RestroBomb Website Redesign — Design Spec

**Date:** 2026-04-05
**Status:** Draft
**Stack:** Next.js 16 (existing `website/` directory), Tailwind 4, Framer Motion

---

## Overview

Full redesign of `restrobomb.com` marketing site. Existing Next.js codebase is kept — components are rewritten, not scaffolded from scratch. The site is a single-scroll homepage + blog for SEO/AEO, with a "Book a 15-min Demo" lead form as the primary conversion action.

## Design Direction

**Hybrid: Dark cinematic hero → gradient transition → clean white body → dark CTA/footer.**

Visual DNA:
- **Apple** — massive whitespace, one idea per scroll viewport, product shots as hero imagery
- **Linear** — dark sections with subtle grid backgrounds, glowing orbs, scan lines
- **Stripe** — elegant typography, clean light sections, professional trust
- **Arc** — personality-driven, bold, not corporate

Anti-patterns to avoid:
- No boxy card grids (the "AI template" look)
- No emoji icons as feature illustrations
- No walls of text — one headline, one sentence max per section
- No segment switcher — one unified message

## Positioning & Copy Rules

From the sales playbook — these rules apply to ALL website copy:

- **Never say:** AI, Software, Replace, Feature
- **Always say:** Brain, Pulse, Dead hours, Revenue, Memory
- **Positioning:** Category creation. Not competing with Petpooja/DotPe — different category entirely. "They're calculators. We're the iPhone."
- **CTA:** Always "Book a 15-min Demo" — never "Buy now" or "Sign up"
- **Tone:** Confident, direct, owner-language. Short sentences. No jargon.
- **Tagline:** "Your Restaurant. Now Has a Brain." / "Ab tera restaurant sochta hai."

## Homepage Sections (Single Scroll)

### S1: Hero (Dark)

- **Background:** Animated CSS grid (subtle lines, radial mask fading to edges), floating orange orbs (blur 80px, slow drift animation), horizontal scan line sweeping top to bottom
- **Content (centered):**
  - Badge: pulsing orange dot + "Powered by Sling AI"
  - Headline: "Your Restaurant. Now Has a **Brain.**" — "Brain" in gradient orange text
  - Subtitle: "One QR. Zero app downloads. It thinks, so you don't have to."
  - CTAs: "Book a 15-min Demo" (primary, orange pill with glow shadow) + "See How It Works" (ghost, subtle border)
- **Below hero:** 3 floating phone mockups (menu, AI waiter, order tracking) with hover lift effect, center phone elevated. Subtle orange radial glow beneath.

### S2: Pain Points (Dark, Matrix-style)

- **Background:** Matrix-style falling text columns — actual pain words from the sales playbook ("Dead hours", "Wrong order", "Staff left", "Peak hour", "Paneer expiry", "No upsell", "Koi nahi sochta", "Churn") cascading down in orange monospace text at varying speeds, low opacity (0.12)
- **Content:**
  - Label: "Sound familiar?"
  - Headline: "Every restaurant owner knows **this feeling.**"
  - 4 pain cards in 2x2 grid (no background boxes — just subtle border, hover reveals radial orange glow):
    1. Dead hours — "3 PM — cafe is empty. No plan. No offer. Just staring at empty tables."
    2. Order chaos — "Captain writes on paper. Wrong item goes. Customer never comes back."
    3. Regulars vanish — "New staff. Customer history? Gone. Your best customer feels like a stranger."
    4. Kitchen panic — "Rush hour. 12 orders. Nobody knows what to make first. Pure chaos."
  - Each card has a glitching orange dot before the title (CSS keyframe glitch effect)
  - Pain quotes styled as blockquotes with left orange border

### Gradient Transition

200px linear gradient from `#000` to `#fafafa`. Clean visual break.

### S3: Meet the Brain (Light, Parallax Scroll)

- **Header:** Centered — "Meet the Brain" label + "It detects. It decides. **It acts.**"
- **Layout:** 2-column grid
  - **Left column:** 4 scroll steps, each `min-height: 70vh`. As user scrolls, the active step fades in (opacity 1, translateY 0), others fade out (opacity 0.25, translateY 20px). Intersection Observer with `rootMargin: '-40% 0px -40% 0px'`.
    1. **01 — Daily Pulse:** "Your morning briefing." / "3 lines on WhatsApp at 6 AM. Revenue, best seller, one alert."
    2. **02 — Dead Hour Rescue:** "Empty cafe? Not anymore." / "Brain detects dead hours. Auto-generates offer. Sends WhatsApp. You do nothing."
    3. **03 — Customer Memory:** "Staff changes. Memory doesn't." / "Every regular's favourite dish, last visit, allergies — remembered forever."
    4. **04 — Churn Recovery:** "Your regular stopped coming." / "Brain detects the pattern. Win-back message sent automatically."
  - **Right column:** `position: sticky; top: 50%` — phone mockup (260px wide, rounded corners, light border). Screenshot swaps with crossfade (opacity transition 0.5s) as active step changes. Images: dashboard.png → waiter.png → menu.png → order.png

### S4: Feature Showcases (Light, Alternating Rows)

Two large feature rows — alternating image/text layout:

1. **QR Ordering** (image left, text right)
   - Image: `menu.png` in rounded frame with subtle shadow
   - Text: "Scan. Order. Done." / "No app. No waiter. Customer scans QR, orders from their phone. Kitchen gets it instantly."

2. **Kitchen Display** (image right, text left — reversed with CSS `direction:rtl`)
   - Image: `kds.png`
   - Text: "Kitchen knows what's first." / "Smart sequencing. AI priority. No shouting. Every dish in the right order."

### S5: Stats Bar (Light)

3 numbers, centered, generous spacing (100px gap):
- "5 min" / "to go live"
- "0" / "app downloads"
- "30%" / "higher AOV"

Large numerals (56px, weight 700, tight letter-spacing).

### S6: Pricing (Light)

- Label: "Pricing" + Headline: "Simple. No surprises."
- Subtitle: "No setup fees. No commissions. Cancel anytime."
- 3 cards in a tight grid (no gap, shared borders):
  - Starter: ₹999/month (white bg)
  - Growth: ₹2,499/month (dark bg, featured, orange tier label)
  - Pro: ₹4,999/month (white bg)
- Cards hover: translateY(-4px) with shadow
- Keep pricing minimal on homepage — link to `/pricing` for full feature comparison

### S7: CTA / Lead Form (Dark)

- Background: `#0a0a0a` with centered radial orange glow (very subtle)
- Headline: "See it live. 15 minutes."
- Subtitle: "No commitment. No card. Just a demo at your restaurant."
- Inline form: `[Name] [Phone] [Book Demo]` — dark inputs with orange focus border, rounded corners (14px)
- Form submits to existing `/api/v1/public/leads` endpoint (already built)

### S8: Footer (Dark)

Minimal. Left: brand name + "Your restaurant's brain." Right: Privacy, Terms, Blog links. Single row.

## Additional Pages

### Blog (`/blog`, `/blog/[slug]`)

- Already exists with `BlogLayout.jsx`, `BlogCard.jsx`, and `[slug]/page.js`
- Redesign visual style to match new design language (dark header, light body)
- Blog content is critical for SEO/AEO — keep MDX/content structure, update styling only
- Blog index: grid of cards with large featured image, title, date

### Existing Pages (Keep, Restyle)

These pages already exist and should get the new visual treatment:
- `/pricing` — full feature comparison table (already built with segment switching — remove segments, unify)
- `/roi-calculator` — keep as-is, restyle
- `/vs/petpooja`, `/vs/dotpe`, `/vs/posist` — keep for SEO, restyle with new typography/spacing
- `/features/*` — QR ordering, kitchen display, AI engine, inventory, analytics deep dives
- `/privacy`, `/terms`, `/faq` — restyle

## Technical Decisions

### What Changes
- All homepage components rewritten (Hero, Problem/Pain, Solution/Brain, Features, Pricing, LeadForm, Footer)
- `globals.css` updated with new dark theme tokens, animation keyframes
- Remove `SegmentContext` from homepage — no more QSR/Restaurant switcher on main page
- New animations: grid background, orb float, scan line, matrix fall, parallax scroll observer, glitch dot

### What Stays
- Next.js 16 app router structure
- Tailwind 4 + CSS custom properties
- Framer Motion for entrance animations
- Blog structure and content
- LeadForm API integration (`/api/v1/public/leads`)
- Inner page layout (`InnerPageLayout.jsx`)
- Pricing data (`data/pricing.js`)
- All `/vs/`, `/features/`, `/blog/` routes

### SEO/AEO Requirements
- All pages server-rendered (Next.js SSR/SSG — already the case)
- Structured data (Organization, SoftwareApplication schemas — already in place)
- FAQ section with schema markup for AEO (Answer Engine Optimization)
- Blog with proper meta tags, OpenGraph, canonical URLs
- Semantic HTML (proper h1-h6 hierarchy, alt text, landmarks)
- Fast Core Web Vitals — minimize JS shipped, lazy load below-fold images
- `sitemap.xml` and `robots.txt`

### Fonts
- Keep existing: Instrument Sans (headings) + DM Sans (body)
- Consider switching to SF Pro Display (system font) for the Apple feel — already in the font stack as fallback

### Color Tokens
```
--color-primary: #ea580c (orange — unchanged)
--color-dark-bg: #000000
--color-dark-surface: #0a0a0a
--color-dark-card: #111111
--color-dark-border: rgba(255,255,255,0.06)
--color-light-bg: #fafafa
--color-light-surface: #ffffff
--color-text-hero: #ffffff
--color-text-body: #111111
--color-text-muted: #888888
--color-text-subtle: rgba(255,255,255,0.35)
--color-glow: rgba(234,88,12,0.08)
```

## Out of Scope

- Self-serve signup/auth flow (demo booking only)
- Dashboard or app functionality
- Payment integration on website
- Multi-language support
- Mobile app download links
- New screenshots (use existing `website/public/screenshots/`)
