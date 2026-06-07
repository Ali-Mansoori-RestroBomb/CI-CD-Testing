# Restaurant Deep-Dive — Phase 2 (concierge fast-lane name lookup) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.
> **Spec:** `docs/superpowers/specs/2026-06-02-restaurant-deep-dive-design.md`. **Branch:** `feat/restaurant-finder-v0`.

**Goal:** Type a restaurant name under the concierge input → instant typo-tolerant matches → tap → deep-dive page. The concierge chat stays the ONE hero input; name lookup is its fast lane (as-you-type suggestions + known-item routing), NOT a separate search bar. No LLM, no spend — pure index lookup over the existing ~18k catalog.

**Architecture:** (1) A name search index on `finderrestaurants` (**Atlas Search** primary — bundled, typo-tolerant; Mongo `$text`/regex fallback). (2) `GET /finder/search` brain endpoint → ranked name matches. (3) PWA: debounced as-you-type suggestions under the concierge input + a deterministic known-item route on submit.

**Tech:** Python (FastAPI, Motor, Atlas Search `$search` agg) · React (`ConciergeRoute.jsx`) · pytest / vitest.
PYTEST ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest -q -p no:cacheprovider`. PWA: `npm run test:run` / `npm run build`.

> **Scale note:** ~18k docs is tiny for search — even the `$text`/regex fallback is fast. Atlas Search is preferred only for clean fuzzy/autocomplete. The `_id`-only collection now also has `google_placeId` + `finderSlug_idx` (added 2026-06-02).

---

## Task 1: Name search index + `search_restaurants()`

**Files:** Create `sling-agentic-module/src/services/finder/name_search.py`; Create `scripts/ensure_search_index.py` (one-time index setup); Test `tests/test_name_search.py`.

### Step 0: VERIFY (build-time decision)
- Check Atlas Search programmatic createability on the cluster: `db.finderrestaurants.create_search_index(...)` (pymongo ≥4.5) or the Atlas Admin API. `$listSearchIndexes` already works on this cluster (verified 2026-06-02). If `create_search_index` succeeds → **Atlas Search path**. If the tier rejects it → **fallback path** (`$text` index on `name` + a regex prefix). Pick one; the endpoint contract (Task 2) is identical either way.
- READ how other finder services get the DB (`_db()` / `settings.mongodb_uri`) + the doc fields (`finderSlug`, `name`, `area`, `priceBand`, `sources.google.rating`, `sources.google.photoUrls`).

### Step 1: `scripts/ensure_search_index.py` — idempotent index setup (run once, also safe to re-run)
- **Atlas Search path:** create a search index named `finder_name_search` with an `autocomplete` mapping on `name` (+ `string` on `area` for optional display/boost). Example definition:
```python
model = {"name": "finder_name_search", "definition": {"mappings": {"dynamic": False, "fields": {
    "name": [{"type": "autocomplete", "tokenization": "edgeGram", "minGrams": 2, "maxGrams": 15},
             {"type": "string"}],
    "area": {"type": "string"}}}}}
coll.create_search_index(model)   # idempotent: catch "already exists"
```
- **Fallback path:** `coll.create_index([("name", "text")], name="finder_name_text")` (idempotent).
- Print which path was used. (Operational — run once; the run is safe to re-invoke.)

### Step 2: Failing test — `tests/test_name_search.py`
Mock the collection. Assert `search_restaurants(coll, "bastien", limit=8)` returns a list of dicts shaped `{slug, name, area, rating, photoUrl, priceBand}`, ranked, and that an empty/short query (`""`, 1 char) returns `[]` WITHOUT querying. Mock the aggregation/`find` to return raw docs; assert the mapping to the public shape (slug from `finderSlug`, photoUrl from `sources.google.photoUrls[0]`, rating from `sources.google.rating`). Keep the fuzzy behavior itself out of the unit test (that's Atlas's job) — test the QUERY SHAPE + the result mapping + the empty-guard.

### Step 3: Implement `src/services/finder/name_search.py`
```python
async def search_restaurants(coll, q: str, limit: int = 8) -> list[dict]:
    q = (q or "").strip()
    if len(q) < 2:
        return []
    # Atlas Search path:
    pipeline = [
        {"$search": {"index": "finder_name_search",
                     "autocomplete": {"query": q, "path": "name", "fuzzy": {"maxEdits": 1}}}},
        {"$limit": limit},
        {"$project": {"finderSlug": 1, "name": 1, "area": 1, "priceBand": 1,
                      "sources.google.rating": 1, "sources.google.photoUrls": {"$slice": 1}}},
    ]
    docs = await _aggregate(coll, pipeline)   # cursor → list
    # Fallback path (if Atlas Search unavailable): coll.find({"$text": {"$search": q}}, projection).limit(limit)
    return [_to_result(d) for d in docs]

def _to_result(d: dict) -> dict:
    g = (d.get("sources") or {}).get("google") or {}
    photos = g.get("photoUrls") or []
    return {"slug": d.get("finderSlug"), "name": d.get("name"), "area": d.get("area"),
            "rating": g.get("rating"), "photoUrl": photos[0] if photos else None,
            "priceBand": d.get("priceBand")}
```
- Implement whichever path Step 0 verified; keep `_to_result` + the empty-guard identical. Defensive on missing fields. No LLM, no PII.

### Step 4: Run → PASS + `PYTEST tests/ -k "name_search or search" -q --ignore=tests/test_zomato_scrape.py`.
### Step 5: Commit `feat(finder): name search (Atlas Search autocomplete + fuzzy) + index setup (deep-dive P2)`.

---

## Task 2: `GET /finder/search` endpoint

**Files:** Modify `sling-agentic-module/src/routes/finder.py`; Test `tests/test_search_endpoint.py`.

### Step 1: Failing test (FastAPI TestClient, patch `name_search.search_restaurants` to a fake returning 2 results)
- `GET /finder/search?q=bastian` → 200, JSON `{results: [{slug,name,area,rating,photoUrl,priceBand}, ...]}`.
- `GET /finder/search?q=a` (too short) → 200 `{results: []}`.
- `GET /finder/search` (no q) → 200 `{results: []}` (or 422 if you make q required — prefer empty-results for a forgiving search).

### Step 2: Run → FAIL.
### Step 3: Implement (match the real router — `router = APIRouter(prefix="/finder")`):
```python
from src.services.finder import name_search

@router.get("/search")
async def search(q: str = "", limit: int = 8):
    db = _group_db()   # reuse the existing _db() helper (or _db() directly)
    results = await name_search.search_restaurants(db.finderrestaurants, q, limit=min(limit, 20))
    return {"results": results}
```
- Anonymous (no auth — consume, not contribute). Auto-proxied + rate-limited by the existing Node `/finder` catch-all (no Node change). Cap `limit` at 20.

### Step 4: Run → PASS + `-k "search or finder" -q` no regression. Confirm `TestClient(app)` constructs.
### Step 5: Commit `feat(finder): GET /finder/search endpoint (deep-dive P2)`.

---

## Task 3: PWA — as-you-type suggestions under the concierge input

**Files:** Modify `finder-pwa/src/routes/ConciergeRoute.jsx`; maybe a small `finder-pwa/src/components/finder/SearchSuggestions.jsx`; Test extend `ConciergeRoute.test.jsx`.

### Step 0: READ `ConciergeRoute.jsx` — the `const [input, setInput] = useState('')`, the `<input value={input} onChange=...>` (~L109), the `submit`/`sendMessage` (~L48,89), `useFinderAPI` (the `get` helper), `useNavigate`, and the form layout. Match the real styling tokens.

### Step 1: Implement debounced suggestions
- Add `const [suggestions, setSuggestions] = useState([])`. On `input` change, debounce ~180ms → `const { get } = useFinderAPI()`; `get('/search?q=' + encodeURIComponent(input))` → `setSuggestions(res.results || [])` when `input.trim().length >= 2`, else `setSuggestions([])`. Cancel stale requests (track latest query / an abort or a request-id guard) so out-of-order responses don't flash.
- Render a **suggestions dropdown directly under the input** (only when `suggestions.length > 0 && input` and not streaming): each row `{name · area · ★rating}`, tap → `navigate('/r/' + s.slug)` + `track('search_suggestion_tap', { slug: s.slug })` + clear input/suggestions. Use the real chip/list tokens from the file; keep it visually subordinate to the concierge (an affordance under it, not a new screen).
- Hide suggestions when the input is cleared, on blur (with a small delay so a tap registers), or when a message is sent.

### Step 2 (light test): extend `ConciergeRoute.test.jsx` — mock `useFinderAPI.get` to return search results; type ≥2 chars → assert a suggestion row renders; tap → assert `navigate('/r/<slug>')`. Mock the stream/track/router (mirror the existing harness). Keep light.

### Step 3: `npm run test:run` green + `npm run build` clean.
### Step 4: Commit `feat(finder-pwa): as-you-type name suggestions under the concierge input (deep-dive P2)`.

---

## Task 4: PWA — known-item intent routing on submit

**Files:** Modify `finder-pwa/src/routes/ConciergeRoute.jsx`; Test extend `ConciergeRoute.test.jsx`.

**Intent:** when the user *sends* a message that is essentially a restaurant NAME (not a discovery query), jump to the deep-dive instead of a chatty concierge response — DETERMINISTIC, no LLM.

### Step 1: Implement a deterministic known-item check
- Add `isLikelyNameLookup(text, topSuggestion)` (pure helper, e.g. in a small `finder-pwa/src/lib/nameIntent.js` + unit test):
  - true when: the query is short (≤ ~4 words), contains NO discovery/intent words (`near, nearby, best, cheap, good, romantic, date, vibe, place, spot, where, recommend, suggest, hungry, craving, under, budget, open`), AND there is a strong top suggestion whose `name` closely matches the query (e.g. the query is a case-insensitive substring of the suggestion name, or vice-versa).
  - false otherwise (→ normal concierge flow).
- In `submit`: compute `const top = suggestions[0]`. If `isLikelyNameLookup(input, top)` → `navigate('/r/' + top.slug)` + `track('search_known_item', { slug: top.slug })` + clear, and **return early** (do NOT `sendMessage`). Else → `sendMessage(text)` unchanged.
- Conservative: when in doubt, fall through to the concierge (a discovery query must NEVER be hijacked).

### Step 2: Unit test `nameIntent.js`:
```javascript
import { isLikelyNameLookup } from './nameIntent'
const sug = { name: 'Bastian', slug: 'bastian-bandra' }
test('routes a bare name', () => { expect(isLikelyNameLookup('bastian', sug)).toBe(true) })
test('does NOT hijack discovery', () => {
  expect(isLikelyNameLookup('best romantic place in bandra', sug)).toBe(false)
  expect(isLikelyNameLookup('cheap dinner near me', { name: 'Cheap Eats', slug: 'x' })).toBe(false)
})
test('needs a strong match', () => { expect(isLikelyNameLookup('bastian', null)).toBe(false) })
```

### Step 3: `npm run test:run` green + build clean.
### Step 4: Commit `feat(finder-pwa): known-item intent routing — bare restaurant name jumps to the deep-dive (deep-dive P2)`.

---

## Final: Phase 2 verification
- **Brain:** `ensure_search_index` ran (Atlas Search or `$text`); `GET /finder/search?q=bastien` returns Bastian (fuzzy, live check); endpoint tests green.
- **PWA:** type → suggestions appear → tap → `/r/:slug`; bare name send → jumps to the page; a discovery query ("quiet date spot in bandra") still goes to the concierge; build clean.
- **Live:** brain :8080 + node :8000 + `finder-pwa npm run dev` → type "basti" under the concierge → Bastian suggestion → tap → deep-dive. Send "best biryani in bandra" → concierge responds normally (not hijacked).

## Self-review notes
- **No new infra** — Atlas Search is bundled (no ES, no vector DB). At 18k docs the `$text` fallback is fine if the tier blocks programmatic Atlas Search.
- **Concierge stays primary** — suggestions are an affordance UNDER the one hero input; no separate search bar.
- **Discovery must never be hijacked** — `isLikelyNameLookup` is conservative (intent-word denylist + strong-match requirement); when unsure → concierge.
- **No LLM, no spend, no PII** — pure index lookup; `/finder/search` is anonymous (consume, not contribute — consistent with the locked posture).
- Out of scope (future): semantic/vector concierge matching, name+cuisine compound search.
