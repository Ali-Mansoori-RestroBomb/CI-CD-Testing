# B4 Insta-Story Vibe Card — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.
> **Spec:** `docs/superpowers/specs/2026-06-03-insta-vibe-card-b4-design.md`. **App:** `finder-pwa/` only. **Branch:** `feat/restaurant-finder-v0`.

**Goal:** A 9:16 client-canvas share card (place + your vibe tag + QR→deep-dive) → Web Share to Story / PNG download. No backend, $0. Wired into the detail page + the decided-pick moment (group + concierge).

**Tech:** React + Vite · `<canvas>` 2D · `qrcode` (new dep) · vitest. Build `npm run build`; test `npm run test:run`.

> Naming: a `VibeCard.jsx` already exists (the recommendation card). The new files are `lib/storyCard.js` + `components/finder/ShareStorySheet.jsx` — do NOT collide.

---

## Task 1: `lib/storyCard.js` — the canvas renderer

**Files:** Create `finder-pwa/src/lib/storyCard.js`; Test `finder-pwa/src/lib/storyCard.test.js`. Add `qrcode` dep.

### Step 0
- `npm i qrcode` (canvas/dataURL QR). Confirm it lands in package.json.
- READ `src/index.css` (the Bricolage/Geist/JetBrains font names + the canvas color tokens: magenta/acid/cream/cyan/flame — find their hex in `tailwind.config`/css vars to reuse).

### Step 1: Failing test — `src/lib/storyCard.test.js` (pure helpers + a jsdom toBlob smoke)
```javascript
import { describe, it, expect, vi } from 'vitest'
import { vibeOf, wrapLines, VIBE_GRADIENTS } from './storyCard'

describe('storyCard helpers', () => {
  it('maps a tag to one of the 5 vibes (default friends)', () => {
    expect(vibeOf('date night ✨')).toBe('date')
    expect(vibeOf('family lunch')).toBe('family')
    expect(vibeOf('celebration 🎉')).toBe('celebration')
    expect(vibeOf('solo coffee')).toBe('solo')
    expect(vibeOf('random unknown tag')).toBe('friends')   // default
    expect(Object.keys(VIBE_GRADIENTS).sort()).toEqual(['celebration','date','family','friends','solo'])
  })
  it('wraps place name to <=2 lines', () => {
    const lines = wrapLines('A Very Long Restaurant Name That Goes On And On', 18)
    expect(lines.length).toBeLessThanOrEqual(2)
  })
})
```
(Add a `toBlob` smoke ONLY if jsdom's canvas supports it; jsdom's 2D context is limited — if `canvas.getContext('2d')` is null in the test env, SKIP the pixel test and assert the helpers + that `render`/`toBlob` are functions that don't throw on a stubbed canvas/ctx. Don't fight jsdom; unit-test the pure logic, smoke the rest.)

### Step 2: Run → FAIL.

### Step 3: Implement `src/lib/storyCard.js`
- `VIBE_GRADIENTS = { date:[...magenta], friends:[...acid], family:[...cream], solo:[...cyan], celebration:[...flame] }` — each a 2-3 stop gradient (reuse the app's hex tokens).
- `vibeOf(tag) -> 'date'|'friends'|'family'|'solo'|'celebration'` — keyword map (date/romantic/anniversary→date; family/parents/kids→family; celebration/birthday/anniversary-party→celebration; solo/coffee/work→solo; else friends).
- `wrapLines(text, maxChars) -> string[]` (≤2 lines, ellipsis the 2nd if overflow).
- `async loadFonts()` — `await Promise.allSettled([document.fonts.load('700 96px "Bricolage Grotesque"'), document.fonts.load('500 32px Geist')])` (guard `document.fonts`); never throw.
- `loadImage(url) -> Promise<HTMLImageElement|null>` — `new Image(); img.crossOrigin='anonymous'; onload→resolve; onerror→resolve(null)`; resolve(null) on failure (best-effort photo).
- `async render(canvas, opts)` — set 1080×1920; await loadFonts(); draw layers per the spec (photo-or-gradient base → grain → gradient mask → name (wrapLines, Bricolage) → area+★rating → tag pill → QR (via `qrcode.toCanvas`/`toDataURL` for `opts.qrUrl`) → wordmark). Use `VIBE_GRADIENTS[vibeOf(opts.tag)]`.
- `async toBlob(opts) -> Blob` — render to an offscreen canvas; `try { return await new Promise(r=>canvas.toBlob(r,'image/png')) } catch(tainted) { /* re-render gradient-only (opts.photoUrl=null) and export */ }`. The degrade path: if the FIRST export throws (tainted by a cross-origin photo), re-render with no photo and export — guaranteed valid PNG.
- Keep helpers (`vibeOf`, `wrapLines`, `VIBE_GRADIENTS`) exported + pure for the unit tests.

### Step 4: Run → PASS + `npm run build` (the module compiles).
### Step 5: Commit `feat(finder-pwa): storyCard canvas renderer — 9:16 vibe card + QR + taint-safe PNG (B4)`.

---

## Task 2: `ShareStorySheet.jsx` — the share UI

**Files:** Create `finder-pwa/src/components/finder/ShareStorySheet.jsx`; Test `finder-pwa/src/components/finder/ShareStorySheet.test.jsx`.

### Step 0: READ `VibeTagPrompt.jsx` (`TAGS` vocab) + the app's sheet/modal pattern (how other slide-ups are styled) + `lib/track.js`.

### Step 1: Implement `ShareStorySheet({ open, onClose, doc })`
- Props: `doc` = the restaurant (slug/name/area, `google.rating`, `google.photoUrls[0]`, `attributes.ambience`). Derive a default tag from the place's vibe/occasion; allow the user to change it via a chip row (reuse `TAGS`).
- A live `<canvas>` preview (scaled down) — re-`render` on tag change (debounced; rendering is cheap).
- Build `qrUrl = \`${window.location.origin}/r/${doc.slug}\``.
- **[Share to Story]:** `const blob = await storyCard.toBlob({...}); const file = new File([blob],'restrobomb-vibe.png',{type:'image/png'}); if (navigator.canShare?.({files:[file]})) await navigator.share({files:[file], title: doc.name, text: ...}); else { download blob + copy qrUrl to clipboard }`. Fire `track('story_share', {slug, tag, vibe, method})`.
- **[Download]:** always-available PNG download.
- **Do NOT** call any `/finder/feedback` / write a ranking tag — cosmetic only.
- Graceful: if `toBlob` somehow fails entirely, surface a friendly error + the download fallback. Never stuck.

### Step 2: Test (`ShareStorySheet.test.jsx`, light) — mock `storyCard.toBlob` → a fake blob; mock `navigator.share`/`canShare` + `track`. Open with a doc → assert the canvas + chips render; click Share → assert `navigator.share` called with a file (or the download fallback when `canShare` false); assert NO network/feedback call. Mock canvas where needed (jsdom).

### Step 3: `npm run test:run` green + `npm run build` clean.
### Step 4: Commit `feat(finder-pwa): ShareStorySheet — tag picker + live preview + Web Share / PNG (B4)`.

---

## Task 3: wire the 3 entry points + events

**Files:** Modify `routes/RestaurantRoute.jsx`, `routes/GroupRoute.jsx`, `components/finder/ConciergeCard.jsx` (or `routes/ConciergeRoute.jsx`). Test: extend the relevant route tests lightly.

### Step 0: READ each entry file — how state/sheets are opened, the `doc`/pick object shape available at each site (RestaurantRoute has `doc`; GroupRoute decided state has the final-pick card; ConciergeCard has the pick).

### Step 1: Implement
- **RestaurantRoute:** add a "↑ Share to Story" button (near the hero / in the action area) → `setShowShare(true)` → `<ShareStorySheet open doc={doc} onClose=... />`.
- **GroupRoute (decided):** after "Lock it in" / in the decided block, add "📸 Share where we're going" → opens the sheet for the final-pick doc (fetch its card if only a slug — the decided pick already hydrates via PickList; reuse that). Pre-fill the tag from the group `occasion`.
- **ConciergeCard / final pick:** add a small "Share to Story" affordance on the pick card → opens the sheet for that pick.
- Each fires `track('story_share_open', { slug, source: 'detail'|'group'|'concierge' })` on open.
- Reuse ONE `ShareStorySheet`; just feed it the right `doc` + default tag per source.

### Step 2: `npm run test:run` green (don't break existing) + `npm run build` clean. Light assertions that the button renders + opens the sheet at each site (mock ShareStorySheet/storyCard).
### Step 3: Commit `feat(finder-pwa): wire Share-to-Story into detail page + group/concierge decided picks (B4)`.

---

## Final: B4 verification
- `storyCard` renders a valid 1080×1920 PNG for all 5 vibes; tainted/absent photo → valid gradient-only PNG (degrade path); fonts loaded before draw.
- Sheet opens from all 3 entry points; chip changes the gradient live; Share → `navigator.share` (file) or download+clipboard fallback; NO feedback/ranking write.
- `npm run build` clean; `npm run test:run` green; `qrcode` is the only new dep.
- Manual (phone): Share opens the native Story sheet with the PNG; QR scans → `/r/:slug`.

## Self-review notes
- **Taint-safe is the crux** — the export MUST survive a cross-origin photo by degrading to gradient-only. Every share produces a valid PNG.
- **Cosmetic tag ≠ ranking tag** — no `finder_feedback_events` write; keeps sharing login-free + ranking-safe.
- **Fonts must load before canvas draw** — else the card renders in a fallback font.
- Reuse the existing `TAGS` vocab + the app's color tokens; don't reinvent the palette.
- QR → deep-dive `/r/:slug` (the feature we just built) closes the viral loop.
