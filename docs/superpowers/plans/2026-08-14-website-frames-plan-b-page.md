# Plan B — the page

**Date:** 2026-08-14
**Status:** Built on `feat/website-revamp`
**Spec:** `docs/superpowers/specs/2026-08-14-website-homepage-real-frames-design.md`
**Follows:** `2026-08-14-website-frames-plan-a-pipeline.md`

Plan A built the capture pipeline and section 2. This is what went on the rest
of the page, and where it departed from the spec — written after the fact,
because the spec said Plan B could not be written until real frames existed to
put in it, and that turned out to be the right call twice over.

## What shipped

Sixteen new frames in four sequences, on top of the five `floor` frames Plan A
produced:

| Sequence | Surface | Frames | Shape |
|---|---|---|---|
| `floor` | Fast POS / SpotMap / KDS | 5 | wide |
| `floor-m` | the same, at phone width | 4 | phone |
| `guest` | customer PWA, table QR | 4 | phone |
| `delivery` | dashboard dispatch + fleet PWA | 4 | phone |
| `kiosk` | customer PWA kiosk route | 4 | tablet |
| `marketing` | Marketing Kit owner UI | 3 | wide |
| `marketing-m` | the same, at phone width | 3 | phone |

Homepage order: hero · logos + stats · counter · table QR · delivery · kiosk ·
brain · Marketing Kit · vs Petpooja · switching · cafes-vs-dine-in · demo form.

Sections 3–6 are one run — the four ways an order arrives.

## Departures from the spec

**The stats band moved up, it did not go.** The spec cut it as "the same three
numbers as the hero". The hero never carried them, so cutting it would have
removed the only proof on the page. They now sit under the logo marquee, in
the second screenful, which is where the research says they are worth the most.

**The brain section has no capture.** The spec's section 6 was "dense
captures" of the twelve brain panels. Those panels only fill with anything
worth photographing when pointed at a real restaurant's data *and* a live model
key, and the request was explicit that this section not go anywhere near live
keys. A mocked dashboard would be the invented UI the spec forbids, so the
section argues in words — the consultant you would otherwise hire, against what
this does — and names the twelve skills that ship today. The frames above it
carry the burden of proving the product is real.

**Marketing Kit is its own section, and the twelve skills fold into the brain.**
The spec numbered them 6 (twelve skills) and 7 (Marketing Kit). Merging the
skill grid into the brain section keeps the count at ten and puts the skill
inventory next to the argument for why it matters.

**No Counter/Dine-in toggle.** The spec's section 3 self-segmented with a
toggle whose labels linked to `/for/cafes` and `/for/restaurants`. Counter and
table-QR became separate sections instead — they are different surfaces with
different frames, not two views of one — so the fork section stays, moved down,
as the doorway to those two pages.

**No "Demo data" marker on the brain or compare sections**, because neither
shows captured data.

## The pipeline changes Plan B forced

**`continues`.** A guest journey is one person on one phone. Capturing each
frame in a fresh context made the app treat frame two as a second device: the
table already had a session, so it offered to join it rather than showing the
menu. A shot can now declare `continues`, keeping the previous shot's page and
running only its own step's actions. Fresh shots wait for their route then act;
continuing shots act then wait for the screen they summoned.

**Sequence filtering.** `npm run capture -- guest kiosk` re-takes a subset;
`npm run frames` merges into the manifest rather than rewriting it, and records
the source commit per frame. Re-taking one sequence should not mean resetting
state that was already right.

**`label:` selectors.** The kiosk labels a dish card `Add Pancakes, ₹220` and
its plus button `Add Pancakes`; a substring match opened the sheet when the
shot meant to drop the dish in the cart.

**`seed-marketing.js`.** The Marketing Kit renders zeros on a tenant that has
never marketed, which photographs as an unused feature. Its audience counts
are not a customer count — they join `MarketingScan` and `MarketingReview` to
`WhatsappOptIn` by phone, so opting customers in alone leaves them empty.

## Corrections shipped

- `data/site.js` said **"Plans from ₹649/month"**. `config/plans.js` says the
  POS floor is ₹999/mo and the entry tier is the ₹1,500/year Marketing Kit;
  `data/pricing.js` and `/vs/petpooja` already said ₹999. Corrected, with a
  test — a public price 35% under the real one is the expensive kind of stale
  copy.
- `public/screens/` and `public/screenshots/` **deleted**. Real Sip & Kush
  captures carrying an owner's email and a customer's full name, rendered by
  nothing, one `<img>` away from public.
- `sitemap-videos.xml` **deleted** with its robots.txt line — it advertised
  eight scene MP4s no page embeds. `sitemap-images.xml` now builds from the
  frame manifest, so it declares what the page renders and cannot drift.
- The hero's "watch the brain work" button pointed at `#features`, a section
  this work removed. Now `#brain`, with a test that walks every in-page anchor.

## Measured

Production export, capture stack stopped, five cold runs at 1440×900:

- **LCP** median 120ms, worst 288ms. **CLS** 0.0000 across all five.
- First load **717KB**, of which **106KB** images.
- Frames on disk total **576KB** against the spec's 900KB budget.

LCP is measured over localhost, so it is a floor rather than a field number —
it says the page has no rendering problem, not what a phone on 4G will see.

The first-load figure needed work: `loading="lazy"` alone pulled **489KB**,
nearly every frame on a 9,000px page, because Chrome's lazy-load margin is
generous on a fast connection. `FrameSequence` now keeps only the first frame
of a sequence in the DOM until an `IntersectionObserver` says the section has
been reached.

## Tests

30 pass. The new ones (`lib/homepage.test.js`) hold the page to:

- every sequence it renders has frames and a declared journey
- every section the rail lists exists
- every in-page anchor resolves — the Wave 1 dead-anchor bug, now guarded
- no ₹649
- twelve brain skills, uniquely named
- nothing references the deleted PII directories

## The mobile pass

**Phone twins, not crops.** A 1600px capture scaled into a 360px column renders
its text at about five pixels. Cropping to the hotspot would have been cheap,
but it means showing a piece of a screen while the caption claims it is the
screen. The owner dashboard turns out to have a real phone layout — bottom nav,
cards, a slide-up cart sheet, and a delivery lane with Assign rider on it — so
`floor` and `marketing` have `-m` twins captured at 390×844. `FrameSequence`
takes a `mobileSequence` and swaps below 720px. The swap is client-side:
rendering both sets would double the DOM, and CSS cannot pick between two
aspect ratios without the container jumping. Safe here because every sequence
is below the fold and holds its frames back until scrolled to anyway.

**The delivery section shows no guest screens at all.** It first opened on the
delivery menu — the table-QR menu with one word changed — so two consecutive
sections led with the same picture. Trimming it to the cart and the
confirmation was not enough: those are the same PWA screens too, in the same
chrome, and they still read as a repeat. So the sequence now starts *after*
the order has arrived and shows only the half that is yours — your lane, your
rider, your app — with the copy saying plainly that the ordering half is the
same menu as the table QR. Four frames, two apps, none of them the guest's.

That leaves the section needing an unassigned delivery order to photograph,
which the guest frames used to create as a side effect. The reset in
README.md now seeds one.

**Two overflow bugs, one cause.** The page was 536px wide on a 390px phone.
A grid item's default `min-width` is `auto` — its content's min-content width —
so the comparison table's `min-w-[520px]` sized its track at 520 and pushed the
document out. The stats band did the same with three columns of 36px numerals.
Both fixed with `min-w-0` plus a smaller phone type scale.

The symptom is why it survived a visual review: Chrome shrink-to-fits an
overflowing page, so it reads as "the fonts look small on mobile" rather than
as an overflow, and `scrollWidth === innerWidth` reports a clean bill of health
because `innerWidth` grew to match. `npm run check:mobile` measures against the
declared width at 360/390/430 and ignores anything an ancestor clips.

## Measured

| | LCP median | CLS | first load | full scroll |
|---|---|---|---|---|
| Desktop 1440 | 120ms | 0.0000 | 708KB (97KB images) | — |
| Phone 390 | 112ms | 0.0000 | — | 1274KB (522KB images) |

Frames on disk total 789KB, but no viewport loads all of them: desktop pulls
602KB of frames and mobile 486KB, each inside the 900KB budget. The budget test
now checks the two sets separately rather than summing them.

## Found in the product, not fixed here

The Fast POS keyboard-shortcut bar (`1–9 add / search T takeaway H hold Enter
punch`) renders on phones, where it is useless and eats ~46px. It carries
`max-md:hidden`, `md` does not match at 390px, and computed style is still
`display: flex` — so the rule is not being generated. The client's
`tailwind.config.js` extends `screens` with two `raw` queries (`rail-v`,
`rail-h`), which is the first thing to check. It is in `client/`, on another
branch, so it is reported rather than changed; once fixed, `npm run capture --
floor-m` re-takes those frames without it.

## Still open

- **Field LCP.** Needs a real device on a real network, not localhost.
- **`/pricing`, `/features/*`, `/vs/*`** are still on the legacy theme
  (Waves 2–4), and `/pricing` now disagrees with nothing but is the last place
  the old visual system shows on a converted path.
- **The kiosk sequence has no phone twin.** A kiosk is a tablet whoever is
  reading about it, so it is shown at tablet aspect on both.
