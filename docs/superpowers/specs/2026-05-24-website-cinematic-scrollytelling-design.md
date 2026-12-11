# Website Cinematic Scrollytelling Revamp — Design

**Status:** approved (brainstorming complete)
**Author:** Sahil + Claude
**Date:** 2026-05-24
**Scope:** `website/` (Next.js 16 marketing site, served at restrobomb.com)
**Related:** none (greenfield revamp of the home page; inner pages restyled mechanically)

---

## 1. Goal

Replace the current sectional landing page at `/` with a cinematic scrollytelling experience that tells one restaurant owner's story — chaotic Friday night before RestroBomb, calm Friday night after. The story is told across 8 pinned scenes mixing Higgsfield-generated portrait video with in-browser-animated stills, all paced by scroll progress. Inner pages (pricing, features, vs/*, blog, faq, legal) keep their structure but adopt a new design-token system and a single unified nav + footer.

The work has to fit in **32 Higgsfield credits** (current balance 35.2; monthly grant of 70 next due ~2026-06-19).

## 2. Why

The current site converts via a conventional Hero → Pain → Features → Pricing → FAQ → CTA stack. It works but doesn't differentiate against Petpooja / DotPe / POSist, who all use the same template. A scrollytelling cinematic home is structurally different from any competitor in this category and lets the product story carry the pitch instead of feature bullets. The /vs/ inner pages already do the comparative-evidence work; the home gets to be pure brand and emotional pull.

## 3. Decisions locked during brainstorming

| Decision | Choice |
|---|---|
| Scope | Hybrid — rebuild home, light restyle inner pages (new tokens + new nav/footer only) |
| Protagonist | Single owner, faceless POV / hands-and-shoulders |
| Setting | Full-service restaurant (most cinematically rich) |
| Narrative arc | Before / After Friday Night |
| Scene count | 8 total (4 Before + 4 After) |
| Visual tonal shift | Gritty handheld Before → warm cinematic After |
| Audio | Silent-first, ambient sound only, on-screen copy carries narrative |
| Language | English narrative + Hinglish diegetic snippets (e.g. "Sir, 20 minute aur") |
| Mobile treatment | Mobile-first 9:16 portrait videos, staged on desktop with ambient backdrop |
| CTA placement | Top-nav minimal + end-of-scroll finale, no mid-scroll interruptions |
| Inner pages restyle | Tokens + new nav/footer only — no layout changes |
| Scrollytelling tech | Framer Motion + sticky-pinned scenes |
| Video/still split | 5 video scenes + 3 still scenes (32 credits) |
| Competitor naming in film | Generic "old POS" smash-cut, no named callouts (named comparisons live on /vs/* inner pages) |
| Finale social proof | None — film carries the pitch, finale is just promise + CTA |
| Analytics | Add Plausible Analytics as part of this revamp |

## 4. The 8-scene script

Tone codes: **🎬 V** = Seedance 1.5 Pro video clip (4s, 9:16, 720p, image-to-video). **🖼️ S** = Seedream 4.5 still (9:16) animated in-browser via Ken Burns + parallax.

### ACT I — Before (gritty, handheld, desaturated, ~9pm Friday)

**Scene 01 — "The door"** 🎬 V
- Visual: Low POV from inside looking toward the entrance. Crowded vestibule, monsoon rain on glass, 6+ people waiting, one checking phone, hostess gesturing apologetically. Handheld, slight shake, cool fluorescent grade.
- Diegetic (Hinglish): *"Sir, 20 minute aur."*
- Narrative: **"Friday, 9:14 PM. You're already losing tables you don't have."**
- Ambient: rain, door chime, murmur.

**Scene 02 — "The wrong order"** 🎬 V
- Visual: Over-shoulder POV of a waiter scribbling on a notepad. Customer pointing impatiently. Wipe to kitchen pass — wrong dish lands. Hands gesture in frustration.
- Diegetic: *"Bhaiya, ye nahi mangaya tha."*
- Narrative: **"One wrong order. One angry table. One refund you'll eat."**
- Ambient: clatter, raised voice.

**Scene 03 — "The pass is on fire"** 🎬 V
- Visual: Tight on kitchen ticket spike — paper KOTs piling, half curling from heat. Chef's hands moving fast, sweat. A bell rings, gets ignored. Steam rises through frame.
- Diegetic: *"Table 7 ka kahan hai!"*
- Narrative: **"Twelve tickets behind. The kitchen can't see what's coming next."**
- Ambient: hood roar, bell, oil hiss.

**Scene 04 — "The ledger"** 🖼️ S
- Visual: Top-down still — hand-written ledger under warm desk lamp, 11:47 PM clock in corner, half-eaten paratha, calculator with mismatched number, owner's hand resting on forehead (out of focus). Browser animation: slow Ken Burns push-in on calculator, copy fades over.
- Diegetic: —
- Narrative: **"Three hours after closing. The numbers still don't add up."**
- Ambient: clock tick, distant traffic.

### Smash-cut act break

Black screen. Two text cards, fast cut, white on black, condensed display type (Anton):

1. **"Tired of a POS that crashes every Friday?"** *(beat)*
2. **"Tired of paying yearly for support that ghosts you?"** *(longer beat, full black)*
3. **"There's a better way."** → Scene 05 fades in.

### ACT II — After (cinematic, stabilized, warm grade, golden lamps)

**Scene 05 — "The scan"** 🖼️ S
- Visual: Close on a clean wooden table. Phone held over a QR code. Soft golden bulb light, glass of water beading condensation, folded menu card. Phone screen shows RestroBomb customer PWA mid-load. Browser animation: phone hand slowly lowers, screen brightens, parallax on background.
- Diegetic: *"Scan. Order. Done."*
- Narrative: **"No app. No queue. No waiter waiting on you."**
- Ambient: soft restaurant murmur, single confirmation chime.

**Scene 06 — "The KDS hums"** 🎬 V
- Visual: Wide POV behind kitchen pass, wall-mounted KDS screen. Order cards slide in, traverse prep states (received → preparing → ready), color-coded. Chef's hands working clean, no paper, no shouting. Steam, controlled. Stabilized smooth tracking.
- Diegetic: *"Table 7 — 4 items — 6 min"*
- Narrative: **"Every order. Every station. Every second accounted for."**
- Ambient: soft chimes per status flip, low ambient prep sounds.

**Scene 07 — "The Brain notices"** 🖼️ S
- Visual: Tight cinematic still of a laptop screen in warm restaurant light. Clean notification card on dashboard: *"You'll run out of dosa batter in 90 minutes. Reorder?"* Cursor hovering over Accept button. Slight bokeh background of dining room. Browser animation: notification slides in, cursor moves to button, slight glow pulse.
- Diegetic: —
- Narrative: **"The AI watches what you can't. Stock. Trends. Tomorrow's prep."**
- Ambient: soft notification ping.

**Scene 08 — "The chai"** 🎬 V
- Visual: Owner from behind, sitting at closed restaurant's window-side table, 11:30 PM. Small chai cup steams. Laptop shows day's pulse: revenue up, prep predicted, no complaints. Hands wrap around chai, no tension. Warm window glow, single bulb. Closed sign visible on door behind.
- Diegetic: —
- Narrative: **"Friday closed at 11:30. Numbers already done. So is the chai."**
- Ambient: gentle clock, soft outdoor traffic.

### Finale

After Scene 08 fades, single 100vh section. Held black moment, then copy fades in over a near-still wide of the empty calm restaurant:

> **"Your Friday. Without the fire."**
>
> [ Name ]
> [ Phone ]
> **Book a 15-min demo →**

Below: small wordmark (non-clickable, purely decorative) + © 2026 RestroBomb + 3 small links (Privacy, Terms, Contact). That's the entire finale + minimal footer.

## 5. File architecture

### Net-new files (this work)

```
website/
├── app/
│   ├── page.js                                  # rewritten — cinematic shell
│   └── (home)/
│       └── _scenes/
│           ├── scene-config.js                  # single source of truth: all 8 scene metadata
│           ├── scene-01-door.jsx
│           ├── scene-02-wrong-order.jsx
│           ├── scene-03-pass-fire.jsx
│           ├── scene-04-ledger.jsx
│           ├── scene-05-scan.jsx
│           ├── scene-06-kds.jsx
│           ├── scene-07-brain.jsx
│           └── scene-08-chai.jsx
├── components/
│   ├── Nav.jsx                                  # replaces Navbar.jsx + NavbarV2.jsx
│   ├── Foot.jsx                                 # replaces Footer.jsx + FooterV2.jsx
│   └── scrollytelling/
│       ├── PinnedScene.jsx                      # reusable scene shell
│       ├── SceneVideo.jsx                       # video w/ autoplay+lazy+observer
│       ├── SceneStill.jsx                       # still w/ Ken Burns + parallax
│       ├── AmbientBackdrop.jsx                  # desktop-only blurred bg extension
│       ├── ParticleLayer.jsx                    # rain/steam/dust CSS animations
│       ├── CopyReveal.jsx                       # scroll-progress text reveal
│       ├── ChapterMarker.jsx                    # Before/After indicator
│       ├── SmashCutBreak.jsx                    # the act-break text cards
│       └── FinaleCTA.jsx                        # end-of-scroll form
└── public/
    ├── videos/scenes/
    │   ├── scene-01.{mp4,webm}
    │   ├── scene-02.{mp4,webm}
    │   ├── scene-03.{mp4,webm}
    │   ├── scene-06.{mp4,webm}
    │   └── scene-08.{mp4,webm}
    ├── images/scenes/
    │   └── scene-{01..08}-hero.{webp,jpg}        # 8 stills (videos use theirs as poster)
    ├── logo-mark.svg                             # small monogram for nav
    └── logo-wordmark.svg                         # full wordmark for footer
```

### Reused without change

- `app/{pricing,faq,roi-calculator,features,vs,blog,privacy,terms}/page.js` and their dynamic routes
- `context/SegmentContext.jsx`, `data/{pricing,competitors,faqs,featurePages,blog/posts}.{js,jsx}`
- `app/sitemap.xml`, `app/robots.txt`, `app/layout.js` (metadata only — fonts list extended)
- Lead-form POST pattern (still hits `/public/leads`)

### Deleted (after migration verified)

Home-only components replaced by scrollytelling:
`Hero.jsx, HeroV2.jsx, Navbar.jsx, NavbarV2.jsx, Footer.jsx, FooterV2.jsx, Pricing.jsx, PricingMinimal.jsx, PainSection.jsx, BrainSection.jsx, FeatureRows.jsx, FeatureGrid.jsx, FeatureShowcase.jsx, PhoneShowcase.jsx, Stats.jsx, StatsBar.jsx, DemoSection.jsx, WhoItsFor.jsx, Differentiation.jsx, Problem.jsx, Solution.jsx, HowItWorks.jsx, QSRSpotlight.jsx, RestaurantSpotlight.jsx, WaitlistSection.jsx, CTAForm.jsx, FaqSection.jsx, ClientProviders.jsx`

Stale assets: Vercel template SVGs in `public/` (file.svg, window.svg, globe.svg, next.svg, vercel.svg), `public/logo-light.png` (2.26 MB), `public/logo-dark.png` (414 KB).

### Kept and used by inner pages

`LeadForm.jsx, BlogCard.jsx, BlogLayout.jsx, Breadcrumbs.jsx, InnerPageLayout.jsx, ComparisonDeepDive.jsx, FeatureDeepDivePage.jsx, StructuredData.jsx, Testimonials.jsx, components/ui/{Button, ScrollReveal, PhoneMockup, FeatureIcons}.jsx`

## 6. Motion system & scroll mechanics

### Scroll architecture

Each scene = `<section>` height `150vh` containing a `position: sticky; top: 0; height: 100vh` stage. The stage pins for 100vh, giving 50vh of scroll-progress to choreograph.

```
Per scene:
┌─ <Section> height:150vh, ref={sectionRef} ──────┐
│  ┌─ StickyStage sticky top:0 height:100vh ────┐ │
│  │  AmbientBackdrop (blurred bg, desktop only)│ │
│  │  Foreground (9:16 video OR still)          │ │
│  │  ParticleLayer (optional rain/steam/dust)  │ │
│  │  CopyReveal (narrative + diegetic)         │ │
│  └────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────┘
```

Framer Motion `useScroll({ target: sectionRef, offset: ["start end", "end start"] })` returns a `scrollYProgress` 0→1. All choreography derives from it:

| Element | Scroll-progress window | Effect |
|---|---|---|
| Narrative copy fade-in | 0.15 → 0.30 | opacity 0→1, y +12px → 0 |
| Narrative copy hold | 0.30 → 0.70 | static |
| Narrative copy fade-out | 0.70 → 0.85 | opacity 1→0 |
| Backdrop drift (desktop) | 0 → 1 | scale 1 → 1.03, y 0 → -2% |
| Particles | 0.10 → 0.90 | opacity 0 → 0.6 → 0 |
| Video play/pause | IntersectionObserver, not scroll-bound | `play()` at threshold 0.4, `pause()+currentTime=0` on exit |

**Videos are not scrubbed by scroll.** They loop naturally during the 100vh dwell. Scrubbing portrait video on weak Android = jank.

### Smash-cut act break

Sits as a 100vh section between Scene 04 and Scene 05. Black background, three sequential text cards animated by scroll-progress windows. Behavior is identical on mobile and desktop — pure typography, no responsive layout fork:

| Card | Window |
|---|---|
| "Tired of a POS that crashes every Friday?" | 0.10 → 0.40 |
| "Tired of paying yearly for support that ghosts you?" | 0.40 → 0.70 |
| "There's a better way." | 0.70 → 0.95 |

Each card fades in, holds, fades out within its window. No video, no still — pure typography.

### Video lazy-load + memory strategy

| Scene index relative to viewport | Video state |
|---|---|
| Current (in view) | Loaded, playing |
| Next (within 1 below) | Loaded, paused, ready |
| Previous (within 1 above) | Loaded, paused |
| > 2 scenes away | `src` dropped, poster only |

On mobile, the warm window shrinks from ±1 to just the current scene to reduce memory pressure.

### Reduced-motion fallback

`prefers-reduced-motion: reduce` triggers:
- All 8 scenes degrade to stills (even the 5 video scenes render poster only — `<video>` not mounted)
- Backdrop drift, Ken Burns, parallax disabled
- Particle layers disabled
- Sticky pinning still works; section heights drop from 150vh to 100vh
- Copy reveals via opacity only, no transform

`prefers-reduced-data: reduce` (where supported) → same path as reduced-motion.

## 7. Higgsfield video pipeline

Two-phase, sequential, with review gates between phases. Total budget: **32 credits**.

### Phase 1 — Generate 8 hero stills (8 credits)

- Model: **Seedream 4.5**, aspect ratio **9:16**, quality `basic` (1 credit/image)
- Prompt template per scene:
  ```
  [scene description] | [lens/lighting cue] | [Indian restaurant context] | [tonal grade]

  Before grade: "cool fluorescent 5500K, slight desaturation, handheld 35mm street photography feel"
  After grade:  "warm tungsten 3200K, golden hour interior, stabilized cinematic frame, ARRI Alexa look"
  ```
- Save: `website/public/images/scenes/scene-{01..08}-hero.webp` + `.jpg` fallback
- **Review gate:** all 8 stills reviewed together. Re-roll any weak ones at 1 credit each. Budget for ~0-3 re-rolls.

### Phase 2 — Animate the 5 video scenes (24 credits)

- Model: **Seedance 1.5 Pro**, image-to-video
- `start_image`: the Phase 1 hero still for that scene
- Duration: **4 seconds**, resolution **720p**, aspect **9:16**
- Cost: 4.8 credits/clip × 5 = 24 credits
- Motion prompt focuses on what *happens* in the 4s window, e.g. Scene 01: *"queue shifting, one customer checking phone, hostess shaking head; subtle handheld camera drift; rain falling outside glass"*
- Save: `website/public/videos/scenes/scene-{01,02,03,06,08}.mp4`
- Transcode each output:
  ```
  # universal MP4 (~800 KB)
  ffmpeg -i input.mp4 -c:v libx264 -crf 23 -preset slow -movflags +faststart -an output.mp4

  # modern WebM (~500 KB)
  ffmpeg -i input.mp4 -c:v libsvtav1 -crf 35 -preset 6 -an output.webm
  ```
  `-an` strips audio. Videos are silent.
- **Review gate:** review each video, accept or re-roll. Budget for ~0-1 re-rolls (3.2 credit buffer).

### Credit ledger

| Phase | Item | Cost | Cumulative |
|---|---|---|---|
| 1 | 8 stills × Seedream 4.5 | 8 cr | 8 |
| 2 | 5 videos × Seedance 1.5 Pro | 24 cr | 32 |
| Buffer | ~3.2 cr left + 70 cr grant on 2026-06-19 | | 35.2 starting |

### Stills double as posters

Scenes 01, 02, 03, 06, 08 → their hero still serves both as Seedance `start_image` input **and** as the `<video poster="…">` fallback. No separate poster generation.

## 8. Design tokens & visual system

Extend `app/globals.css` `@theme` block.

### Color

```css
/* Surfaces (deeper than current, more contrast for video framing) */
--color-surface-base:     #050505;     /* page bg */
--color-surface-raised:   #0d0d0d;     /* cards/panels */
--color-surface-border:   #1f1f1f;     /* hairlines */
--color-surface-elevated: #161616;     /* hover/focus */

/* Type */
--color-text-primary:     #f5f5f5;
--color-text-secondary:   #a3a3a3;
--color-text-tertiary:    #6b6b6b;
--color-text-inverse:     #050505;

/* Brand — tonal Before/After pair */
--color-ember-500:        #d94a26;     /* Before warm-red accents */
--color-ember-600:        #b53a1c;
--color-amber-500:        #f59e0b;     /* After warm-gold, also primary CTA */
--color-amber-400:        #fbbf24;
--color-amber-300:        #fcd34d;

--color-primary:          var(--color-amber-500);
--color-primary-hover:    var(--color-amber-400);

/* Semantic */
--color-success:          #22c55e;
--color-danger:           #ef4444;
```

The orange→amber refinement matters: current `#f97316` reads SaaS-flat over video. Amber + ember mirror the story's tonal shift without the UI looking like two products.

### Typography

| Use | Family | Source | Weight |
|---|---|---|---|
| Body / UI / captions | DM Sans | already loaded | 400, 500 |
| Editorial headings (inner pages) | Instrument Sans | already loaded | 500, 600 |
| Cinematic scene copy + smash-cut + finale | **Anton** | new — `next/font/google` | 400 |

Adding Anton: ~12 KB, one-time, cached. Required for the condensed-display "TIRED OF A POS THAT CRASHES?" cinematic-trailer typography.

### Motion tokens

```css
--ease-cinema:    cubic-bezier(0.22, 1, 0.36, 1);
--ease-snap:      cubic-bezier(0.6, 0, 0.2, 1);
--duration-fast:  200ms;
--duration-base:  480ms;
--duration-slow:  900ms;
```

### Logo

- `public/logo-mark.svg` — small monogram, ~3 KB, used in nav
- `public/logo-wordmark.svg` — full "RESTROBOMB" wordmark in Anton, ~5 KB, used in footer + finale

Both stroked/filled via `currentColor` — single asset adapts to any surrounding text color, eliminates light/dark variant split.

## 9. `<Nav />` (replaces Navbar.jsx + NavbarV2.jsx)

Single component, behavior shifts per route via prop.

**Desktop layout:**
```
┌──────────────────────────────────────────────────────────────┐
│ [R] RESTROBOMB    Features  Pricing  Compare  Blog   [Demo] │
└──────────────────────────────────────────────────────────────┘
```
- Height: 64px
- Background: `transparent` on home, `bg-surface-base/85 backdrop-blur` on inner pages
- On home: becomes solid after the user scrolls past Scene 01 (~80vh trigger via `useScroll`)
- Features and Compare are dropdowns (pulled from `data/featurePages.js` and `data/competitors.js`)
- [Demo] CTA: filled amber, scrolls to `#finale` on home, opens modal on inner pages

**Mobile:** hamburger → full-height drawer from right. Same links, big tap targets, demo CTA pinned to drawer bottom.

## 10. `<Foot />` (replaces Footer.jsx + FooterV2.jsx)

Single component, two variants via prop.

- `<Foot variant="minimal" />` — used only on home after finale. Single row: wordmark + © 2026 RestroBomb + 3 links (Privacy, Terms, Contact).
- `<Foot variant="full" />` — used on every inner page. Four columns: Product, Compare, Resources, Company. Below: wordmark + copyright.

## 11. Inner pages restyle scope

Mechanical work — no layout changes, no copy changes, no data changes.

| Page(s) | Change |
|---|---|
| `app/pricing/page.js` | Swap Nav/Footer. Audit `Pricing.jsx` + `PricingMinimal.jsx` for hardcoded hex colors → token classes. |
| `app/faq/page.js` | Swap. Audit `FaqSection.jsx`. |
| `app/roi-calculator/page.js` | Swap. `LeadForm.jsx` unchanged. |
| `app/features/[5 slugs]/page.js` | Swap. Data-driven via `FeatureDeepDivePage.jsx`. |
| `app/vs/[3 slugs]/page.js` | Swap. Data-driven via `ComparisonDeepDive.jsx`. |
| `app/blog/page.js`, `app/blog/[slug]/page.js` | Swap. Audit `BlogCard.jsx`, `BlogLayout.jsx`. |
| `app/privacy/page.js`, `app/terms/page.js` | Swap. No audit needed. |

~15 files touched, mostly find/replace. Estimated 1 day for an experienced dev including the hex audit.

## 12. Finale CTA

Single 100vh section after Scene 08. Layout per Section 4 above. Form behavior:

- Two fields only: `name` (min 2 chars), `phone` (regex `/^[6-9]\d{9}$/` after stripping `+91`/`91` prefix)
- Submit: `POST ${NEXT_PUBLIC_API_URL}/public/leads { name, phone, source: 'home_finale' }`
- Prod fallback: `https://app.restrobomb.com/api/v1` when on `restrobomb.com`
- States: idle → submitting (button spinner) → success ("Got it. We'll call within 24 hours. — RestroBomb team") → error (inline red microcopy + retry)
- On success: `dataLayer.push({ event: 'demo_lead_submitted' })` for analytics (no-op if `dataLayer` undefined)

Nav [Demo] CTA on home scrolls to `#finale`. On inner pages it opens a modal containing the same two-field form.

## 13. Performance budget (firm)

| Metric | Target | Notes |
|---|---|---|
| LCP | ≤ 2.5s on slow 3G | Scene 01 hero still + above-fold copy; video is below-LCP-element |
| CLS | ≤ 0.05 | Fixed 150vh sections; explicit video width/height; copy reveals via transform/opacity only |
| INP | ≤ 200ms | Form submit + nav clicks |
| JS bundle (home, first load) | ≤ 180 KB gzipped | Next 16 + React 19 (~80) + Framer Motion 12 (~50) + scrollytelling (~25) + Anton font (~12) + misc (~13) |
| Video transfer (first scene) | ≤ 700 KB WebM | Only Scene 01 eager; rest lazy |
| Total page weight (full scroll-through) | ≤ 8 MB | 5 videos + 8 stills + JS + CSS + fonts |

If any miss target after build, mitigation order: drop video bitrate → drop video resolution to 540p → drop scene count → accept and document. Never drop reduced-motion fallback or hero stills.

## 14. Accessibility

| Concern | Treatment |
|---|---|
| Reduced motion | All 8 scenes degrade to stills, no parallax/Ken Burns/particles, sticky still works |
| Reduced data | Same path as reduced motion (posters only) |
| Keyboard navigation | Page-down works through scrolly; skip-link jumps to finale form |
| Focus management | Nav fully keyboard-traversable; mobile drawer traps focus when open; finale form receives focus via IntersectionObserver when in view |
| Screen readers | Each scene has a visually-hidden `<h2 class="sr-only">` carrying the narrative text. Videos have `aria-hidden="true"` (decorative). Smash-cut cards render as real `<p>`, not images-of-text. |
| Contrast | Copy on video has a 60%-opacity black scrim behind it → 7:1 contrast minimum regardless of frame |
| Autoplay | All videos `muted playsinline loop` — passes every browser's autoplay policy |
| Language | `<html lang="en">`. Hinglish snippets are short flavor phrases; screen-reader English-phonetic readout is acceptable. |

## 15. SEO posture

- Home `<title>` and `<meta description>` kept from current `app/layout.js` (ranks fine — no gambling on a new one mid-revamp)
- Home structured data: keep current `Organization` + `SoftwareApplication`. Add `VideoObject` JSON-LD for the 5 video scenes.
- `sitemap.xml` auto-regenerated at build; URL list unchanged since inner pages stay
- `robots.txt` unchanged
- Single locale (no hreflang needed)
- All scene narrative text renders as real HTML in initial response (via visually-hidden `<h2>`s), so crawlers without JS still see full story copy. Higgsfield videos are enhancement, not content.

## 16. Analytics (new)

Add **Plausible Analytics**:
- Single `<script>` tag in `app/layout.js`
- Tracks: page views, scroll-depth (per scene), `demo_lead_submitted` custom event
- ~1 KB script, cookieless, GDPR-compliant, no consent banner needed
- Chosen over GA4: GA4 needs cookie consent in IN+EU traffic, 50 KB script, opaque dashboards

## 17. Deploy

Zero changes to deploy pipeline:
- `npm run build` in `website/` produces `out/` static export (already configured via `output: 'export'` in `next.config.mjs`)
- Existing Nginx serves `out/` from `restrobomb.com`
- Videos and images in `public/videos/scenes/` and `public/images/scenes/` ride along in the static export
- **Recommended (optional):** put `/videos/scenes/*` and `/images/scenes/*` behind a CDN edge (Cloudflare/CloudFront). Current site doesn't use a CDN; this revamp benefits most from one.
- No backend changes — lead form keeps POSTing to `app.restrobomb.com/api/v1/public/leads`

## 18. Risks & mitigations

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| 1 | Higgsfield generation variance | High | Medium | 2-phase review gates, 3.2-credit buffer, willingness to drop marginal video → still |
| 2 | Hinglish snippets feel cringe to non-Indian viewers | Medium | Low | Short single-line snippets only, never multi-line dialogue; tone down post-launch if needed |
| 3 | Mobile data cost backlash | Medium | Medium | `prefers-reduced-data` honored, performance budget firm, CDN recommended, ~1.5 MB first paint |
| 4 | Scrollytelling stutter on UC/Opera Mini | Low | Low | Reduced-motion path already degrades to stills; can extend to low-end UA strings if testing reveals issues |
| 5 | No A/B test possible (static export can't split traffic) | Certain | Medium | Plausible baseline 1 week pre-swap, compare 2 weeks post-swap. Crude but honest. |
| 6 | 5/3 split locks renders until next credit grant | Certain | Low | Defer any scene-type changes to post-2026-06-19 grant |

## 19. Out of scope (parked)

- "Tap to unmute" film cut with voiceover + music (Phase 2)
- Hindi-language toggle / full i18n (Phase 3, expansion-triggered)
- Animated Lottie product UI inside scenes (current scope uses real product screenshots in stills)
- Live customer testimonial carousel (zero approved quotes today)
- Case-study pages (need actual case data first)
- Newsletter signup (no audience yet)
- Chat/Intercom widget (no support team capacity)

## 20. Definition of done

- [ ] All 8 hero stills generated, reviewed, accepted
- [ ] All 5 videos generated, transcoded to both MP4 and WebM, reviewed, accepted
- [ ] Nav + Foot components built and adopted across home + 15 inner pages
- [ ] Tokens block in `app/globals.css` updated; hex-color audit complete
- [ ] Home page renders the 8-scene scroll + smash-cut + finale, on desktop and mobile
- [ ] Reduced-motion path verified (manual test with macOS Reduce Motion enabled)
- [ ] Form submission verified end-to-end against staging backend
- [ ] Plausible script integrated; `demo_lead_submitted` event fires on success
- [ ] Lighthouse scores: Performance ≥ 85 mobile, ≥ 95 desktop; Accessibility ≥ 95; SEO ≥ 95
- [ ] Build produces clean `out/`; `out/` size ≤ 25 MB (videos + stills + framework + html)
- [ ] Deleted stale components and assets are confirmed gone from final build
