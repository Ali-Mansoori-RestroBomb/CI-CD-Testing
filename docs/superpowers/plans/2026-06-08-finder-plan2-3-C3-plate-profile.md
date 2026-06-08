# Finder Plan 2/3-C3 — Remembered Plate Profile (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A device-scoped "Plate" profile — the diner sets dietary (veg/Jain/vegan…) + allergens once, it's remembered and **auto-applied to every search**, and editable in `/me`. Plus render the existing `confirmDietary`/`allergenConfirm` captions on the cards.

**Architecture:** Backend — `RecommendRequest` accepts `dietary`/`avoidAllergens`; `recommend()` merges them into the parsed `StructuredQuery` (so the gate fires even when the text didn't mention diet). Frontend — `finderStorage` persists `finder_plate`; `useRecommend` injects it; a `PlateEditor` in `/me` edits it; the cards render the safety captions. Behind `FINDER_RANKING_V2` for the gate behavior (the request fields are harmless on v1).

**Tech Stack:** Python 3.11 (brain), React 18 + Vite + Vitest (finder-pwa, **Node 22**).

**Spec:** `…/2026-06-08-finder-plan2-3-tagging-retrieval-dietary-design.md` (§5 Plate profile). Builds on Plan C/C2 (`dietary_strict`, `avoid_allergens`, `confirmDietary`, `allergenConfirm`).

**Scope note:** the `/recommend` path is wired end-to-end here. Concierge (`/finder/concierge`) *request* can carry the fields too, but applying diet inside the concierge tool loop is **Plan 6** (concierge rework) — so this plan injects the profile into `/recommend` only; the card captions still render on `ConciergeCard` (they come from the recommend-shaped pick).

---

## File Structure
- Brain: `src/models/finder.py` (RecommendRequest fields), `src/services/finder/orchestrator.py` (merge).
- PWA: `src/storage/finderStorage.js` (plate get/set), `src/hooks/useRecommend.js` (inject), `src/components/finder/PlateEditor.jsx` (new), `src/routes/MeRoute.jsx` (slot it in), `src/components/finder/RecommendationCard.jsx` + `ConciergeCard.jsx` (captions).
- Tests: `tests/test_plate_merge.py` (brain, pytest), `finder-pwa/src/storage/finderStorage.plate.test.js` (vitest).

**Brain test env:** `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <path> -v` (from `sling-agentic-module/`).
**PWA test env (CONTROLLER will set up `node_modules` first):** from `finder-pwa/`, with Node 22 on PATH: `PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npx vitest run <path>`.

---

## Task 1 (BACKEND): RecommendRequest fields + merge into the parsed query

**Files:**
- Modify: `src/models/finder.py`
- Modify: `src/services/finder/orchestrator.py`
- Test: `tests/test_plate_merge.py`

- [ ] **Step 1: Write the failing test**

Create `tests/test_plate_merge.py`:

```python
from src.services.finder.orchestrator import _merge_plate
from src.models.finder import StructuredQuery, RecommendRequest


def test_merge_adds_profile_dietary_and_allergens():
    q = StructuredQuery(raw="biryani in bandra", dietary_strict=["pure_veg"], avoid_allergens=[])
    req = RecommendRequest(rawQuery="biryani in bandra", dietary=["jain_available"], avoidAllergens=["nuts"])
    _merge_plate(q, req)
    assert set(q.dietary_strict) == {"pure_veg", "jain_available"}  # union, de-duped
    assert q.avoid_allergens == ["nuts"]


def test_merge_noop_without_profile():
    q = StructuredQuery(raw="x", dietary_strict=["pure_veg"])
    req = RecommendRequest(rawQuery="x")
    _merge_plate(q, req)
    assert q.dietary_strict == ["pure_veg"] and q.avoid_allergens == []
```

- [ ] **Step 2: Run to verify it fails**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_plate_merge.py -v`
Expected: FAIL — `RecommendRequest` has no `dietary` field / `_merge_plate` missing.

- [ ] **Step 3a: Add request fields** — in `src/models/finder.py`, in `RecommendRequest` (after `sessionId`):

```python
    # Plan C3 — remembered Plate profile, injected by the PWA so dietary/allergen
    # prefs apply on EVERY search even when the query text didn't mention them.
    dietary: list[str] = Field(default_factory=list)
    avoidAllergens: list[str] = Field(default_factory=list)
```

- [ ] **Step 3b: Add the merge** — in `src/services/finder/orchestrator.py`, add the helper (module level, near `recommend`):

```python
def _merge_plate(q: StructuredQuery, req: RecommendRequest) -> None:
    """Union the device's remembered Plate profile (dietary + allergens) into the
    parsed query, so the gate applies them even when the text didn't say them."""
    if getattr(req, "dietary", None):
        q.dietary_strict = list(dict.fromkeys([*q.dietary_strict, *req.dietary]))
    if getattr(req, "avoidAllergens", None):
        q.avoid_allergens = list(dict.fromkeys([*q.avoid_allergens, *req.avoidAllergens]))
```

Then call it in `recommend()` immediately AFTER the parse (`q = await asyncio.to_thread(understand, req.rawQuery, no_llm)`):

```python
    _merge_plate(q, req)
```

- [ ] **Step 4: Run to verify it passes**

Run: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_plate_merge.py tests/test_ranking_orchestrator_flag.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/models/finder.py src/services/finder/orchestrator.py tests/test_plate_merge.py
git commit -m "feat(finder): recommend merges the remembered Plate profile (dietary+allergens) into the query"
```

---

## Task 2 (PWA): `finderStorage` plate get/set

**Files:**
- Modify: `finder-pwa/src/storage/finderStorage.js`
- Test: `finder-pwa/src/storage/finderStorage.plate.test.js`

- [ ] **Step 1: Write the failing test**

Create `finder-pwa/src/storage/finderStorage.plate.test.js`:

```js
import { describe, it, expect, beforeEach } from 'vitest'
import { finderStorage } from './finderStorage'

describe('plate profile', () => {
  beforeEach(() => localStorage.clear())

  it('round-trips a plate profile', () => {
    expect(finderStorage.getPlate()).toBeNull()
    finderStorage.setPlate({ dietary: ['pure_veg'], avoidAllergens: ['nuts'] })
    expect(finderStorage.getPlate()).toEqual({ dietary: ['pure_veg'], avoidAllergens: ['nuts'] })
  })

  it('clear() wipes the plate', () => {
    finderStorage.setPlate({ dietary: ['jain_available'], avoidAllergens: [] })
    finderStorage.clear()
    expect(finderStorage.getPlate()).toBeNull()
  })
})
```

- [ ] **Step 2: Run to verify it fails**

Run (from `finder-pwa/`): `PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npx vitest run src/storage/finderStorage.plate.test.js`
Expected: FAIL — `getPlate`/`setPlate` not defined.

- [ ] **Step 3: Implement** — in `finder-pwa/src/storage/finderStorage.js`:

Add the key constant near the others: `const KEY_PLATE = 'finder_plate'`.
Add two methods inside the `finderStorage` object (next to `getScore`/`setScore`):

```js
  getPlate: () => {
    try { return JSON.parse(localStorage.getItem(KEY_PLATE) || 'null') } catch { return null }
  },
  setPlate: (p) => {
    try { localStorage.setItem(KEY_PLATE, JSON.stringify(p)) } catch { /* quota/SSR */ }
  },
```

Add `KEY_PLATE` to the array iterated by `clear()`.

- [ ] **Step 4: Run to verify it passes**

Run: `PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npx vitest run src/storage/finderStorage.plate.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/storage/finderStorage.js src/storage/finderStorage.plate.test.js
git commit -m "feat(finder-pwa): finderStorage plate profile (get/set/clear)"
```

---

## Task 3 (PWA): inject the plate into /recommend

**Files:**
- Modify: `finder-pwa/src/hooks/useRecommend.js`

- [ ] **Step 1: Implement** — in `useRecommend.js`, find the `await api.post('/recommend', { rawQuery: q, context: ..., sessionId: ... })` call. Read the plate and spread the non-empty fields into the body:

```js
    const plate = finderStorage.getPlate()
    await api.post('/recommend', {
      rawQuery: q,
      context: contextOverride || { area: state.draft.area || undefined },
      sessionId: finderStorage.getSessionId(),
      ...(plate?.dietary?.length ? { dietary: plate.dietary } : {}),
      ...(plate?.avoidAllergens?.length ? { avoidAllergens: plate.avoidAllergens } : {}),
    })
```
Ensure `finderStorage` is imported (it already is — used for `getSessionId`).

- [ ] **Step 2: Verify the bundle builds** (no dedicated unit test for the body shape):

Run (from `finder-pwa/`): `PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npx vitest run` (the full PWA suite must stay green) then `… npx vite build` (must succeed).

- [ ] **Step 3: Commit**

```bash
git add src/hooks/useRecommend.js
git commit -m "feat(finder-pwa): inject the Plate profile into /recommend"
```

---

## Task 4 (PWA): `PlateEditor` + slot into `/me`

**Files:**
- Create: `finder-pwa/src/components/finder/PlateEditor.jsx`
- Modify: `finder-pwa/src/routes/MeRoute.jsx`

- [ ] **Step 1: Create the component** — `finder-pwa/src/components/finder/PlateEditor.jsx`:

```jsx
import { useState } from 'react'
import { finderStorage } from '../../storage/finderStorage'

// brain dietary_strict + allergen vocab (value = the exact token the brain expects)
const DIETARY = [
  ['pure_veg', '🥦 Pure Veg'], ['jain_available', '🙏 Jain'],
  ['vegan_options', '🌱 Vegan'], ['halal_certified', '☪︎ Halal'],
  ['no_onion_garlic', '🧅🚫 No onion/garlic'], ['eggless_desserts', '🥚🚫 Eggless'],
]
const ALLERGENS = [
  ['nuts', 'Nuts'], ['shellfish', 'Shellfish'], ['dairy', 'Dairy'],
  ['gluten', 'Gluten'], ['egg', 'Egg'], ['soy', 'Soy'],
]

function Pill({ on, label, onClick }) {
  return (
    <button type="button" onClick={onClick}
      className={`btn-pill text-caption ${on ? 'bg-acid/20 border-acid/60 text-cream' : 'border-cream-dim/30 text-cream-dim'}`}>
      {label}
    </button>
  )
}

export default function PlateEditor() {
  const init = finderStorage.getPlate() || { dietary: [], avoidAllergens: [] }
  const [dietary, setDietary] = useState(init.dietary || [])
  const [allergens, setAllergens] = useState(init.avoidAllergens || [])
  const [saved, setSaved] = useState(false)

  const toggle = (list, set, v) => {
    set(list.includes(v) ? list.filter(x => x !== v) : [...list, v]); setSaved(false)
  }
  const save = () => {
    finderStorage.setPlate({ dietary, avoidAllergens: allergens }); setSaved(true)
  }

  return (
    <div className="glass rounded-2xl p-4">
      <p className="text-caption text-cream-dim mb-2">Diet (applied to every search)</p>
      <div className="flex flex-wrap gap-2 mb-4">
        {DIETARY.map(([v, l]) => (
          <Pill key={v} on={dietary.includes(v)} label={l} onClick={() => toggle(dietary, setDietary, v)} />
        ))}
      </div>
      <p className="text-caption text-cream-dim mb-2">Allergies to avoid</p>
      <div className="flex flex-wrap gap-2 mb-4">
        {ALLERGENS.map(([v, l]) => (
          <Pill key={v} on={allergens.includes(v)} label={l} onClick={() => toggle(allergens, setAllergens, v)} />
        ))}
      </div>
      <button type="button" onClick={save} className="btn-pill bg-acid/30 border-acid/60 text-cream text-caption">
        {saved ? '✓ Saved' : 'Save plate'}
      </button>
      <p className="text-micro text-cream-dim mt-2">Allergens: we surface what places commonly use — always confirm with staff.</p>
    </div>
  )
}
```

- [ ] **Step 2: Slot into `/me`** — in `finder-pwa/src/routes/MeRoute.jsx`, import it (`import PlateEditor from '../components/finder/PlateEditor'`) and render a section BETWEEN the cross-device CTA block and `<SettingsPanel />`:

```jsx
      <div className="mt-10">
        <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-4">↓ plate profile</p>
        <PlateEditor />
      </div>
```

- [ ] **Step 3: Verify build** — Run (from `finder-pwa/`): `PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npx vite build`. Expected: build succeeds.

- [ ] **Step 4: Commit**

```bash
git add src/components/finder/PlateEditor.jsx src/routes/MeRoute.jsx
git commit -m "feat(finder-pwa): PlateEditor in /me — set dietary + allergens once, applied to every search"
```

---

## Task 5 (PWA): render `confirmDietary` / `allergenConfirm` captions on the cards

**Files:**
- Modify: `finder-pwa/src/components/finder/RecommendationCard.jsx`
- Modify: `finder-pwa/src/components/finder/ConciergeCard.jsx`

- [ ] **Step 1: RecommendationCard** — after the `why` blockquote section, add:

```jsx
        {pick.confirmDietary && (
          <p className="mt-3 text-micro font-mono uppercase tracking-[0.14em] text-flame leading-snug">⚠ {pick.confirmDietary}</p>
        )}
        {pick.allergenConfirm && (
          <p className="mt-1 text-micro font-mono uppercase tracking-[0.14em] text-flame leading-snug">⚠ {pick.allergenConfirm}</p>
        )}
```

- [ ] **Step 2: ConciergeCard** — after the `p.whyLine` paragraph (where `const p = rec?.pick`), add:

```jsx
        {p.confirmDietary && (<p className="text-caption text-flame mt-1">⚠ {p.confirmDietary}</p>)}
        {p.allergenConfirm && (<p className="text-caption text-flame mt-1">⚠ {p.allergenConfirm}</p>)}
```

- [ ] **Step 3: Verify build + full PWA suite**

Run (from `finder-pwa/`): `PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npx vitest run` (stay green) then `… npx vite build` (succeeds).

- [ ] **Step 4: Commit**

```bash
git add src/components/finder/RecommendationCard.jsx src/components/finder/ConciergeCard.jsx
git commit -m "feat(finder-pwa): render confirmDietary/allergenConfirm safety captions on cards"
```

---

## Task 6: Live end-to-end (controller-run)

- [ ] Set a Plate profile (dietary jain + allergen nuts) in `/me`; run a non-dietary query ("good place in bandra") and confirm the brain applies the gate (jain places + nut-exclusion + the confirm captions render). With `FINDER_RANKING_V2=1` brain.

---

## Self-Review (completed)
- **Spec coverage (§5 Plate profile):** persist (Task 2) + auto-inject (Task 3) + edit in /me (Task 4) + the brain honors it via the merge (Task 1) + the safety captions render (Task 5). ✓
- **Placeholder scan:** none. **Type/name consistency:** `getPlate`/`setPlate`, `finder_plate`, `dietary`/`avoidAllergens` (request) → `dietary_strict`/`avoid_allergens` (query) via `_merge_plate`; PlateEditor emits the exact brain tokens. The brain reads `req.dietary`/`req.avoidAllergens` (top-level, matching the PWA body).
- **CONTROLLER setup note:** the worktree `finder-pwa/` has no `node_modules` — before the PWA tasks, run `npm ci` (or `npm install`) under Node 22 in `finder-pwa/`, ensuring `@rollup/rollup-darwin-x64` is present (see [[reference_finder_pwa_node_toolchain]]). Backend tasks (1) need no PWA setup.
- **Deferred:** concierge *request* injection + in-loop dietary application = Plan 6 (concierge rework); captions still render on ConciergeCard from the recommend-shaped pick.
