# Concierge v2 — Stage 1 (Rich Card) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the concierge's inline recommendation into a rich hero card — real signature dishes, a deterministic "why" line, direct Call/Directions/Zomato action buttons, and 2-3 *meaningfully different* alternates.

**Architecture:** Backend stays the single source of truth — `recommend()` serialises three new real-data fields onto each `RestaurantOut` (`signatureDishes`, `whyLine`, `reason`) via a new pure `card_enrich` module, and reshapes backups with `diverse_alternates`. The `card` SSE event already streams the full payload, so the frontend just renders the richer shape: a redesigned `ConciergeCard` hero with an action row (reusing the finder's `bookingUrls` action logic) plus a lean alternates strip.

**Tech Stack:** Python 3.10 + FastAPI + Pydantic v2 + pytest (Sling); React + Vite + Tailwind + Vitest + @testing-library/react (finder-pwa).

**Spec:** `docs/superpowers/specs/2026-05-31-concierge-v2-design.md`

---

## Conventions for this plan

- **Sling tests** run from `sling-agentic-module/` with the shared venv (this worktree has no local `.venv`):
  ```bash
  cd sling-agentic-module
  PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <path> -q -p no:cacheprovider
  ```
  (Below, `PYTEST` is shorthand for `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest`.)
- **Frontend tests** run from `finder-pwa/` with `npx vitest run <file>`; build check is `npm run build`.
- All edits are on branch `feat/restaurant-finder-v0`. Commit after each task.

---

## File structure

| File | Responsibility | Change |
|---|---|---|
| `sling-agentic-module/src/services/finder/card_enrich.py` | Pure deterministic card helpers (`why_line`, `diverse_alternates`, `_clean_cuisine`) — no LLM, no I/O | **Create** |
| `sling-agentic-module/src/models/finder.py` | Add `signatureDishes`, `whyLine`, `reason` to `RestaurantOut` | Modify |
| `sling-agentic-module/src/services/finder/orchestrator.py` | `_to_out` populates the 3 fields; `recommend` uses `diverse_alternates` for backups | Modify |
| `sling-agentic-module/tests/test_card_enrich.py` | Tests for the pure helpers | **Create** |
| `finder-pwa/src/components/finder/cardActions.js` | Pure `buildCardActions(bookingUrls)` → action button list | **Create** |
| `finder-pwa/src/components/finder/cardActions.test.js` | Tests for `buildCardActions` | **Create** |
| `finder-pwa/src/components/finder/ConciergeCard.jsx` | Hero card redesign (photo, dishes, why, rating, action row) | Modify |
| `finder-pwa/src/components/finder/ConciergeAlternates.jsx` | Lean alternates strip under the hero | **Create** |
| `finder-pwa/src/components/finder/ConciergeCard.test.jsx` | Render tests (dishes/why/actions/alternates) | **Create** |

---

## Task 1: Add card fields to `RestaurantOut`

**Files:**
- Modify: `sling-agentic-module/src/models/finder.py` (the `RestaurantOut` class, ~lines 158-169)
- Test: `sling-agentic-module/tests/test_card_enrich.py` (created here, expanded in Task 2)

- [ ] **Step 1: Write the failing test**

Create `sling-agentic-module/tests/test_card_enrich.py`:
```python
from src.models.finder import RestaurantOut


def test_restaurant_out_has_card_fields_with_defaults():
    r = RestaurantOut(slug="x", name="X", area="Bandra", cuisines=["North Indian"],
                      priceBand="mid")
    assert r.signatureDishes == []
    assert r.whyLine is None
    assert r.reason is None
    r2 = RestaurantOut(slug="y", name="Y", area="Bandra", cuisines=[], priceBand="mid",
                       signatureDishes=["Dal Makhani"], whyLine="known for Dal Makhani",
                       reason="cheaper")
    assert r2.signatureDishes == ["Dal Makhani"]
    assert r2.whyLine == "known for Dal Makhani"
    assert r2.reason == "cheaper"
```

- [ ] **Step 2: Run it, verify it FAILS**

Run: `PYTEST tests/test_card_enrich.py -q -p no:cacheprovider`
Expected: FAIL (`RestaurantOut` has no field `signatureDishes`).

- [ ] **Step 3: Add the fields**

In `sling-agentic-module/src/models/finder.py`, the `RestaurantOut` class currently ends:
```python
    photoUrl: Optional[str] = None
    # v3.2 (2026-05-29) — action-sheet URLs for Phase B1
    bookingUrls: Optional[BookingUrls] = None
```
Add three fields right after `bookingUrls`:
```python
    photoUrl: Optional[str] = None
    # v3.2 (2026-05-29) — action-sheet URLs for Phase B1
    bookingUrls: Optional[BookingUrls] = None
    # Concierge v2 (2026-05-31) — rich-card real-data fields.
    signatureDishes: list[str] = Field(default_factory=list)
    whyLine: Optional[str] = None
    # Set only on alternates: one-word reason this differs from the hero
    # ("cheaper" / "fancier" / a cuisine). None on the hero pick.
    reason: Optional[str] = None
```

- [ ] **Step 4: Run it, verify it PASSES**

Run: `PYTEST tests/test_card_enrich.py -q -p no:cacheprovider`
Expected: PASS (1 passed).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/models/finder.py sling-agentic-module/tests/test_card_enrich.py
git commit -m "feat(concierge-v2): RestaurantOut card fields (signatureDishes/whyLine/reason)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: `card_enrich` helpers — `why_line` + `diverse_alternates`

**Files:**
- Create: `sling-agentic-module/src/services/finder/card_enrich.py`
- Test: `sling-agentic-module/tests/test_card_enrich.py` (append)

- [ ] **Step 1: Write the failing tests** (append to `tests/test_card_enrich.py`)

```python
from src.services.finder.card_enrich import why_line, diverse_alternates, _clean_cuisine


def _doc(slug, price="mid", rating=None, cuisines=None, dishes=None, ambience=None, area="Bandra"):
    return {
        "finderSlug": slug, "name": slug, "area": area, "priceBand": price,
        "cuisines": cuisines or [],
        "sources": {"google": {"rating": rating}},
        "attributes": {"signature_dishes": dishes or [], "ambience": ambience or []},
    }


def test_clean_cuisine_strips_generic_suffix():
    assert _clean_cuisine(["North Indian restaurant"]) == "North Indian"
    assert _clean_cuisine(["Restaurant", "Punjabi restaurant"]) == "Punjabi"
    assert _clean_cuisine([]) == "spot"


def test_why_line_prefers_dish_then_ambience_then_rating_then_price():
    assert why_line(_doc("a", rating=4.3, cuisines=["North Indian restaurant"],
                         dishes=["Dal Makhani"])) == "known for Dal Makhani, 4.3★ in Bandra"
    assert why_line(_doc("b", rating=4.1, cuisines=["Cafe"], ambience=["cozy"])) \
        == "cozy Cafe in Bandra, 4.1★"
    assert why_line(_doc("c", rating=4.0, cuisines=["Bar"])) == "Bar in Bandra, 4.0★"
    assert why_line(_doc("d", cuisines=["Pizza restaurant"])) == "Pizza in Bandra, mid-priced"


def test_why_line_never_asserts_missing_fields():
    # No dishes, no ambience, no rating → must not mention any of them.
    line = why_line(_doc("e", cuisines=["Chinese restaurant"]))
    assert "★" not in line and "known for" not in line


def test_diverse_alternates_picks_differing_axes_and_tags_reason():
    hero = _doc("hero", price="mid", rating=4.2, cuisines=["North Indian restaurant"])
    cands = [
        _doc("cheap", price="value", rating=4.0, cuisines=["North Indian restaurant"]),
        _doc("posh", price="premium", rating=4.6, cuisines=["North Indian restaurant"]),
        _doc("thai", price="mid", rating=4.1, cuisines=["Thai restaurant"]),
        _doc("samey", price="mid", rating=4.1, cuisines=["North Indian restaurant"]),
    ]
    out = diverse_alternates(hero, cands, k=3)
    assert len(out) == 3
    reasons = [c["_alt_reason"] for c in out]
    assert reasons[0] == "cheaper"
    assert reasons[1] == "fancier"
    assert reasons[2] == "Thai"          # different cuisine, suffix stripped


def test_diverse_alternates_falls_back_to_rank_order_when_nothing_differs():
    hero = _doc("hero", price="mid", rating=4.2, cuisines=["North Indian restaurant"])
    cands = [_doc(f"same{i}", price="mid", rating=4.0, cuisines=["North Indian restaurant"])
             for i in range(3)]
    out = diverse_alternates(hero, cands, k=3)
    assert len(out) == 3
    assert all(c["_alt_reason"] == "also good" for c in out)


def test_diverse_alternates_handles_fewer_than_k():
    hero = _doc("hero")
    out = diverse_alternates(hero, [_doc("only", price="value")], k=3)
    assert len(out) == 1
    assert out[0]["_alt_reason"] == "cheaper"
```

- [ ] **Step 2: Run, verify FAIL**

Run: `PYTEST tests/test_card_enrich.py -q -p no:cacheprovider`
Expected: FAIL (cannot import `why_line`).

- [ ] **Step 3: Implement `card_enrich.py`**

Create `sling-agentic-module/src/services/finder/card_enrich.py`:
```python
"""Deterministic card enrichment for the concierge — no LLM, no I/O.

`why_line()` composes a one-line 'why' from real structured fields only (never
asserts a dish/review the doc doesn't have). `diverse_alternates()` selects
backups that differ from the hero on one axis (cheaper / fancier / cuisine) so
the alternates feel meaningful rather than next-in-rank.
"""
import logging

log = logging.getLogger("finder.card_enrich")

_PRICE_TIER = {"value": 0, "mid": 1, "premium": 2}


def _clean_cuisine(cuisines: list[str]) -> str:
    """First usable cuisine label, with the generic Google ' restaurant'
    suffix stripped. Falls back to 'spot'."""
    for c in cuisines or []:
        c = (c or "").strip()
        if not c:
            continue
        label = c[: -len(" restaurant")] if c.lower().endswith(" restaurant") else c
        if label and label.strip().lower() not in ("", "restaurant", "food"):
            return label.strip()
    return "spot"


def why_line(doc: dict) -> str:
    """One-line 'why', composed only from fields the doc actually has."""
    g = (doc.get("sources") or {}).get("google") or {}
    attrs = doc.get("attributes") or {}
    area = doc.get("area") or "Mumbai"
    rating = g.get("rating")
    price = doc.get("priceBand") or "mid"
    cuisine = _clean_cuisine(doc.get("cuisines") or [])
    dishes = [d for d in (attrs.get("signature_dishes") or []) if isinstance(d, str) and d.strip()]
    ambience = [a for a in (attrs.get("ambience") or []) if isinstance(a, str) and a.strip()]
    rating_bit = f", {rating}★" if rating else ""
    if dishes:
        return f"known for {dishes[0]}{rating_bit} in {area}"
    if ambience:
        return f"{ambience[0]} {cuisine} in {area}{rating_bit}"
    if rating:
        return f"{cuisine} in {area}, {rating}★"
    return f"{cuisine} in {area}, {price}-priced"


def diverse_alternates(hero: dict, candidates: list[dict], k: int = 3) -> list[dict]:
    """Pick up to k candidates that each differ from `hero` on one axis,
    tagging `doc['_alt_reason']`. Distinct reasons are preferred. Falls back to
    rank order ('also good') when nothing differs, logging that it did so the
    narrowing isn't silent."""
    hero_tier = _PRICE_TIER.get(hero.get("priceBand"), 1)
    hero_rating = ((hero.get("sources") or {}).get("google") or {}).get("rating") or 0
    hero_cuisines = {c.lower() for c in (hero.get("cuisines") or [])}

    chosen: list[dict] = []
    used: set[str] = set()
    for c in candidates:
        if len(chosen) >= k:
            break
        tier = _PRICE_TIER.get(c.get("priceBand"), 1)
        rating = ((c.get("sources") or {}).get("google") or {}).get("rating") or 0
        cuisines = {x.lower() for x in (c.get("cuisines") or [])}
        reason = None
        if tier < hero_tier:
            reason = "cheaper"
        elif tier > hero_tier and rating >= hero_rating:
            reason = "fancier"
        elif cuisines and not (cuisines & hero_cuisines):
            reason = _clean_cuisine(c.get("cuisines") or [])
        if reason and reason not in used:
            c["_alt_reason"] = reason
            used.add(reason)
            chosen.append(c)

    if len(chosen) < k:
        chosen_ids = {id(x) for x in chosen}
        for c in candidates:
            if len(chosen) >= k:
                break
            if id(c) in chosen_ids:
                continue
            c["_alt_reason"] = "also good"
            chosen.append(c)
            log.info("diverse_alternates fell back to rank order for %s", c.get("finderSlug"))
    return chosen[:k]
```

- [ ] **Step 4: Run, verify PASS**

Run: `PYTEST tests/test_card_enrich.py -q -p no:cacheprovider`
Expected: PASS (all tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/card_enrich.py sling-agentic-module/tests/test_card_enrich.py
git commit -m "feat(concierge-v2): card_enrich helpers (why_line + diverse_alternates)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: Wire enrichment into `recommend`

**Files:**
- Modify: `sling-agentic-module/src/services/finder/orchestrator.py` (`_to_out` ~lines 180-194; `recommend` backups ~line 824)
- Test: `sling-agentic-module/tests/test_card_enrich.py` (append an integration-style test on `_to_out`)

- [ ] **Step 1: Write the failing test** (append)

```python
def test_to_out_populates_dishes_why_and_reason():
    from src.services.finder.orchestrator import _to_out
    doc = {
        "finderSlug": "rasile", "name": "Rasile", "area": "Mira Road",
        "priceBand": "value", "perHeadInr": 400, "cuisines": ["North Indian restaurant"],
        "sources": {"google": {"rating": 4.3, "reviewCount": 210, "photoUrls": ["http://p"]}},
        "attributes": {"signature_dishes": ["Dal Makhani", "Kulcha", "Lassi", "Extra"]},
        "_alt_reason": "cheaper",
    }
    out = _to_out(doc)
    assert out.signatureDishes == ["Dal Makhani", "Kulcha", "Lassi"]  # capped at 3
    assert out.whyLine == "known for Dal Makhani, 4.3★ in Mira Road"
    assert out.reason == "cheaper"
```

- [ ] **Step 2: Run, verify FAIL**

Run: `PYTEST tests/test_card_enrich.py::test_to_out_populates_dishes_why_and_reason -q -p no:cacheprovider`
Expected: FAIL (`signatureDishes` empty / `whyLine` None).

- [ ] **Step 3: Update `_to_out` and `recommend`**

In `orchestrator.py`, add the import near the other finder-service imports at the top of the file (find the existing `from src.services.finder.` imports and add):
```python
from src.services.finder.card_enrich import why_line, diverse_alternates
```

Replace the `_to_out` function (currently lines ~180-194) with:
```python
def _to_out(doc: dict) -> RestaurantOut:
    g = (doc.get("sources") or {}).get("google") or {}
    photo_urls = g.get("photoUrls") or []
    attrs = doc.get("attributes") or {}
    dishes = [d for d in (attrs.get("signature_dishes") or []) if isinstance(d, str) and d.strip()][:3]
    return RestaurantOut(
        slug=doc["finderSlug"],
        name=doc["name"],
        area=doc.get("area", ""),
        cuisines=doc.get("cuisines", []),
        priceBand=doc["priceBand"],
        perHeadInr=doc.get("perHeadInr"),
        rating=g.get("rating"),
        reviewCount=g.get("reviewCount"),
        photoUrl=photo_urls[0] if photo_urls else None,
        bookingUrls=_booking_urls(doc),
        signatureDishes=dishes,
        whyLine=why_line(doc),
        reason=doc.get("_alt_reason"),
    )
```

In `recommend`, replace the backups line (currently `backups = ranked[1:3]`, ~line 824) with:
```python
    backups = diverse_alternates(top, ranked[1:], k=3)
```

- [ ] **Step 4: Run, verify PASS**

Run: `PYTEST tests/test_card_enrich.py -q -p no:cacheprovider`
Expected: PASS (all).

Then run the existing finder suites to confirm no regression:
Run: `PYTEST tests/test_concierge_loop.py tests/test_concierge_tools.py tests/test_scoring.py -q -p no:cacheprovider`
Expected: PASS (the pre-existing `test_ranking_v3.py::test_build_base_filter_area_only` failure is unrelated and out of scope — do NOT run that file).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/orchestrator.py sling-agentic-module/tests/test_card_enrich.py
git commit -m "feat(concierge-v2): serialise dishes/whyLine + diverse alternates in recommend

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: `ConciergeCard` hero redesign + action row

**Files:**
- Create: `finder-pwa/src/components/finder/cardActions.js`
- Create: `finder-pwa/src/components/finder/cardActions.test.js`
- Modify: `finder-pwa/src/components/finder/ConciergeCard.jsx`
- Create: `finder-pwa/src/components/finder/ConciergeCard.test.jsx`

- [ ] **Step 1: Write the failing test for `buildCardActions`**

Create `finder-pwa/src/components/finder/cardActions.test.js`:
```js
import { describe, it, expect } from 'vitest'
import { buildCardActions } from './cardActions'

describe('buildCardActions', () => {
  it('builds call/directions/zomato from bookingUrls and hides null fields', () => {
    const acts = buildCardActions({
      tel: 'tel:0123', directions: 'https://maps', zomato_search: 'https://zomato',
    })
    expect(acts.map(a => a.key)).toEqual(['call', 'dir', 'zomato'])
    expect(acts.find(a => a.key === 'zomato').href).toBe('https://zomato')
  })
  it('prefers direct zomato over search, falls back to google_maps for directions', () => {
    const acts = buildCardActions({ google_maps: 'https://gmap', zomato: 'https://z-direct' })
    expect(acts.find(a => a.key === 'dir').href).toBe('https://gmap')
    expect(acts.find(a => a.key === 'zomato').href).toBe('https://z-direct')
  })
  it('returns [] for empty bookingUrls', () => {
    expect(buildCardActions()).toEqual([])
    expect(buildCardActions({})).toEqual([])
  })
})
```

- [ ] **Step 2: Run, verify FAIL**

Run: `cd finder-pwa && npx vitest run src/components/finder/cardActions.test.js`
Expected: FAIL (`buildCardActions` is not a function).

- [ ] **Step 3: Implement `cardActions.js`**

Create `finder-pwa/src/components/finder/cardActions.js`:
```js
// Pure: turn a bookingUrls object into the card's action-row buttons.
// Mirrors the detail page's action sheet (RestaurantRoute.jsx) but trimmed to
// the three a diner wants inline: Call, Directions, Zomato. Null URLs → hidden.
export function buildCardActions(bk = {}) {
  const out = []
  if (bk.tel) out.push({ key: 'call', ev: 'action_call', href: bk.tel, label: '☎ Call' })
  const dir = bk.directions || bk.google_maps
  if (dir) out.push({ key: 'dir', ev: 'action_directions', href: dir, ext: true, label: '🧭 Directions' })
  const zomato = bk.zomato || bk.zomato_search
  if (zomato) out.push({ key: 'zomato', ev: 'action_zomato', href: zomato, ext: true, label: '🍽 Zomato' })
  return out
}
```

- [ ] **Step 4: Run, verify PASS**

Run: `cd finder-pwa && npx vitest run src/components/finder/cardActions.test.js`
Expected: PASS (3 passed).

- [ ] **Step 5: Rewrite `ConciergeCard.jsx` as the hero**

Replace the entire contents of `finder-pwa/src/components/finder/ConciergeCard.jsx` with:
```jsx
// Rich in-chat hero card. Real data only: rating, signature dishes, a "why"
// line, photo, and a direct action row (Call / Directions / Zomato) from the
// backend's bookingUrls. Name/photo taps through to /r/:slug.
import { useNavigate } from 'react-router-dom'
import { track } from '../../lib/track'
import { buildCardActions } from './cardActions'

export function ConciergeCard({ rec }) {
  const nav = useNavigate()
  const p = rec?.pick
  if (!p) return null

  const openDetail = () => {
    track('concierge_pick', { restaurantId: p.slug, area: p.area })
    nav(`/r/${p.slug}`, { state: { recId: rec.recId } })
  }
  const onAction = (a) => track(a.ev, { restaurantId: p.slug, area: p.area })

  const actions = buildCardActions(p.bookingUrls || {})
  const meta = [p.area, p.cuisines?.slice(0, 2).join(', '), p.perHeadInr ? `~₹${p.perHeadInr}` : null]
    .filter(Boolean).join(' · ')

  return (
    <div className="self-start max-w-[92%] w-full rounded-2xl bg-canvas-700 overflow-hidden"
      style={{ border: '1px solid rgba(124,255,178,0.3)' }}>
      <button onClick={openDetail} className="text-left w-full">
        {p.photoUrl && (
          <img src={p.photoUrl} alt={p.name} loading="lazy"
            className="w-full h-32 object-cover" />
        )}
        <div className="px-4 pt-3">
          <p className="text-cream font-medium leading-tight">{p.name}</p>
          <p className="font-mono text-micro text-cream-dim mt-0.5">{meta}</p>
          {(p.rating != null) && (
            <p className="font-mono text-micro text-cream-dim mt-0.5">
              ⭐ {p.rating}{p.reviewCount ? ` (${p.reviewCount})` : ''}
            </p>
          )}
          {p.signatureDishes?.length > 0 && (
            <p className="text-caption text-cream mt-1">🍽 {p.signatureDishes.join(' · ')}</p>
          )}
          {p.whyLine && <p className="text-caption text-cream-dim mt-1 italic">"{p.whyLine}"</p>}
        </div>
      </button>
      {actions.length > 0 && (
        <div className="flex gap-2 px-4 py-3 flex-wrap">
          {actions.map(a => (
            <a key={a.key} href={a.href} onClick={() => onAction(a)}
              {...(a.ext ? { target: '_blank', rel: 'noreferrer' } : {})}
              className="btn-pill bg-cream text-canvas text-caption px-3 py-1.5">
              {a.label}
            </a>
          ))}
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 6: Write the render test**

Create `finder-pwa/src/components/finder/ConciergeCard.test.jsx`:
```jsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ConciergeCard } from './ConciergeCard'

const rec = {
  recId: 7,
  pick: {
    slug: 'rasile', name: 'Rasile Amritsari Bite', area: 'Mira Road',
    cuisines: ['North Indian'], perHeadInr: 400, rating: 4.3, reviewCount: 210,
    signatureDishes: ['Dal Makhani', 'Kulcha'], whyLine: 'known for Dal Makhani, 4.3★ in Mira Road',
    bookingUrls: { tel: 'tel:0123', directions: 'https://maps', zomato_search: 'https://zomato' },
  },
}

describe('ConciergeCard', () => {
  it('renders name, dishes, why, rating and the action row', () => {
    render(<MemoryRouter><ConciergeCard rec={rec} /></MemoryRouter>)
    expect(screen.getByText('Rasile Amritsari Bite')).toBeInTheDocument()
    expect(screen.getByText(/Dal Makhani · Kulcha/)).toBeInTheDocument()
    expect(screen.getByText(/known for Dal Makhani/)).toBeInTheDocument()
    expect(screen.getByText(/⭐ 4.3 \(210\)/)).toBeInTheDocument()
    expect(screen.getByText('☎ Call').closest('a')).toHaveAttribute('href', 'tel:0123')
    expect(screen.getByText('🍽 Zomato').closest('a')).toHaveAttribute('href', 'https://zomato')
  })

  it('hides action buttons whose URL is missing and renders nothing without a pick', () => {
    const r2 = { recId: 1, pick: { ...rec.pick, bookingUrls: { tel: 'tel:9' } } }
    const { rerender, container } = render(<MemoryRouter><ConciergeCard rec={r2} /></MemoryRouter>)
    expect(screen.getByText('☎ Call')).toBeInTheDocument()
    expect(screen.queryByText('🍽 Zomato')).toBeNull()
    rerender(<MemoryRouter><ConciergeCard rec={{}} /></MemoryRouter>)
    expect(container.querySelector('img,button')).toBeNull()
  })
})
```

Note: `@testing-library/jest-dom` matchers (`toBeInTheDocument`, `toHaveAttribute`) need to be set up. Check `finder-pwa/src/test-setup.js` — if it does NOT already `import '@testing-library/jest-dom'`, add that line at the top of `src/test-setup.js`.

- [ ] **Step 7: Run, verify PASS + build**

Run: `cd finder-pwa && npx vitest run src/components/finder/ConciergeCard.test.jsx src/components/finder/cardActions.test.js`
Expected: PASS (all).
Run: `cd finder-pwa && npm run build`
Expected: build succeeds.

- [ ] **Step 8: Commit**

```bash
git add finder-pwa/src/components/finder/cardActions.js finder-pwa/src/components/finder/cardActions.test.js finder-pwa/src/components/finder/ConciergeCard.jsx finder-pwa/src/components/finder/ConciergeCard.test.jsx finder-pwa/src/test-setup.js
git commit -m "feat(concierge-v2): rich hero card with action row (Call/Directions/Zomato)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Alternates strip

**Files:**
- Create: `finder-pwa/src/components/finder/ConciergeAlternates.jsx`
- Modify: `finder-pwa/src/components/finder/ConciergeCard.jsx` (render the strip under the hero)
- Modify: `finder-pwa/src/components/finder/ConciergeCard.test.jsx` (append a strip test)

- [ ] **Step 1: Write the failing test** (append to `ConciergeCard.test.jsx`)

```jsx
describe('ConciergeCard alternates', () => {
  const withAlts = {
    recId: 7,
    pick: rec.pick,
    backups: [
      { slug: 'kareem', name: "Kareem's", rating: 4.5, reason: 'fancier' },
      { slug: 'urban', name: 'Urban Dhaba', rating: 4.1, reason: 'cheaper' },
    ],
  }
  it('renders up to 3 alternates with their reason and links to /r/:slug', () => {
    render(<MemoryRouter><ConciergeCard rec={withAlts} /></MemoryRouter>)
    expect(screen.getByText(/Kareem's/)).toBeInTheDocument()
    expect(screen.getByText(/fancier/)).toBeInTheDocument()
    expect(screen.getByText(/Urban Dhaba/).closest('a')).toHaveAttribute('href', '/r/urban')
  })
  it('renders no strip when there are no backups', () => {
    render(<MemoryRouter><ConciergeCard rec={{ recId: 1, pick: rec.pick, backups: [] }} /></MemoryRouter>)
    expect(screen.queryByText(/also worth a look/i)).toBeNull()
  })
})
```

- [ ] **Step 2: Run, verify FAIL**

Run: `cd finder-pwa && npx vitest run src/components/finder/ConciergeCard.test.jsx`
Expected: FAIL (Kareem's not found — strip not rendered).

- [ ] **Step 3: Implement `ConciergeAlternates.jsx`**

Create `finder-pwa/src/components/finder/ConciergeAlternates.jsx`:
```jsx
// Lean "also worth a look" strip under the hero card. Each alternate links to
// its detail page; the backend already tagged a one-word `reason`.
import { Link } from 'react-router-dom'
import { track } from '../../lib/track'

export function ConciergeAlternates({ alternates, recId }) {
  const items = (alternates || []).slice(0, 3)
  if (items.length === 0) return null
  return (
    <div className="self-start max-w-[92%] w-full mt-1">
      <p className="font-mono text-micro text-cream-dim mb-1 px-1">also worth a look</p>
      <div className="flex flex-col gap-1">
        {items.map(a => (
          <Link key={a.slug} to={`/r/${a.slug}`} state={{ recId }}
            onClick={() => track('alternative_clicked', { restaurantId: a.slug })}
            className="flex items-center justify-between rounded-xl bg-canvas-700 px-3 py-2 hover:bg-canvas-600 transition">
            <span className="text-caption text-cream">{a.name}</span>
            <span className="font-mono text-micro text-cream-dim">
              {a.rating != null ? `⭐${a.rating}` : ''}{a.reason ? ` · ${a.reason}` : ''}
            </span>
          </Link>
        ))}
      </div>
    </div>
  )
}
```

- [ ] **Step 4: Render the strip from `ConciergeCard`**

Replace the entire contents of `finder-pwa/src/components/finder/ConciergeCard.jsx` with the full version below (Task 4's card, now importing the strip and wrapping the return in a fragment with `<ConciergeAlternates>` appended):
```jsx
// Rich in-chat hero card. Real data only: rating, signature dishes, a "why"
// line, photo, and a direct action row (Call / Directions / Zomato) from the
// backend's bookingUrls. Name/photo taps through to /r/:slug. The alternates
// strip renders beneath the hero.
import { useNavigate } from 'react-router-dom'
import { track } from '../../lib/track'
import { buildCardActions } from './cardActions'
import { ConciergeAlternates } from './ConciergeAlternates'

export function ConciergeCard({ rec }) {
  const nav = useNavigate()
  const p = rec?.pick
  if (!p) return null

  const openDetail = () => {
    track('concierge_pick', { restaurantId: p.slug, area: p.area })
    nav(`/r/${p.slug}`, { state: { recId: rec.recId } })
  }
  const onAction = (a) => track(a.ev, { restaurantId: p.slug, area: p.area })

  const actions = buildCardActions(p.bookingUrls || {})
  const meta = [p.area, p.cuisines?.slice(0, 2).join(', '), p.perHeadInr ? `~₹${p.perHeadInr}` : null]
    .filter(Boolean).join(' · ')

  return (
    <>
      <div className="self-start max-w-[92%] w-full rounded-2xl bg-canvas-700 overflow-hidden"
        style={{ border: '1px solid rgba(124,255,178,0.3)' }}>
        <button onClick={openDetail} className="text-left w-full">
          {p.photoUrl && (
            <img src={p.photoUrl} alt={p.name} loading="lazy"
              className="w-full h-32 object-cover" />
          )}
          <div className="px-4 pt-3">
            <p className="text-cream font-medium leading-tight">{p.name}</p>
            <p className="font-mono text-micro text-cream-dim mt-0.5">{meta}</p>
            {(p.rating != null) && (
              <p className="font-mono text-micro text-cream-dim mt-0.5">
                ⭐ {p.rating}{p.reviewCount ? ` (${p.reviewCount})` : ''}
              </p>
            )}
            {p.signatureDishes?.length > 0 && (
              <p className="text-caption text-cream mt-1">🍽 {p.signatureDishes.join(' · ')}</p>
            )}
            {p.whyLine && <p className="text-caption text-cream-dim mt-1 italic">"{p.whyLine}"</p>}
          </div>
        </button>
        {actions.length > 0 && (
          <div className="flex gap-2 px-4 py-3 flex-wrap">
            {actions.map(a => (
              <a key={a.key} href={a.href} onClick={() => onAction(a)}
                {...(a.ext ? { target: '_blank', rel: 'noreferrer' } : {})}
                className="btn-pill bg-cream text-canvas text-caption px-3 py-1.5">
                {a.label}
              </a>
            ))}
          </div>
        )}
      </div>
      <ConciergeAlternates alternates={rec.backups} recId={rec.recId} />
    </>
  )
}
```

- [ ] **Step 5: Run, verify PASS + build**

Run: `cd finder-pwa && npx vitest run src/components/finder/ConciergeCard.test.jsx`
Expected: PASS (all, including the two alternates tests).
Run: `cd finder-pwa && npm run build`
Expected: build succeeds.

- [ ] **Step 6: Commit**

```bash
git add finder-pwa/src/components/finder/ConciergeAlternates.jsx finder-pwa/src/components/finder/ConciergeCard.jsx finder-pwa/src/components/finder/ConciergeCard.test.jsx
git commit -m "feat(concierge-v2): alternates strip under the hero card

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Manual end-to-end verification

**Files:** none (verification only)

- [ ] **Step 1: Start Sling with the real Anthropic key (key only in `.env`, prod-like)**

```bash
cd sling-agentic-module
pkill -f "uvicorn src.app:app" 2>/dev/null; sleep 1
ENABLE_CRON=false FINDER_LLM_PROVIDER=anthropic FINDER_LLM_MODEL=claude-haiku-4-5-20251001 \
FINDER_LLM_PARSE=always CONCIERGE_MODEL=claude-haiku-4-5-20251001 CONCIERGE_MODEL_SMART=claude-haiku-4-5-20251001 \
nohup /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m uvicorn src.app:app --host 127.0.0.1 --port 8080 > /tmp/sling_v2.log 2>&1 &
sleep 6 && curl -s http://127.0.0.1:8080/finder/healthz
```
Expected: `{"status":"ok","service":"finder"}`

- [ ] **Step 2: Confirm the card payload now carries the new fields**

```bash
curl -sN -X POST http://127.0.0.1:8080/finder/concierge -H "Content-Type: application/json" \
  -H "x-finder-device-id: v2" -d '{"message":"spicy north indian in mira road"}' --max-time 45 \
  | grep '^data: {"pick"' | head -1 \
  | python3 -c "import sys,json; d=json.loads(sys.stdin.read()[6:]); p=d['pick']; print('dishes:',p.get('signatureDishes')); print('whyLine:',p.get('whyLine')); print('alt reasons:',[b.get('reason') for b in d.get('backups',[])])"
```
Expected: non-empty `whyLine`; `signatureDishes` present when the pick has them; `alt reasons` shows differing tags (e.g. `['cheaper', 'fancier', ...]`).

- [ ] **Step 3: Visual check in the PWA** (dev server pointed at Sling)

```bash
cd finder-pwa && FINDER_PROXY_TARGET=http://127.0.0.1:8080 nohup npm run dev > /tmp/finder_pwa_dev.log 2>&1 &
sleep 5
```
Open `http://localhost:5180/chat`, send "spicy north indian in mira road". Confirm: hero card shows photo (if any), dishes, ⭐ rating, a "why" line, and a Call/Directions/Zomato row; an "also worth a look" strip lists alternates with reasons; tapping Directions/Zomato opens the deep link; tapping the name opens `/r/:slug`.

- [ ] **Step 4: Commit a short verification note (optional)** — no code; if anything is off, fix in the relevant task before proceeding to Stage 2.

---

## Done criteria

- Sling card payload includes `signatureDishes`, `whyLine`, and per-alternate `reason`; backups are diversified.
- `ConciergeCard` renders the hero (dishes/why/rating/photo) with a Call/Directions/Zomato action row, and an alternates strip.
- All new pytest + vitest tests pass; `npm run build` succeeds; no regression in `test_concierge_*`/`test_scoring`.
- Manual chat E2E shows the rich card.
