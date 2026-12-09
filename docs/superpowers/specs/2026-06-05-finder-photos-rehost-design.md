# Finder Photo Re-hosting — Design

**Date:** 2026-06-05
**Status:** Design (pending user review)
**Branch:** `feat/restaurant-finder-v0`

## Problem

Restaurant photos render as gradient placeholders across the Finder PWA ("all images broken"). Investigation showed this is **not** a capture gap or a URL-expiry problem:

- **96% of the catalog has photos.** `sources.google.photoUrls` (up to 5 Google-hosted URLs each) is present on **21,883 / 22,795** active Mumbai docs (~110k URLs total). The earlier "0%" reading checked the wrong field (top-level `photoUrls`).
- **The URLs are alive.** A server-side fetch of 14 sampled URLs (7 most-recent + 7 oldest docs) returned **14/14 `200 image/jpeg`**, including the oldest docs — with and without a `Referer` header. They are `lh3.googleusercontent.com` (and a few `streetviewpixels-pa.googleapis.com`) links, not the short-lived `gps-cs-s` signed variety.
- **The break is browser-side only.** There is no CSP/`img-src` restriction in the PWA, and the API already surfaces `photoUrl` (`orchestrator.py:264`). The `<img>`/CSS-background loads fail in-browser due to Google's **hotlink/referrer behavior** on `googleusercontent` images; the card's `onError` then falls back to the gradient.

**Fix:** copy each photo into our own object storage and serve the permanent CDN URL. Self-hosting removes the referrer/hotlink failure, any future Google URL rotation, and the cross-origin taint on canvas share-cards — all at once.

## Goals / success criteria

- The hero photo (and gallery) renders from **our CDN** on the recommendation card, concierge card, deep-dive hero, backup chips, and vibe/story share card.
- **~all 96%** of docs that have `photoUrls` get self-hosted images (not a fraction).
- **No data loss:** originals (`sources.google.photoUrls`) are never modified; only new fields are written (no-clobber, mirrors `backfill_about`).
- **Scraper-independent:** runs via direct HTTP image fetch (proven working), unaffected by the gosom soft-block.
- **Idempotent + resumable:** safe to re-run; skips already-hosted docs.

## Scope

- **Hero + full gallery** (up to 5 photos per place) → ~110k images across ~21,883 docs.
- **Out of scope (deferred):** the ~4% (914) docs with no `photoUrls` at all → revisit later via Instagram/first-party sources ("see what to do" per product owner). Also out of scope: ongoing auto-refresh (not needed — self-hosted URLs are permanent), and replacing Google as the photo source.

## Approach (chosen)

Reuse the **existing, working Node image-upload infrastructure** — the exact path that already stores menu-item images in Cloudflare R2 — rather than re-plumbing storage in the Python finder pipeline.

Confirmed building blocks (no new deps):
- `server/package.json` already includes `@aws-sdk/client-s3`.
- `server/src/services/storage.service.js` exports `getObjectStorage()` (R2 primary, DO Spaces fallback), `putPublicObject({ key, body, contentType })`, and `buildPublicUrlForKey(key)`. R2 env: `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT`, `R2_BUCKET`, `R2_PUBLIC_URL`, `R2_REGION`.
- **No `sharp`/resize lib needed:** `lh3.googleusercontent.com` URLs accept a size token (`=w1080`), so we fetch each image at the target width and store the bytes as-is. `streetviewpixels` / non-sized URLs are fetched unchanged.

The same MongoDB holds `finderrestaurants`, so the Node script reads/writes it directly.

## Components

### 1. Re-host batch script — `server/src/scripts/rehostFinderPhotos.js` (new)

- **Select:** `finderrestaurants` where `city='mumbai'`, `status='active'`, `sources.google.photoUrls.0` exists, and `sources.google.photosHostedAt` absent (resume skip). Optional `--force`, `--limit`, `--concurrency` (default 8), `--area`.
- **Per doc** (up to 5 photos, in order):
  1. Normalize the URL to a target size — if it carries a Google size token (`=s…`/`=w…-h…`), replace with `=w1080` (hero index 0) or `=w640` (gallery 1–4); otherwise fetch as-is.
  2. `fetch` the bytes server-side (proven working). Validate `content-type` starts with `image/` and size < ~8MB.
  3. `putPublicObject({ key: `finder/photos/${finderSlug}/${i}.jpg`, body, contentType })` → R2 (same call menu images use).
  4. `buildPublicUrlForKey(key)` → permanent CDN URL.
- **Surgical write-back** (no-clobber, dotted `$set`, `upsert:false`): `sources.google.photoUrlsHosted = [cdnUrl…]` (same order, only the photos that succeeded) + `sources.google.photosHostedAt = new Date()`. **Never** touches `sources.google.photoUrls` or any other field.
- **Concurrency:** N docs in flight (simple promise pool); photos within a doc sequential.
- **Resumable/idempotent:** `photosHostedAt` gate; re-run only processes un-hosted docs.

### 2. API preference — `sling-agentic-module/src/services/finder/orchestrator.py` (~242–264)

- Prefer hosted: `photo_urls = g.get("photoUrlsHosted") or g.get("photoUrls") or []`; `photoUrl = photo_urls[0] if photo_urls else None`. Gallery output (consumed by `PhotoGallery.jsx`) uses the same hosted-preferred list. One-line, backward-compatible (falls back to Google URL when a doc isn't hosted yet).

### 3. R2 bucket CORS (one-time ops)

- Add a CORS rule on the R2 bucket allowing `GET` from the PWA origins so the canvas-based share cards (`storyCard.js`/`VibeCard` use `crossOrigin='anonymous'`) don't taint. Public read continues via `R2_PUBLIC_URL`.

### 4. Frontend

- No component change required — `photoUrl` / `photoUrls` already wired; once the API serves CDN URLs they render. Confirm the `R2_PUBLIC_URL` host loads (no CSP exists to update). Galleries (`PhotoGallery.jsx`) automatically use the hosted list via the API.

## Data model

`finderrestaurants.sources.google`:
- `photoUrls: string[]` — **unchanged** (original Google URLs; source of truth for re-hosting).
- `photoUrlsHosted: string[]` — **new**; permanent CDN URLs, same order.
- `photosHostedAt: Date` — **new**; resume/skip marker + audit.

## Error handling

- Per-photo `try/catch`: a failed download/upload skips **that photo only**; the doc still gets the photos that succeeded. If the hero (index 0) fails, the doc simply has no hosted hero and keeps the gradient — no partial corruption.
- A doc that yields zero successful photos is left untouched (no `photosHostedAt`) so a later run retries it.
- Non-image content-type or oversize → skip + count.
- Tally and log: docs processed, photos hosted, photos failed, docs fully/partially/zero hosted.

## Prerequisites

- **R2 credentials available to the run.** R2 is already live in the **production Node env** (menu images use it); it is **not** in the local dev `server/.env` (DO Spaces is commented out, no R2 keys). To run the backfill, either execute with the production env vars or paste `R2_*` into `server/.env` for the run. **No new R2 setup** — it exists.
- R2 bucket CORS rule (above).

## Cost / scale

- **Fetch:** $0 (direct download from Google).
- **Storage:** ~110k images at the fetched size ≈ a few GB → pennies/month on R2 (free tier covers 10GB + free egress).
- **Runtime:** one-time batch, ~1–3 h at concurrency 8.

## Testing

- **Unit:** URL size-token normalization (sized → `=w1080`; unsized passes through); write-back builder asserts only `photoUrlsHosted`/`photosHostedAt` keys are set (no-clobber guard); skip-gate logic.
- **Integration (small `--limit 20` run):** verify R2 objects exist at `finder/photos/<slug>/*.jpg`, the CDN URLs return `200 image/*`, docs gain `photoUrlsHosted` with `photoUrls` untouched, and a re-run skips them.
- **Live:** restart brain, `POST /finder/recommend`, confirm `photoUrl` is a `R2_PUBLIC_URL` link and the card renders the real photo.

## Legal posture

Google Maps photos are user-contributed thumbnails, publicly served. Re-hosting carries low, standard risk at this stage; mitigations are trivial and sufficient for v1: keep light attribution where shown and honor takedown requests. Not a launch blocker. (Longer-term first-party/Instagram photo sourcing is tracked separately.)

## Risks

- **R2 creds not wired into the run environment** → the job no-ops on upload; prerequisite above must be satisfied first.
- **A subset of `streetviewpixels`/odd URLs** may not accept the size token → fetched as-is (acceptable; still self-hosted).
- **Future Google URL rotation** is now irrelevant for hosted docs (the whole point).
