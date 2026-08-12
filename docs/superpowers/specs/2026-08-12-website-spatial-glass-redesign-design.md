# Website redesign — Spatial Glass + the Brain

**Date:** 2026-08-12
**Branch:** `feat/website-revamp` (worktree `/Users/dashdub/Documents/SaaS/website`)
**Supersedes the visual layer of:** `2026-07-18-website-revamp-design.md` (the "Handhold-style" light/serif system)
**Status:** design approved in the visual companion, awaiting spec sign-off

---

## 1. Why

The live site sells RestroBomb as billing software with some features attached. The hero is one screenshot in a browser chrome with a phone cropped over it, a blurred ribbon behind, and the headline *"One system to run your entire restaurant."* Petpooja, POSist and DotPe all say a version of that.

What the product actually is, and what nothing in the market matches:

- **An ecosystem.** Counter POS, guest scan-to-order PWA, KDS (now on Android TV), thermal print agents on Windows and Android, Swiggy/Zomato through Dyno, WhatsApp bills and pulse, rider fleet app, multi-branch chain roles — one backend.
- **A brain with hands.** 23 endpoints under `/brain/*`. A LangGraph agent whose coordinator splits multi-domain questions and runs sub-tasks in parallel. Write tools (availability, price, stock, waste, ingredient, offer, announcement) gated by `risk_scorer.py` — MEDIUM auto-approves after 15s, HIGH must be confirmed, a price change over 50% escalates MEDIUM→HIGH. Every write lands in an audit log.
- **`advisor.py`.** Composes live signals into a ranked "what needs you today" list, scored `log1p(₹impact) × urgency × confidence`, written in Hinglish, each item carrying a write-tool and prefilled params — a one-tap fix, not a chart.
- **A night shift.** 2 AM memory prune (`dream.py`), nightly par levels (`par_suggester`), 4 AM mood presets, 6 AM WhatsApp pulse, Monday 8 AM digest, 15-minute complaint escalation and review nudges.

**Positioning the site must carry:** *Every other POS hands you a report. Ours hands you the fix.*

Chotu (voice ordering) is real but unshipped. It stops being an announcement banner and becomes a **mic chip in the header** and a presence inside the Brain section — the voice layer on top of a system that already runs, not the headline promise.

---

## 2. Decisions taken

| Decision | Choice |
|---|---|
| Visual world | **Spatial glass** — live mesh gradient, frosted panels, floating pill nav |
| Hero right-hand object | **The escalator** — advisor cards climbing a 3D staircase |
| Scope | **Entire site** — all 20 routes |
| Card content | **Curated hand-written set**, not a live feed |
| Mobile | **Keep the 3D**, scaled down |

Rejected on the way: Bold Indian Editorial and Kinetic Brutalist (round 3); the drum roll and the spiral helix (rounds 5–6). The brutalist decision-ticker idea survives as a candidate for a lower section, not the hero.

---

## 3. Visual system

Replaces the `--color-paper` / `--color-ink` / Instrument Serif light theme in `app/globals.css`. Both the legacy dark tokens (`--color-surface-*`, used by the old scrollytelling components) and the light revamp tokens get retired as pages migrate; the file ends with one system.

### Surfaces
```
--sp-void:        #090613   /* page base */
--sp-glass:       rgba(255,255,255,.10)
--sp-glass-hi:    rgba(255,255,255,.22)   /* 1px borders */
--sp-glass-inset: rgba(255,255,255,.34)   /* inset 0 1px 0 highlight */
--sp-blur:        24px                     /* + saturate(170%) */
```
Every panel is: `background: --sp-glass`, `backdrop-filter: blur(24px) saturate(170%)`, `border: 1px solid --sp-glass-hi`, `box-shadow: 0 26px 60px -24px rgba(0,0,0,.8), inset 0 1px 0 --sp-glass-inset`. Always pair `-webkit-backdrop-filter`.

### Brand (from `RB_Primary logo.svg`)
```
--rb-ember:  #d35224   /* the "b", the wordmark's second half */
--rb-cream:  #fbf4e2   /* the "r", the wordmark's first half */
--rb-ink:    #111      /* the logo tile */
```
Tagline: **"Your restaurant, thinking ahead."** — already in the logo lockup, and it says the brain positioning in four words. It belongs in the footer and on the Chotu/Brain sections, not competing with the hero h1.

The mesh and accents are anchored to `--rb-ember`, not the invented orange of the prototype. The hero h1 accent gradient becomes `linear-gradient(110deg, #FBF4E2, #F0A64A 38%, #D35224)` — cream into ember, straight off the wordmark.

**Assets in `public/`:**

| File | Contents | Use |
|---|---|---|
| `rb-logo-primary.svg` | Full lockup on the #111 tile, 1080² | Social, schema.org `logo`, anywhere needing the official asset |
| `rb-logo.svg` | Same lockup, tile removed | Large lockup on dark surfaces |
| `rb-mark.svg` | "rb" monogram alone, transparent (`viewBox="462 396 152 124"`) | Header and footer on **dark** surfaces — the whole glass site |
| `rb-mark-tile.svg` | Monogram on a rounded #111 tile | Header on **light** surfaces — only the pages still on the old theme |

The cream half of the monogram disappears on white, which is why the tile variant exists. Once every route is glass, `rb-mark-tile.svg` and the old `logo-mark.svg` / `logo-wordmark.svg` are deleted.

**Open item:** `app/layout.js` declares `/logo-wordmark.svg` as the OpenGraph image at 1200×630. Facebook, WhatsApp and X do not render SVG OG images, so link previews are currently blank. Wave 1 exports a 1200×630 PNG from `rb-logo-primary.svg` and points `openGraph.images` at it.

### The mesh
Four blurred radial orbs on the page base, drifting on 18–26s alternating ease-in-out loops, `filter: blur(84px)`, plus an SVG `feTurbulence` grain layer at 42% opacity. Colours: `#5B3BFF` indigo, `#00C2C7` aqua, `#FF7A3D` ember, `#FF3DAE` magenta.

**Naming rule, learned the hard way:** orb classes are `.orb / .orbA–D`, buttons are `.solid / .ghost`. The prototype shipped a bug where `.sp-b1` was both an orb and a button, so the CTAs inherited `width:660px; border-radius:50%` and crushed the adjacent grid column. Any grid holding a 3D stage uses `grid-template-columns: minmax(0,1fr) minmax(0,1fr)` with `min-width: 0` on children so an oversized child can never squeeze its sibling again.

### Type
Instrument Sans throughout (already loaded via `next/font`). Instrument Serif, Anton and DM Sans are dropped once no component references them.

| Role | Spec |
|---|---|
| Hero h1 | 66px / 1.01 / -0.042em / 600, `linear-gradient(160deg,#fff 28%,rgba(255,255,255,.6))` clipped to text |
| Hero h1 accent | `linear-gradient(110deg,#FBF4E2,#F0A64A 38%,#D35224)` clipped — cream into brand ember |
| Section h2 | 44px / 1.05 / -0.035em / 600 |
| Eyebrow | 12px / .17em tracking / uppercase / 58% white |
| Body | 16px / 1.62 / 70% white |
| Micro | 11.5px / 50% white |
| Devanagari | Tiro Devanagari Hindi, feed headers only (आज क्या करना है) |

### Accent semantics
Urgent `#FFB3B3` on red-tint, Acting `#FFD79B` on amber-tint, Done `#B8FFD9` on green-tint, Info `#C6D5FF` on blue-tint. Primary CTA is white→lilac gradient on dark; secondary is a glass pill.

### Motion
`cubic-bezier(.22,1,.36,1)` for entrances, linear for continuous loops. Orbs 18–26s, escalator 21s, waveform 0.9s, pulse dots 2s. Everything continuous is `animation-play-state: paused` on `:hover` of its container.

---

## 4. Header

One component, `components/site/Nav.jsx`, rewritten. Replaces both the current nav and `AnnouncementBar.jsx` (deleted).

- Floating pill, `margin: 22px auto`, `width: min(1240px, 93%)`, `border-radius: 999px`, glass treatment above. Sticky, and on scroll past 40px it tightens (`padding` 11px→8px, shadow deepens) over 200ms.
- Left: gradient mark (25px, `border-radius: 9px`, ember→magenta) + "RestroBomb" at 17.5px/600/-0.026em.
- Centre: **The Brain · Platform · Chotu · Pricing**. "The Brain" leads — the brain is the differentiator, not a sub-feature. Platform opens a glass mega-panel listing the ecosystem surfaces (POS, QR ordering, KDS, inventory, aggregators, WhatsApp, fleet, chain).
- Right: **brain-awake chip** (pulsing green dot, "Brain awake · 412 today" — see §6 on this number), **Chotu mic chip** (animated 3-bar waveform, "Chotu · soon", links to the Chotu section), **Book a demo** CTA.
- Mobile: chips collapse to icons under 900px; below 720px the links move into a full-height glass sheet sliding from the right, CTA pinned at its base. Focus is trapped in the sheet and returned to the toggle on close.

---

### Footer

`components/site/Footer.jsx` keeps its four link columns and gains, in the brand column: the monogram + wordmark lockup, then the tagline *"Your restaurant, thinking ahead."* in italic at 45% white. The bottom rule splits left/right on desktop and stacks on mobile:

```
© 2026 RestroBomb · Made in Mumbai        A product of Widski Technologies Pvt Ltd
```

The legacy `components/Foot.jsx` (still serving `/privacy`, `/terms`, `/faq`, `/glossary` through `InnerPageLayout`) carries the same attribution in both its `minimal` and `full` variants until those routes migrate in Wave 4, at which point it is deleted.

## 5. Hero

Two columns, `min(1240px, 93%)`, `56px` top margin, `40px` gap, vertically centred.

**Left** — eyebrow "The restaurant brain · 23 skills, always on"; h1 *Every other POS hands you a report. Ours hands you **the fix.***; sub "Ranked by the rupees at stake, written the way your manager would say it — with the button that does it already attached."; CTAs **Book a demo** + **Watch the brain work**; stat row ₹1.2L waste caught / month · 88 dishes auto-86'd · 6:00 am on your WhatsApp.

**Right** — feed header "Aaj kya karna hai / आज क्या करना है — Live · Sip & Kush", then the escalator.

### The escalator — `components/site/AdvisorEscalator.jsx`

Cards climb a staircase receding up and to the left.

- Stage: `height: 430px`, `perspective: 1500px`, `perspective-origin: 60% 45%`, `overflow: hidden`, masked `linear-gradient(120deg, transparent, #000 20%, #000 78%, transparent)`.
- **Treads:** five 230px hairlines at `rotateY(-26deg) rotateX(4deg)`, each with a 66px riser via `::before`, stepped `+170px` right / `−86px` up. These are what make it read as stairs rather than a diagonal conveyor.
- **Cards:** 298×134px, one shared 21s linear keyframe, staggered `animation-delay: -3.5s × index`, so N cards need no duplication and the loop is seamless.
  ```
  0%   translate3d(560px,330px,0)  rotateY(-26deg) rotateX(4deg) scale(1.06)  opacity 0
  9%   opacity 1
  84%  opacity 1
  100% translate3d(-330px,-190px,0) rotateY(-26deg) rotateX(4deg) scale(.8)   opacity 0
  ```
- **Interaction:** hover pauses the whole flight; wheel or drag scrubs `animation-delay` on the stage to step through manually; clicking a card opens a glass detail panel explaining which brain skill produced it and linking to that feature page. Cards are `<button>`s with real focus rings; tab focus pauses the animation.
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` renders a static stack of four cards, no transforms, no orb drift.
- **Mobile (≤720px):** 3D kept, per the decision — but cards drop to 240×118px, the flight shows 3 steps instead of 5, blur drops 24px→14px, saturate 170%→130%, the grain layer is removed, and the orbs stop animating (static positions). This keeps the signature while cutting the compositing cost that backdrop-filter plus 3D transforms imposes on budget Android. Under 380px the stage falls back to the reduced-motion stack.

### Card content — `data/advisorCards.js`

Curated, hand-written, twelve entries. Each: `{ id, severity: 'urgent'|'acting'|'done'|'info', label, amount, text, action, skill, href }`. `skill` names the real orchestrator behind it and `href` points at the feature page, so the hero doubles as navigation. The twelve map one-to-one onto shipped capability — stock-out reorder (`advisor` + `add_ingredient_stock`), auto-86 mid-execution with the 15s ring (`stockMutator` + `risk_scorer`), dead-hour offer already executed (`dead_hour` + `offer_engine`), tomorrow's prep (`prep_predictor`), pricing (`pricing_suggestions`), churn win-back (`churn` + `customer_nudge`), kitchen resequence (`kitchen`), review replies (`review_responder`), menu doctor, par level accepted, complaint escalation, Swiggy item unmapped.

Copy is Hinglish in the same register `advisor.py` already writes ("Paneer khatam — reorder karo, warna 6 dishes ruk jayengi"). The feed header reads **Sample day · Sip & Kush** — not "Live", which the prototype used. The data is illustrative and the label says so.

---

## 6. Honesty constraints

The hero shows numbers. Each needs a source or a change:

- **"Brain awake · 412 today"** — no public endpoint exists for this. **Default: ship "Brain awake" with the pulsing dot and no count.** The counted version is only allowed if `scripts/fetch-stats.mjs` is extended to write a real daily brain-call total into `data/stats.json` at build time. 412 is never hardcoded.
- **₹1.2L waste caught / month, 88 dishes auto-86'd** — invented for the mockup. **Default: replace with the three figures already in `data/stats.json`** (31 outlets live, 6,173 orders processed, 5,478 bills generated). The waste and auto-86 numbers ship only if Sahil supplies a query that substantiates them.
- **6:00 am on your WhatsApp** — accurate; the daily pulse cron runs at 6 AM IST.
- **"23 skills"** — accurate; 23 routes under `/brain/*`.

---

## 7. Site rollout — 20 routes

**Wave 1 — system + homepage + the shared shell.** Tokens in `globals.css`; `Nav`, `Footer`, `Button`, `SectionHeading`, `Reveal`, `StickyDemoBar`, `DemoForm`, `PlanCard`, `SegmentCard`, `Marquee`, `StatCounter`, `FeatureSlider`, `panels.jsx` restyled to glass; `AnnouncementBar`, `GradientWave` and `HeroVisual` deleted; new `AdvisorEscalator`, `MeshBackdrop`, `GlassPanel`, `BrainChip`, `ChotuChip`. The homepage keeps its existing section order — marquee, feature slider, stats, how-it-works, segment fork, pricing anchor, demo form — restyled, not rebuilt.

`SiteNav` and `SiteFooter` are imported by `/`, `/book-demo`, `/for/cafes` and `/for/restaurants`, so converting them half-migrates those three routes the moment the header lands. Wave 1 therefore also converts those page shells, ahead of the boundary originally drawn here. The alternative — a temporary light/glass switch on the shared components — buys nothing and doubles the styling surface.

**Wave 1.5 — the brain sections.** The ecosystem constellation, the night-shift dial and the "it acts" risk-gate demo. These are new components, not restyles, and they are worth writing only once the hero has been judged at real size on real hardware. Own spec section, own plan.

**Wave 2 — commercial pages.** `/pricing` only, now that `/book-demo` and `/for/*` land in Wave 1 — including a glass `PlanCard` with the highlight plan lifted on a stronger shadow.

**Wave 3 — feature pages.** `/features/{qr-ordering,kitchen-display,inventory,ai-engine,analytics}` via `FeatureDeepDivePage`. `/features/ai-engine` becomes the brain's home and inherits the escalator at full width.

**Wave 4 — content and long tail.** `/blog`, `/blog/[slug]`, `/faq`, `/glossary`, `/roi-calculator`, `/vs/{petpooja,posist,dotpe}`, `/privacy`, `/terms`. Prose needs a readable variant: a single wide glass sheet at higher opacity (`.14`) so body text sits at proper contrast, not on the raw mesh.

Rule for every wave: no page ships half-migrated. A route is light or it is glass.

**Each wave is its own implementation plan.** The plan that follows this spec covers **Wave 1 only** — the token system, the shared components, the header and the homepage. Waves 2–4 get their own plans once Wave 1 is on screen and the system has proven itself at real size; committing four waves of detail now would be planning against a design we have only seen in a prototype.

---

## 8. Accessibility and performance

- Body text ≥ 4.5:1 against the glass-over-mesh composite — verified against the *lightest* point of the drifting mesh, not the average. Glass opacity rises to `.14` behind long-form text.
- The mesh sits behind `aria-hidden` decorative divs; nothing in it conveys meaning.
- Escalator cards are focusable buttons; focus pauses motion, `Escape` closes the detail panel.
- Reduced-motion path is a static stack, not merely a slower loop.
- Budgets: LCP ≤ 2.5s on 4G, CLS ≤ 0.05, hero JS ≤ 12KB gzipped. The escalator is CSS-only — no rAF loop, no animation library. `will-change: transform, opacity` on the six cards only; never on the orbs.
- Backdrop-filter is capped at 8 simultaneous blurred surfaces per viewport. Above that Safari and Chrome on mid-range Android both drop frames.

---

## 9. Testing

- `npm test` (node:test) stays green — `lib/lead.js` is untouched.
- New unit test for `data/advisorCards.js`: every card has all required fields, `severity` is in the enum, `href` resolves to a real route.
- Visual check per wave on Chrome, Safari, iOS Safari and one Android device — backdrop-filter and `preserve-3d` are exactly where these diverge.
- Lighthouse on `/` and `/pricing` after each wave against the budgets above.
- Manual: reduced-motion on, keyboard-only pass through the header and the escalator, 320px width.

---

## 10. Out of scope

Copy rewrite beyond the hero and section headings; new photography; the app itself (`client/`, `customer-pwa/`); anything that requires a new server endpoint (including a genuinely live advisor feed — deliberately deferred, see §5); SEO structural changes (`sitemap.js`, `lib/seo/schema.js`, `StructuredData`) beyond keeping them working.

---

## 11. Risks

| Risk | Mitigation |
|---|---|
| Backdrop-filter + 3D on budget Android drops frames | Mobile reductions in §5; hard fallback under 380px; 8-surface cap |
| Dark site reads "developer tool" to a tea-shop owner | Hinglish card copy, rupee numbers and Devanagari headers carry the warmth; `/for/cafes` gets the plainest treatment of any page |
| 20 routes is a long migration; a half-done site looks broken | Wave discipline in §7 — a route is light or glass, never both |
| Unsubstantiated hero numbers | §6 — every figure sourced or replaced before ship |
| Class-name collisions in a large hand-written CSS system | Prototype bug documented in §3; prefixed names, `minmax(0,1fr)` grids |
