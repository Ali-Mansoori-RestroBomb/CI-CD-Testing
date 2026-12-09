# RestroBomb Website Revamp — Design

**Date:** 2026-07-18
**Scope:** `website/` (restrobomb.com) — home + money pages
**Status:** Approved design, pre-implementation

## Context & goals

The current site (8-scene scrollytelling home + pricing/features/vs/blog) has four problems, all confirmed: it doesn't convert, the look isn't landing, the product outgrew the story (Fast POS, cafes/QSR, voice agent, WhatsApp, Marketing Kit), and SEO/traffic is weak.

**Decisions made during brainstorming:**

| Question | Decision |
|---|---|
| Which site | restrobomb.com (`website/`), not restrofinder-web |
| Positioning headline | **Voice.** "India's first restaurant POS you can talk to" — the Sling voice agent (Chotu) is the category claim; no Indian competitor has it |
| Audience | Both segments, segmented: cafes/QSR/tea shops AND full-service dine-in |
| #1 conversion action | **Book a demo call** (WhatsApp as standing secondary) |
| Old scrollytelling home | Dropped entirely (not parked) |
| Scope | Home + money pages: `/`, `/for/cafes`, `/for/restaurants`, `/pricing`, `/book-demo` + new shared nav/footer/design system. `features/*`, `vs/*`, `blog/*`, `faq`, `glossary`, `roi-calculator`, legal pages stay as-is (phase 2 restyle) |
| Proof | Real customer names + logos (9 Teas, K-Town, Kebabji, Suto, Hira, Zaatar, Vindhya, Sip & Kush) + real aggregate prod numbers |
| Pricing display | Anchor only ("from ₹X/yr") + talk-to-us; exact figures supplied at build time |
| Visual direction | Clean premium SaaS (light, spacious, screenshot-led) with a voice-waveform signature motif |

**Promise calibration (important):** voice B.2 is built and live-piloted at Sip & Kush but not fully deployed. Copy commits only to what demos live today (wake word, voice order punch, settle/print). Undeployed capabilities are phrased as demo-able ("watch it happen in your demo"), never as installed-base fact.

## 1. Information architecture

New/rebuilt pages:

```
/                    Voice-first hero → trust → platform depth → segment fork → pricing anchor → demo CTA
/for/cafes           Cafe · QSR · tea shop · cloud kitchen funnel
/for/restaurants     Dine-in / full-service funnel
/pricing             Anchor pricing, tiers as value stories, demo CTA
/book-demo           Single conversion endpoint: form + WhatsApp fallback
```

- All existing URLs keep resolving; sitemap regenerated with new pages; new nav/footer link to legacy pages so no SEO equity is lost.
- Navigation: Logo · Product (dropdown: Voice, POS, QR Ordering, KDS, Inventory, AI) · For Cafes · For Restaurants · Pricing · **Book a Demo** (primary button, always visible). Mobile: sticky bottom "Book a Demo" bar.
- Every CTA on every page routes to `/book-demo` (or opens WhatsApp as secondary). One funnel, no dead ends.
- Scrollytelling home, `(home)/_scenes/`, `components/scrollytelling/`, Lenis, scrolly-video: **deleted**.

## 2. Messaging & copy platform

**Category claim:**
> **"India's first restaurant POS you can talk to."**
> Sub: "Say *'Chotu, do chai ek vada pav table 4'* — order punched, KOT printed, kitchen fired. RestroBomb runs your whole restaurant: billing, QR ordering, kitchen screens, inventory and marketing — and now it listens."

English body copy; Hinglish verbatim in product moments.

**Message hierarchy (home):** claim → proof it's real (footage + "live in N outlets" + logos) → depth ("voice is just the beginning": full-stack OS) → segmentation (fork) → value ("plans from ₹X/yr — less than one day's chai sales") → action ("Book a 15-minute demo. We'll take an order by voice while you watch.")

**Tone rules:** confident, concrete, zero SaaS-fluff ("empower", "seamless", "revolutionize" banned). Every claim carries a number or a name. Short sentences. Reader = busy owner at a counter, not a CTO.

**Segment top lines:**
- `/for/cafes`: "Bill faster than your barista can say 'anything else?'"
- `/for/restaurants`: "Every table, every order, every plate — under control."

## 3. Visual system

- **Base:** warm off-white (~`#FAFAF8`) background, near-black ink; ~1200px max content column; generous whitespace.
- **Accent:** one saturated brand color derived from the existing RestroBomb brand, used sparingly (CTAs, waveform, counters). No rainbow gradients.
- **Signature motif:** thin animated **voice waveform** — hero (reacts as the Hinglish command types), section dividers, pulse on demo buttons.
- **Typography:** display font for headlines (clamp ~2.5–4.5rem hero) + clean grotesque body; two fonts max, self-hosted (static export, no external requests); tabular figures for numbers.
- **Imagery:** real product screenshots in device frames (POS/tablet, KDS/TV, PWA/phone) captured from Sip & Kush with clean demo data. No stock photos, no 3D people. Voice flow = real UI + waveform overlay + chat-style spoken-command caption.
- **Icons:** inline SVG only, consistent 1.5px stroke. **No emoji anywhere** (standing rule).
- **Motion:** restrained — IntersectionObserver fade/rise, waveform animation, counter tick-ups. No Lenis, no scroll-hijacking. Respects `prefers-reduced-motion`.
- **Dark bookends:** hero and finale CTA bands run dark (near-black + waveform glow); rest of page light.
- **Component kit** (`components/site/`): `Button`, `SectionHeading`, `LogoBar`, `StatCounter`, `DeviceFrame`, `WaveformDivider`, `SegmentCard`, `PlanCard`, `DemoForm`, `Nav`, `Footer`.

## 4. Home page blocks

1. **Hero (dark).** Headline + sub + CTAs (**Book a live demo** primary, "See how it works" scroll). Voice moment: device frame with real POS, command bubble types itself, waveform animates, order lines appear, KOT slip "prints". Built as CSS/JS screenshot loop — no video file.
2. **Trust bar.** "Running live in Mumbai's cafes and restaurants" + logo row + counters (outlets live · orders processed · bills printed), hard-baked at build time.
3. **"Voice is just the beginning."** 6-tile OS grid: Fast POS · QR ordering (no app installs) · KDS · Inventory that auto-86s dishes · AI insights · WhatsApp e-bills & marketing. Tiles link to existing `/features/*` pages.
4. **How it works.** 3 steps: "Set up in a day" → "Staff learns in an hour" → "Run it by voice, touch, or QR." (Kills switching fear.)
5. **Segment fork.** Two large screenshot-led cards → `/for/cafes` / `/for/restaurants`, 3 bullet pains each.
6. **Pricing anchor.** "Plans from ₹X/yr — less than a day of chai sales." → pricing + demo links.
7. **Finale CTA (dark).** "Book a 15-minute demo. We'll take an order by voice while you watch." Inline `DemoForm` + WhatsApp button. Footer.

## 5. Segment pages (shared template, distinct content)

Template: hero → pains row (3, each flips to its answer) → product walkthrough (numbered real screenshots) → voice section → proof → pricing anchor → demo CTA band → FAQ (schema'd).

**`/for/cafes`:** Fast POS hotkeys → customer capture → WhatsApp e-bill → cash register & expenses → daily report on phone. Voice: counter punch/settle/reprint, Hinglish examples. Proof: 9 Teas mini-case ("4 branches") + cafe logos. Pricing anchor + Marketing Kit teaser (QR menu + Google-review booster + WhatsApp re-engagement in entry plans).

**`/for/restaurants`:** table QR scan → phone order (no app) → KDS fires ticket → inventory auto-deducts + auto-86 → owner watches live from anywhere. Voice: KDS voice loop + "Chotu, table 4 settle karo" (wet-hands ops). Proof: Kebabji/K-Town + counters. Pricing anchor + "we'll size the right plan on your call."

**FAQs (both pages, FAQPage schema):** hardware needed? internet drops? Hindi/Hinglish support? switching from current software? — 5–6 objection-handlers each.

## 6. Pricing page + demo funnel plumbing

**`/pricing`:** three value-story cards — **Starter** ("billing + QR menu + review booster", from ₹X/yr) · **Growth** ("full OS: QR ordering, KDS, inventory, AI", from ₹Y/yr, "Most popular") · **Chain** ("multi-branch, master reports, central menu", "Talk to us"). All CTAs → Book a demo. Below: plain-language compare table (≤12 rows, SVG ticks) + objection FAQ (schema). Honesty line: "Final price depends on outlets and hardware — exact quote on the call, no games."

**`/book-demo`:** headline "15 minutes. We'll take an order by voice while you watch." Form: name · phone (10-digit validated, required) · city · outlet type (cafe/QSR ▸ dine-in ▸ chain) · optional "current software" (Petpooja/Posist/DotPe/None). Submits to the existing lead endpoint with per-page source tags (`home_hero`, `home_finale`, `for_cafes`, `for_restaurants`, `pricing`, `book_demo`) — **requires extending the server-side source enum** (today only `website_v2` etc. are valid). Success state: "Done — we'll call you today" + prefilled wa.me button.

**WhatsApp** is a standing secondary CTA site-wide (sticky on mobile).

**Measurement:** lightweight pageview + CTA-click beacon (existing API or GA4 — decide at implementation) so conversion becomes measurable per page/source.

## 7. SEO/AEO + build & rollout

**SEO/AEO:**
- Per page: unique title/meta/OG image; `Organization` + `SoftwareApplication` + `FAQPage` schema extending `lib/seo/schema.js`.
- Targets: home → "voice POS India", "restaurant POS software India"; `/for/cafes` → "cafe billing software", "QSR POS India"; `/for/restaurants` → "QR ordering system restaurant", "KDS India". Legacy `vs/*`/`features/*` interlink upward into `/for/*`.
- The category claim stated verbatim in schema descriptions + FAQ answers (AEO-quotable).
- OG images per page (leads circulate on WhatsApp — link previews must look sharp).

**Build:**
- Same stack, no new deps: Next 16 static export + Tailwind 4 + framer-motion (already present). **Removed:** Lenis, scrolly-video, `components/scrollytelling/`, `app/(home)/_scenes/`.
- New: `components/site/*` kit, `data/site.js` (all copy/stats/customer names in one editable file), pages per Section 1.
- Counters from `data/stats.json`, refreshed by `npm run stats` (script queries prod Mongo at build time; never runtime).
- Perf target: Lighthouse 95+ mobile, LCP < 2s on 4G.

**Rollout:** feature branch (pushed to its own remote per checkpoint rule; **no push to origin/main without explicit OK**). Verify: `npm run build` + preview + mobile-width screenshot pass. Deploy = standard nginx `out/` swap. Old URLs untouched.

## Out of scope (phase 2)

Restyling `features/*`, `vs/*`, `blog/*`, `faq`, `glossary`, `roi-calculator`; new blog content; testimonial/photo collection; self-serve signup; Hindi-language site variant.
