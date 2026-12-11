# B4 — Insta-Story Vibe Card — Design Spec

> **Status:** approved in brainstorm 2026-06-03. Next: implementation plan → build.
> **Branch:** `feat/restaurant-finder-v0`. **App:** `finder-pwa/` only (no backend). Roadmap: `docs/finder/v0-roadmap.md` §B4.

## Goal
Let a user generate a beautiful 9:16 **share card** for a restaurant + their vibe and post it to their Instagram/WhatsApp Story in one tap. Every share = free distribution. This is the last of the 4 viral Phase-B features (B1 Action Sheet · B2 Concierge · B3 Group Decision · **B4 this**). Client-side only; $0; no new backend.

## Locked decisions (brainstorm)
1. **Entry = BOTH:** a persistent "Share to Story" button on the restaurant detail/deep-dive page **and** an auto-offer at the **decided-pick** moment (group "Lock it in" + concierge final pick).
2. **Personal element = your vibe tag** — a **cosmetic local pick** (choose/confirm a chip from the vibe vocab, pre-filled from the place's dominant vibe / occasion). It is a *label for the card only*, **NOT** a ranking contribution → sharing stays anonymous-friendly, never touches ranking integrity or the login gate.
3. **QR target = the restaurant deep-dive URL** (`<origin>/r/:slug`) → a scanner lands on the place → funnels to install. Ties the viral loop to the deep-dive.
4. **Hero photo is best-effort:** attempt `crossOrigin` load; **if it taints the canvas (export blocked), fall back to a gradient-only card** (still branded + shareable). No new backend; a host-allowlisted image-proxy is a deferred enhancement, not P1.

## Architecture
Pure client-side. One canvas renderer (`lib/storyCard.js`) + one share UI (`components/finder/ShareStorySheet.jsx`) wired into 3 entry points. New dep: `qrcode` (canvas/dataURL QR). No API, no PII, no LLM.

```
entry button → ShareStorySheet (tag picker + live <canvas> preview)
             → storyCard.render(canvas, {slug,name,area,rating,photoUrl,tag,vibe,qrUrl})
             → Web Share API (native Story share) OR download PNG
```

## The card (`lib/storyCard.js`)
`async render(canvas, opts) -> void` (draws) + `async toBlob(opts) -> Blob` (offscreen render → PNG blob). Pure-ish: all inputs passed in, no global state.
- **Canvas:** 1080×1920 (9:16). Render at devicePixelRatio for crispness; export at 1080×1920.
- **Layers (bottom→top):**
  1. Hero photo, cover-fit, darkened — OR gradient base if photo absent/tainted.
  2. Film grain overlay (subtle noise) + a bottom-up vibe **gradient mask** for text legibility.
  3. **Place name** — Bricolage Grotesque, large, wrapped to ≤2 lines.
  4. Area + ★rating (Geist / JetBrains Mono).
  5. **Vibe-tag pill** — rounded chip with the chosen tag (e.g. "date night ✨").
  6. **QR** (bottom-left) → deep-dive URL.
  7. **Restrobomb wordmark** (bottom-right).
- **5 vibe gradient templates** (keyed off the tag/occasion): `date=magenta · friends=acid · family=cream · solo=cyan · celebration=flame`. A `vibeOf(tag)` maps a tag → one of the 5; default `friends`.
- **Font gotcha (must handle):** canvas text uses web fonts only if they're LOADED first. `await document.fonts.load('700 96px "Bricolage Grotesque"')` (+ the others) before drawing; if it rejects, fall back to system serif/sans (don't crash).
- **CORS gotcha (must handle):** load the hero via `new Image(); img.crossOrigin='anonymous'`. Wrap the export in try/catch — if `toBlob`/`toDataURL` throws (tainted), **re-render gradient-only** and export that. Detect-and-degrade, never a broken share.

## Entry points (`components/finder/ShareStorySheet.jsx`)
A slide-up sheet/modal: vibe-tag chip row (pre-selected) + a live canvas preview + **[Share]** (Web Share) / **[Download]** (PNG) buttons.
1. **Detail page** (`routes/RestaurantRoute.jsx`): a "↑ Share to Story" action (in the action sheet / near the hero) → opens `ShareStorySheet` for `doc`.
2. **Group decided** (`routes/GroupRoute.jsx`, the `decided` state with `finalPick`): after "Lock it in", auto-offer "📸 Share where we're going" → opens the sheet for the final pick (tag pre-filled from the group occasion).
3. **Concierge final pick** (`components/finder/ConciergeCard.jsx` / `routes/ConciergeRoute.jsx`): a "Share to Story" affordance on the pick card.
- Reuse the existing vibe vocab from `components/finder/VibeTagPrompt.jsx` (`TAGS`) for the chip picker. **Do NOT** write a `finder_feedback_events` row (this is cosmetic, not a ranking vibe-tag).

## Share (`navigator.share`)
- Build the PNG blob → `navigator.share({ files: [new File([blob],'vibe.png',{type:'image/png'})], title, text })` when `navigator.canShare?.({files})`.
- **Fallback:** trigger a PNG download (`<a download>`), + copy the deep-dive link to clipboard. Never leave the user stuck.
- Fire `track('story_share', { slug, tag, vibe, method })`.

## Out of scope / future
- Server-side image render; host-allowlisted image-proxy for guaranteed photos (deferred).
- Animated/video stories; multi-place collage; per-template A/B.
- Storing the cosmetic tag as a ranking signal (deliberately NOT — keeps it login-free).

## Verification
- **Render:** `storyCard.toBlob({...})` returns a valid PNG ~1080×1920 for each of the 5 vibes; with a tainted/absent photo → still returns a valid (gradient-only) PNG (the degrade path). Unit-test the pure helpers (`vibeOf`, gradient selection, text-wrap) + a jsdom/offscreen-canvas smoke that toBlob doesn't throw on the fallback.
- **UI:** the sheet opens from all 3 entry points; the chip changes the gradient live; Share invokes `navigator.share` (mocked) / download fallback fires; no `finder_feedback_events` write.
- **Build:** `npm run build` clean; `npm run test:run` green; bundle add (`qrcode`) is small.
- **Live (manual):** on a phone, Share → the native Story sheet opens with the PNG; scanning the QR lands on `/r/:slug`.
