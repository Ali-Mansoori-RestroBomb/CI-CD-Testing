# Finder Photo Re-hosting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Self-host each restaurant's Google photos to Cloudflare R2 and serve permanent CDN URLs, so the Finder PWA stops showing gradient placeholders.

**Architecture:** A Node batch script reuses the existing menu-image R2 upload path (`server/src/services/storage.service.js`). Pure/injectable logic lives in `server/src/services/finderPhotoRehost.js` (unit-tested with `node --test`); the runnable `server/src/scripts/rehostFinderPhotos.js` wires Mongo + R2 + concurrency. A shared Python helper makes all four finder photo serializers prefer the hosted field. Writes are surgical no-clobber (`photoUrlsHosted` + `photosHostedAt` only).

**Tech Stack:** Node 18+ ESM, `node:test`, `@aws-sdk/client-s3` (via existing storage.service), `mongoose`/native Mongo driver, Cloudflare R2; Python FastAPI finder serializers + pytest.

---

## File Structure

**Create:**
- `server/src/services/finderPhotoRehost.js` — pure + injectable logic: `normalizeGooglePhotoUrl`, `r2KeyFor`, `buildHostedSet`, `rehostDoc`. No side effects (no dotenv/mongoose imports), so it's safe to import in tests.
- `server/src/services/finderPhotoRehost.test.js` — `node:test` unit tests for the above.
- `server/src/scripts/rehostFinderPhotos.js` — runnable batch: env + Mongo + storage.service + concurrency + resume + write-back. Guards `main()` with the `import.meta.url` idiom (same as `migrate-printer-types.js`).
- `sling-agentic-module/src/services/finder/photos.py` — `hosted_or_raw_photos(g)` shared helper.
- `sling-agentic-module/tests/test_photos_hosted.py` — pytest for the helper + the four wired sites.

**Modify (Python — prefer hosted photos):**
- `sling-agentic-module/src/services/finder/orchestrator.py:242`
- `sling-agentic-module/src/services/finder/name_search.py:53,65` (projection + read)
- `sling-agentic-module/src/services/finder/restaurant_detail.py:69`
- `sling-agentic-module/src/services/finder/trending.py:242`

**Ops (documented, not code):** R2 bucket CORS rule.

## Conventions

- **Node tests:** `cd server && node --test <file>` (the repo's `test` script is `node --test src/**/*.test.js`).
- **Python tests:** `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <file> -q -p no:cacheprovider`
- **NEVER `git add -A` in this worktree** (shared index). Stage explicit paths only.
- Tasks 1–3, 5, 6 need **no R2 creds** and are fully runnable now. Tasks 4, 7, 8 (live upload/backfill) need R2 creds available to the run (they exist in the production Node env).

---

### Task 1: `normalizeGooglePhotoUrl` (fetch at target size)

**Files:**
- Create: `server/src/services/finderPhotoRehost.js`
- Test: `server/src/services/finderPhotoRehost.test.js`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/finderPhotoRehost.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGooglePhotoUrl } from './finderPhotoRehost.js';

test('replaces an lh3 size token with =w<width>', () => {
  const u = 'https://lh3.googleusercontent.com/p/AF1abcd=s1600-k-no';
  assert.equal(normalizeGooglePhotoUrl(u, 1080), 'https://lh3.googleusercontent.com/p/AF1abcd=w1080');
});

test('appends =w<width> when no size token present', () => {
  const u = 'https://lh3.googleusercontent.com/p/AF1abcd';
  assert.equal(normalizeGooglePhotoUrl(u, 640), 'https://lh3.googleusercontent.com/p/AF1abcd=w640');
});

test('leaves query-style (streetviewpixels) URLs unchanged', () => {
  const u = 'https://streetviewpixels-pa.googleapis.com/v1/thumbnail?cb_client=maps&w=400&h=300';
  assert.equal(normalizeGooglePhotoUrl(u, 1080), u);
});

test('leaves non-google URLs unchanged', () => {
  const u = 'https://example.com/photo.jpg';
  assert.equal(normalizeGooglePhotoUrl(u, 1080), u);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/finderPhotoRehost.test.js`
Expected: FAIL — `Cannot find module './finderPhotoRehost.js'` / `normalizeGooglePhotoUrl is not a function`.

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/finderPhotoRehost.js
//
// Pure, side-effect-free helpers for the finder photo re-host job. No dotenv /
// mongoose / storage imports here so this module is safe to import in unit tests.

/**
 * Google `lh3.googleusercontent.com` photo URLs carry a path-style size token
 * after `=` (e.g. `=s1600-k-no`, `=w800-h600-k-no`). Replace it with `=w<width>`
 * so we fetch at the size we want — no resize library needed. Query-style URLs
 * (streetviewpixels) and non-google URLs are returned unchanged.
 * @param {string} url
 * @param {number} width
 * @returns {string}
 */
export function normalizeGooglePhotoUrl(url, width) {
  if (typeof url !== 'string' || !url) return url;
  if (url.includes('?')) return url;                       // query-style — leave alone
  if (!url.includes('googleusercontent.com')) return url;  // non-google — leave alone
  const eq = url.indexOf('=');
  const base = eq === -1 ? url : url.slice(0, eq);
  return `${base}=w${width}`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/finderPhotoRehost.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add server/src/services/finderPhotoRehost.js server/src/services/finderPhotoRehost.test.js
git commit -m "feat(finder-photos): URL size-normalizer for re-host job"
```

---

### Task 2: `r2KeyFor` + `buildHostedSet` (storage key + no-clobber write)

**Files:**
- Modify: `server/src/services/finderPhotoRehost.js`
- Test: `server/src/services/finderPhotoRehost.test.js`

- [ ] **Step 1: Add failing tests**

```js
// append to server/src/services/finderPhotoRehost.test.js
import { r2KeyFor, buildHostedSet } from './finderPhotoRehost.js';

test('r2KeyFor builds a sanitized object key', () => {
  assert.equal(r2KeyFor('bandra/cafe one', 0), 'finder/photos/bandra-cafe-one/0.jpg');
});

test('buildHostedSet writes ONLY the two hosted fields (no-clobber)', () => {
  const now = new Date('2026-06-05T00:00:00Z');
  const set = buildHostedSet(['https://cdn/x/0.jpg'], now);
  assert.deepEqual(Object.keys(set).sort(), [
    'sources.google.photoUrlsHosted',
    'sources.google.photosHostedAt',
  ]);
  assert.deepEqual(set['sources.google.photoUrlsHosted'], ['https://cdn/x/0.jpg']);
  assert.equal(set['sources.google.photosHostedAt'], now);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/services/finderPhotoRehost.test.js`
Expected: FAIL — `r2KeyFor is not a function`.

- [ ] **Step 3: Implement**

```js
// append to server/src/services/finderPhotoRehost.js

/**
 * Stable, collision-free R2 object key for a place's photo.
 * @param {string} finderSlug @param {number} index @returns {string}
 */
export function r2KeyFor(finderSlug, index) {
  const safe = String(finderSlug).replace(/[^a-zA-Z0-9._-]/g, '-');
  return `finder/photos/${safe}/${index}.jpg`;
}

/**
 * Surgical no-clobber `$set` payload: ONLY the two new hosted fields. Never
 * includes `photoUrls` or any other key, so the original Google URLs survive.
 * @param {string[]} hostedUrls @param {Date} now @returns {object}
 */
export function buildHostedSet(hostedUrls, now) {
  return {
    'sources.google.photoUrlsHosted': hostedUrls,
    'sources.google.photosHostedAt': now,
  };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/services/finderPhotoRehost.test.js`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add server/src/services/finderPhotoRehost.js server/src/services/finderPhotoRehost.test.js
git commit -m "feat(finder-photos): r2KeyFor + no-clobber buildHostedSet"
```

---

### Task 3: `rehostDoc` (download → upload, injectable I/O)

**Files:**
- Modify: `server/src/services/finderPhotoRehost.js`
- Test: `server/src/services/finderPhotoRehost.test.js`

- [ ] **Step 1: Add failing tests**

```js
// append to server/src/services/finderPhotoRehost.test.js
import { rehostDoc } from './finderPhotoRehost.js';

function fakeRes(ok, ct, bytes = 10) {
  return { ok, headers: { get: () => ct }, arrayBuffer: async () => new Uint8Array(bytes).buffer };
}

test('rehostDoc uploads each valid image and returns hosted urls', async () => {
  const doc = { finderSlug: 'x', sources: { google: { photoUrls: ['a', 'b'] } } };
  const puts = [];
  const hosted = await rehostDoc(doc, {
    fetchImpl: async () => fakeRes(true, 'image/jpeg'),
    putImpl: async ({ key }) => { puts.push(key); return `https://cdn/${key}`; },
  });
  assert.deepEqual(hosted, ['https://cdn/finder/photos/x/0.jpg', 'https://cdn/finder/photos/x/1.jpg']);
  assert.deepEqual(puts, ['finder/photos/x/0.jpg', 'finder/photos/x/1.jpg']);
});

test('rehostDoc skips non-image and non-ok responses', async () => {
  const doc = { finderSlug: 'x', sources: { google: { photoUrls: ['ok', 'bad', 'html'] } } };
  const hosted = await rehostDoc(doc, {
    fetchImpl: async (u) => u.startsWith('ok') ? fakeRes(true, 'image/jpeg')
      : u.startsWith('bad') ? fakeRes(false, 'image/jpeg')
      : fakeRes(true, 'text/html'),
    putImpl: async ({ key }) => `https://cdn/${key}`,
  });
  assert.deepEqual(hosted, ['https://cdn/finder/photos/x/0.jpg']);
});

test('rehostDoc returns [] when a doc has no photoUrls', async () => {
  const hosted = await rehostDoc({ finderSlug: 'x', sources: { google: {} } },
    { fetchImpl: async () => fakeRes(true, 'image/jpeg'), putImpl: async () => 'u' });
  assert.deepEqual(hosted, []);
});
```

(Note: `fetchImpl` receives the *normalized* URL; in the skip test we key off the original-prefix because `normalizeGooglePhotoUrl` leaves non-google strings like `'ok'`/`'bad'` unchanged.)

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/services/finderPhotoRehost.test.js`
Expected: FAIL — `rehostDoc is not a function`.

- [ ] **Step 3: Implement**

```js
// append to server/src/services/finderPhotoRehost.js

const MAX_PHOTOS = 5;
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Download up to 5 photos for a doc and upload each to object storage. I/O is
 * injected (`fetchImpl`, `putImpl`) so this is unit-testable without network/R2.
 * Per-photo failures are skipped, not fatal. Hero (index 0) is fetched at w1080,
 * gallery at w640.
 * @param {object} doc - has `finderSlug` and `sources.google.photoUrls`
 * @param {{fetchImpl: Function, putImpl: Function, limit?: number}} io
 * @returns {Promise<string[]>} hosted CDN urls (only successful, in order)
 */
export async function rehostDoc(doc, { fetchImpl, putImpl, limit = MAX_PHOTOS } = {}) {
  const g = (doc && doc.sources && doc.sources.google) || {};
  const urls = (g.photoUrls || []).slice(0, limit);
  const hosted = [];
  for (let i = 0; i < urls.length; i++) {
    const src = normalizeGooglePhotoUrl(urls[i], i === 0 ? 1080 : 640);
    try {
      const res = await fetchImpl(src);
      if (!res || !res.ok) continue;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/')) continue;
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length === 0 || body.length > MAX_BYTES) continue;
      const url = await putImpl({ key: r2KeyFor(doc.finderSlug, i), body, contentType: ct });
      if (url) hosted.push(url);
    } catch {
      // skip this photo; never fail the whole doc
    }
  }
  return hosted;
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/services/finderPhotoRehost.test.js`
Expected: PASS (9 tests).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add server/src/services/finderPhotoRehost.js server/src/services/finderPhotoRehost.test.js
git commit -m "feat(finder-photos): rehostDoc download+upload with injectable I/O"
```

---

### Task 4: Runnable batch script (Mongo + R2 + concurrency + resume)

**Files:**
- Create: `server/src/scripts/rehostFinderPhotos.js`

> Needs R2 creds in the run env. The `--limit 20` smoke run in Step 3 is the integration test.

- [ ] **Step 1: Write the script**

```js
// server/src/scripts/rehostFinderPhotos.js
//
// Re-host finder restaurant photos from Google to our object storage (R2).
// Surgical no-clobber: writes only sources.google.photoUrlsHosted + photosHostedAt.
// Resumable (skips docs already hosted unless --force). Idempotent.
//
//   node src/scripts/rehostFinderPhotos.js --limit 20        # smoke test
//   node src/scripts/rehostFinderPhotos.js --concurrency 8   # full backfill
//
import 'dotenv/config';
import mongoose from 'mongoose';
import { putPublicObject, isR2Active, isDoActive } from '../services/storage.service.js';
import { rehostDoc, buildHostedSet } from '../services/finderPhotoRehost.js';

function parseArgs(argv) {
  const a = { limit: 0, concurrency: 8, force: false, area: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--limit') a.limit = parseInt(argv[++i], 10) || 0;
    else if (argv[i] === '--concurrency') a.concurrency = parseInt(argv[++i], 10) || 8;
    else if (argv[i] === '--force') a.force = true;
    else if (argv[i] === '--area') a.area = argv[++i];
  }
  return a;
}

async function runPool(items, n, worker) {
  let idx = 0;
  const runners = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (idx < items.length) {
      const cur = idx++;
      await worker(items[cur]);
    }
  });
  await Promise.all(runners);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!isR2Active() && !isDoActive()) {
    console.error('No object storage configured (set R2_* or DO_SPACES_*). Aborting.');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGODB_URI);
  const coll = mongoose.connection.db.collection('finderrestaurants');

  const q = { city: 'mumbai', status: 'active', 'sources.google.photoUrls.0': { $exists: true } };
  if (!args.force) q['sources.google.photosHostedAt'] = { $exists: false };
  if (args.area) q.area = args.area;

  const docs = await coll.find(q, {
    projection: { finderSlug: 1, 'sources.google.photoUrls': 1 },
  }).limit(args.limit || 0).toArray();

  console.log(`[rehost] ${docs.length} docs to process (concurrency=${args.concurrency}, force=${args.force})`);
  let okDocs = 0, photos = 0, zeroDocs = 0;

  await runPool(docs, args.concurrency, async (doc) => {
    const hosted = await rehostDoc(doc, { fetchImpl: fetch, putImpl: putPublicObject });
    if (hosted.length) {
      await coll.updateOne({ _id: doc._id }, { $set: buildHostedSet(hosted, new Date()) });
      okDocs++; photos += hosted.length;
    } else {
      zeroDocs++;
    }
    if ((okDocs + zeroDocs) % 200 === 0) console.log(`[rehost] ${okDocs + zeroDocs}/${docs.length} (photos=${photos})`);
  });

  console.log(`[rehost] DONE: ${okDocs} docs hosted, ${photos} photos, ${zeroDocs} docs with 0 successes`);
  await mongoose.disconnect();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
```

- [ ] **Step 2: Lint-load the script (no creds needed — should abort cleanly)**

Run: `cd server && node src/scripts/rehostFinderPhotos.js --limit 1`
Expected (in dev, no R2 creds): prints `No object storage configured ... Aborting.` and exits 1. (Confirms the file parses + imports resolve.)

- [ ] **Step 3: Integration smoke (REQUIRES R2 creds in env)**

Run (with R2_* present): `cd server && node src/scripts/rehostFinderPhotos.js --limit 20`
Expected: `[rehost] 20 docs ...` then `DONE: N docs hosted`. Then verify:
- The CDN URLs return images: pick one doc, `curl -sI "$(node -e '...print a hosted url...')"` → `200` `content-type: image/*`.
- Originals intact: a Mongo check that those 20 docs still have `sources.google.photoUrls` and now also `photoUrlsHosted` + `photosHostedAt`.
- Re-run `--limit 20` → processes 0 (resume gate works).

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add server/src/scripts/rehostFinderPhotos.js
git commit -m "feat(finder-photos): batch re-host script (resumable, no-clobber)"
```

---

### Task 5: Python `hosted_or_raw_photos` helper

**Files:**
- Create: `sling-agentic-module/src/services/finder/photos.py`
- Test: `sling-agentic-module/tests/test_photos_hosted.py`

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_photos_hosted.py
from src.services.finder.photos import hosted_or_raw_photos


def test_prefers_hosted_over_raw():
    g = {"photoUrls": ["raw1", "raw2"], "photoUrlsHosted": ["cdn1"]}
    assert hosted_or_raw_photos(g) == ["cdn1"]


def test_falls_back_to_raw_when_no_hosted():
    g = {"photoUrls": ["raw1", "raw2"]}
    assert hosted_or_raw_photos(g) == ["raw1", "raw2"]


def test_empty_when_neither():
    assert hosted_or_raw_photos({}) == []
    assert hosted_or_raw_photos({"photoUrlsHosted": []}) == []  # empty hosted -> falls through to raw ([])
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_photos_hosted.py -q -p no:cacheprovider`
Expected: FAIL — `ModuleNotFoundError: No module named 'src.services.finder.photos'`.

- [ ] **Step 3: Implement**

```python
# sling-agentic-module/src/services/finder/photos.py
"""Photo source selection for finder serializers.

Prefer self-hosted CDN photos (sources.google.photoUrlsHosted, written by the
Node re-host job) over the original Google URLs, which break in-browser due to
googleusercontent hotlink/referrer behavior. Falls back to the Google URLs when
a doc hasn't been re-hosted yet (degrades gracefully)."""


def hosted_or_raw_photos(g: dict) -> list:
    """g is the `sources.google` sub-dict. Returns the hosted list if non-empty,
    else the raw Google list, else []."""
    return list((g or {}).get("photoUrlsHosted") or (g or {}).get("photoUrls") or [])
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_photos_hosted.py -q -p no:cacheprovider`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add sling-agentic-module/src/services/finder/photos.py sling-agentic-module/tests/test_photos_hosted.py
git commit -m "feat(finder-photos): hosted_or_raw_photos serializer helper"
```

---

### Task 6: Wire the four photo serializers to prefer hosted

**Files:**
- Modify: `sling-agentic-module/src/services/finder/orchestrator.py:242`
- Modify: `sling-agentic-module/src/services/finder/restaurant_detail.py:69`
- Modify: `sling-agentic-module/src/services/finder/trending.py:242`
- Modify: `sling-agentic-module/src/services/finder/name_search.py:53,65` (projection + read)
- Test: `sling-agentic-module/tests/test_photos_hosted.py` (extend)

- [ ] **Step 1: Extend the test (serializers prefer hosted)**

```python
# append to sling-agentic-module/tests/test_photos_hosted.py
from src.services.finder.orchestrator import _to_out


def _doc(google):
    return {
        "finderSlug": "x", "name": "X", "area": "Bandra", "cuisines": [],
        "priceBand": "mid", "perHeadInr": None, "sources": {"google": google},
        "attributes": {},
    }


def test_to_out_uses_hosted_photo_when_present():
    out = _to_out(_doc({"photoUrls": ["raw0"], "photoUrlsHosted": ["https://cdn/0.jpg"]}))
    assert out.photoUrl == "https://cdn/0.jpg"


def test_to_out_falls_back_to_google_photo():
    out = _to_out(_doc({"photoUrls": ["raw0"]}))
    assert out.photoUrl == "raw0"
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_photos_hosted.py -q -p no:cacheprovider`
Expected: FAIL — `test_to_out_uses_hosted_photo_when_present` (returns "raw0").

- [ ] **Step 3: Edit the four serializers**

In `orchestrator.py` add the import near the other finder imports at the top:
```python
from src.services.finder.photos import hosted_or_raw_photos
```
Replace line 242 `    photo_urls = g.get("photoUrls") or []` with:
```python
    photo_urls = hosted_or_raw_photos(g)
```

In `restaurant_detail.py` add the same import at the top, and replace line 69 `    photo_urls: list = g.get("photoUrls") or []` with:
```python
    photo_urls: list = hosted_or_raw_photos(g)
```

In `trending.py` add the same import at the top, and replace line 242 `        photo_urls = g.get("photoUrls") or []` with:
```python
        photo_urls = hosted_or_raw_photos(g)
```

In `name_search.py`: (a) extend the projection at line 53 so the hosted field is fetched —
```python
                "sources.google.photoUrlsHosted": {"$slice": ["$sources.google.photoUrlsHosted", 1]},
                "sources.google.photoUrls": {"$slice": ["$sources.google.photoUrls", 1]},
```
(b) add the import at the top, and replace line 65 `    photos = g.get("photoUrls") or []` with:
```python
    photos = hosted_or_raw_photos(g)
```

- [ ] **Step 4: Run to verify it passes + no regressions**

Run: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_photos_hosted.py tests/test_name_search.py -q -p no:cacheprovider`
Expected: PASS (test_photos_hosted 5 tests; name_search suite still green).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add sling-agentic-module/src/services/finder/orchestrator.py sling-agentic-module/src/services/finder/restaurant_detail.py sling-agentic-module/src/services/finder/trending.py sling-agentic-module/src/services/finder/name_search.py sling-agentic-module/tests/test_photos_hosted.py
git commit -m "feat(finder-photos): all 4 serializers prefer hosted CDN photos"
```

---

### Task 7: R2 bucket CORS (one-time ops)

**Files:** none (Cloudflare dashboard / `wrangler`).

- [ ] **Step 1: Add a CORS rule to the R2 bucket**

So the canvas-based share cards (`finder-pwa/src/lib/storyCard.js` sets `img.crossOrigin='anonymous'`) can read the pixels without tainting, the bucket must return CORS headers. Add (Cloudflare R2 → bucket → Settings → CORS Policy):
```json
[{ "AllowedOrigins": ["https://<finder-pwa-domain>", "http://localhost:5180"],
   "AllowedMethods": ["GET"], "AllowedHeaders": ["*"], "MaxAgeSeconds": 3600 }]
```
Expected: `curl -H 'Origin: http://localhost:5180' -I '<a hosted CDN url>'` returns `access-control-allow-origin`.

---

### Task 8: Live backfill + end-to-end verification (REQUIRES R2 creds)

**Files:** none (run + verify).

- [ ] **Step 1: Run the full backfill**

Run (R2_* in env): `cd server && node src/scripts/rehostFinderPhotos.js --concurrency 8`
Expected: `DONE: ~21800 docs hosted, ~100k photos, <1000 docs with 0 successes`.

- [ ] **Step 2: Verify coverage + no-clobber**

Run a Mongo count: `photoUrlsHosted.0` exists ≈ count that had `photoUrls`; spot-check 5 docs still have their original `photoUrls`.

- [ ] **Step 3: Live render check**

Restart brain, `POST /finder/recommend`, confirm the returned `photoUrl` is an `R2_PUBLIC_URL` link and the card renders a real photo in the PWA (hero + gallery + concierge + deep-dive + vibe card).

- [ ] **Step 4 (no commit — runtime action only).**

---

## Self-Review

**Spec coverage:** re-host script (T1–4) ✓; surgical no-clobber `photoUrlsHosted`/`photosHostedAt` (T2 `buildHostedSet`) ✓; reuse Node R2 path (T4 imports `putPublicObject`) ✓; size via URL param, no `sharp` (T1) ✓; resumable/idempotent (T4 `photosHostedAt` gate) ✓; all serializers prefer hosted — orchestrator, restaurant_detail, trending, name_search (T6, +the spec only named orchestrator/PhotoGallery; T6 closes the gap to all four) ✓; per-photo error skip (T3) ✓; R2 CORS for canvas cards (T7) ✓; deferred 4%/no-photo docs — untouched by the `photoUrls.0 $exists` filter ✓.

**Placeholder scan:** no TBD/TODO; every code step has full code. ✓

**Type consistency:** `normalizeGooglePhotoUrl(url,width)`, `r2KeyFor(slug,index)`, `buildHostedSet(urls,now)`, `rehostDoc(doc,{fetchImpl,putImpl})`, `hosted_or_raw_photos(g)` — names/signatures identical across tasks and tests. Field names `sources.google.photoUrlsHosted` / `photosHostedAt` consistent in T2, T4, T5, T6. ✓
