# Restaurant Deep-Dive — Phase 1 (the page) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.
> **Spec:** `docs/superpowers/specs/2026-06-02-restaurant-deep-dive-design.md`. **Branch:** `feat/restaurant-finder-v0`.

**Goal:** Upgrade the restaurant detail page to answer "what do I order / what do people say / what's the catch" — working on EXISTING data today (signature_dishes, vibe), richer when the v7 synthesis run lands. No LLM at request time; no spend.

**Architecture:** (1) Brain detail endpoint exposes `reviewSynthesis` (the folded `attributes.review_synthesis`, null until v7) + a `googleReviewsUrl` deep-link, via the existing strict whitelist. (2) PWA `RestaurantRoute` renders What-to-order / What-people-say / Heads-up, each self-hiding when its data is absent (graceful degradation). The dead raw-reviews block is removed.

**Tech:** Python (FastAPI, `public_detail` whitelist) · React (Vite, `RestaurantRoute.jsx`) · pytest / vitest.
PYTEST ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest -q -p no:cacheprovider`. PWA: `npm run test:run` / `npm run build`.

> **Note:** `review_synthesis` doesn't exist in the schema yet — it's added by the v7 enrichment fold (a separate Phase-3 task). Phase 1 reads it **defensively** (null-safe) so the page works NOW with synthesis absent and lights up later. Do NOT block Phase 1 on the schema/enrichment.

---

## Task 1: Detail endpoint exposes `reviewSynthesis` + `googleReviewsUrl`

**Files:** Modify `sling-agentic-module/src/services/finder/restaurant_detail.py` (`public_detail`); Test `sling-agentic-module/tests/test_restaurant_detail.py` (create/extend).

### Step 0: READ
`restaurant_detail.py` `public_detail(doc, booking)` fully — confirm `attrs = (doc.get("attributes") or {})` (the enrichment), how `signatureDishes`/`mustTryDish` are already exposed (camelCase from snake), the `google` sub-object construction, and that placeId/coords/raw reviews stay stripped. Also confirm whether `sources.google.url`/`cid` are read anywhere (captured by the about-backfill).

- [ ] **Step 1: Failing test** — `tests/test_restaurant_detail.py`:
```python
from src.services.finder.restaurant_detail import public_detail

def _doc(**over):
    d = {"finderSlug": "bastian-bandra", "name": "Bastian", "area": "Bandra West",
         "attributes": {}, "sources": {"google": {"rating": 4.5, "reviewCount": 1200}}}
    d.update(over); return d

def test_review_synthesis_exposed_camelcase_when_present():
    doc = _doc(attributes={"review_synthesis": {
        "what_people_say": "Loved for the butter garlic crabs; service slow on weekends.",
        "what_to_order": [{"dish": "Butter Garlic Crab", "why": "praised in 40+ reviews"}],
        "heads_up": ["Reserve on weekends"], "based_on_review_count": 240}})
    out = public_detail(doc, None)
    rs = out["reviewSynthesis"]
    assert rs["whatPeopleSay"].startswith("Loved")
    assert rs["whatToOrder"][0]["dish"] == "Butter Garlic Crab"
    assert rs["headsUp"] == ["Reserve on weekends"]
    assert rs["basedOnReviewCount"] == 240

def test_review_synthesis_null_when_absent():
    out = public_detail(_doc(), None)
    assert out["reviewSynthesis"] is None          # graceful — page hides the sections

def test_google_reviews_url_built():
    out = public_detail(_doc(sources={"google": {"rating": 4.5, "reviewCount": 1200, "url": "https://maps.google.com/?cid=123"}}), None)
    assert out["googleReviewsUrl"] == "https://maps.google.com/?cid=123"

def test_google_reviews_url_fallback_to_name_area():
    out = public_detail(_doc(), None)               # no stored url
    assert "google.com/maps/search" in out["googleReviewsUrl"]
    assert "Bastian" in out["googleReviewsUrl"]

def test_raw_reviews_still_stripped():
    doc = _doc(sources={"google": {"rating": 4.5, "reviews": [{"text": "x", "author": "Jane"}]}})
    out = public_detail(doc, None)
    assert "reviews" not in out.get("google", {})   # no regression to the EXPOSURE whitelist
```

- [ ] **Step 2:** Run → FAIL.

- [ ] **Step 3: Implement** in `public_detail`:
```python
    # review synthesis (folded enrichment field; null until the v7 run populates it)
    rs = attrs.get("review_synthesis")
    review_synthesis = None
    if isinstance(rs, dict):
        review_synthesis = {
            "whatPeopleSay": rs.get("what_people_say") or None,
            "whatToOrder": [
                {"dish": x.get("dish"), "why": x.get("why")}
                for x in (rs.get("what_to_order") or []) if isinstance(x, dict) and x.get("dish")
            ],
            "headsUp": [s for s in (rs.get("heads_up") or []) if isinstance(s, str)],
            "basedOnReviewCount": rs.get("based_on_review_count"),
        }
    # google reviews deep-link: prefer the stored place URL (from about-backfill), else name+area search
    g = (doc.get("sources") or {}).get("google") or {}
    google_reviews_url = g.get("url") or (
        "https://www.google.com/maps/search/?api=1&query="
        + quote_plus(f"{doc.get('name','')} {doc.get('area','')}".strip())
    )
```
Add to the returned dict: `"reviewSynthesis": review_synthesis,` and `"googleReviewsUrl": google_reviews_url,`. Add `from urllib.parse import quote_plus` at the top. Do NOT change any existing whitelist field; raw reviews stay stripped.

- [ ] **Step 4:** Run → PASS + `PYTEST tests/ -k "detail or restaurant" -q --ignore=tests/test_zomato_scrape.py` (no regression).
- [ ] **Step 5: Commit** `feat(finder): detail endpoint exposes reviewSynthesis + googleReviewsUrl (deep-dive P1)`.

---

## Task 2: PWA — "What to order" + "What people say" + "Heads-up" sections

**Files:** Modify `finder-pwa/src/routes/RestaurantRoute.jsx`; Test `finder-pwa/src/routes/RestaurantRoute.test.jsx` (create/extend — light).

### Step 0: READ
`RestaurantRoute.jsx` fully — how it reads `doc` (`const google = doc?.google || {}`, `const enriched = doc?.attributes || {}`), the section/styling pattern (`<section>`, font/Tailwind tokens), the existing vibe/dishes rendering, the action sheet, and the **dead reviews block at ~L386-393** (`google.reviews?.length > 0` — always empty post-whitelist). Note `track()` usage for actions.

- [ ] **Step 1: Implement the three sections** (read `const rs = doc?.reviewSynthesis` once). Place them high (after the hero, before the photo gallery), in this order, **each self-hiding when empty**:

  **A. What to order** — synthesis first, dishes fallback:
```jsx
{(rs?.whatToOrder?.length > 0 || enriched.signature_dishes?.length > 0 || enriched.must_try_dish) && (
  <section className="px-5 mt-6">
    <h2 className="font-mono text-micro uppercase tracking-[0.16em] text-acid mb-2">what to order</h2>
    {rs?.whatToOrder?.length > 0 ? (
      <ul className="space-y-2">
        {rs.whatToOrder.map((d, i) => (
          <li key={i}><span className="font-semibold">{d.dish}</span>{d.why ? <span className="text-canvas-300"> — {d.why}</span> : null}</li>
        ))}
      </ul>
    ) : (
      <div className="flex flex-wrap gap-2">
        {(enriched.must_try_dish ? [enriched.must_try_dish] : []).concat(enriched.signature_dishes || []).slice(0, 6).map((d, i) => (
          <span key={i} className="btn-pill bg-canvas-700 border-acid/40">{d}</span>
        ))}
      </div>
    )}
  </section>
)}
```

  **B. What people say** — synthesis line + Google deep-link (replaces the dead reviews block):
```jsx
{rs?.whatPeopleSay && (
  <section className="px-5 mt-6">
    <h2 className="font-mono text-micro uppercase tracking-[0.16em] text-acid mb-2">what people say</h2>
    <p className="text-canvas-100 leading-relaxed">{rs.whatPeopleSay}</p>
    <div className="text-canvas-400 text-sm mt-1">
      — distilled from {rs.basedOnReviewCount || google.reviewCount || 'many'} reviews
    </div>
    {doc?.googleReviewsUrl && (
      <a href={doc.googleReviewsUrl} target="_blank" rel="noopener noreferrer"
         onClick={() => track('action_google_reviews', { slug: doc.slug })}
         className="inline-block mt-2 btn-pill bg-canvas-700 border-acid/40">
        read reviews on Google ↗
      </a>
    )}
  </section>
)}
```

  **C. Heads-up** — subtle caveat chips:
```jsx
{rs?.headsUp?.length > 0 && (
  <section className="px-5 mt-6">
    <h2 className="font-mono text-micro uppercase tracking-[0.16em] text-canvas-300 mb-2">heads-up</h2>
    <div className="flex flex-wrap gap-2">
      {rs.headsUp.map((h, i) => <span key={i} className="btn-pill bg-canvas-800 border-canvas-600 text-canvas-200">{h}</span>)}
    </div>
  </section>
)}
```
(Match the REAL Tailwind tokens/classes in the file — the above mirror the existing vibe-chip + section style; read and adapt to the actual class names, don't invent.)

- [ ] **Step 2: Remove the dead raw-reviews block** (~L386-393, the `google.reviews?.length > 0` preview) — it's always empty since the whitelist strips `google.reviews`. "What people say" replaces it.

- [ ] **Step 3: Graceful degradation check** — confirm a doc with NO synthesis and NO dishes renders the page fine (hero/rating/vibe/photos/hours/actions) with these sections simply absent. No empty boxes, no crash on null `reviewSynthesis`/`whatToOrder`.

- [ ] **Step 4 (light test):** extend/create `RestaurantRoute.test.jsx` — mock the API to return a doc WITH `reviewSynthesis` → assert "what to order" + "what people say" + the Google link render; a doc WITHOUT → assert those sections are absent and the page still renders the name. Mock `useFinderAPI`/router/`track` (mirror the GroupRoute test harness).

- [ ] **Step 5:** `npm run test:run` green + `npm run build` clean.
- [ ] **Step 6: Commit** `feat(finder-pwa): deep-dive page — what to order / what people say / heads-up (P1)`.

---

## Final: Phase 1 verification
- **Brain:** `PYTEST tests/ -k "detail or restaurant"` green; raw reviews provably still stripped.
- **PWA:** build clean; sections render with synthesis, hide without; dead reviews block gone; un-enriched place still shows basics.
- **Live (optional):** brain on :8080 + a real slug → `GET /finder/restaurant/<slug>` returns `reviewSynthesis: null` (until v7) + `googleReviewsUrl`; PWA shows the dish fallback + the Google link today, full synthesis after the v7 run.

## Self-review notes
- `reviewSynthesis` is null-safe everywhere (endpoint returns null when absent; PWA guards every read) — Phase 1 must work with synthesis NOT yet run. ✔ built into every task.
- `googleReviewsUrl` prefers the stored `sources.google.url` (populated by the about-backfill) and falls back to a name+area Maps search — works before AND after the backfill.
- Match real Tailwind/className tokens in `RestaurantRoute.jsx` (the plan's classes are indicative — adapt to the file).
- Phase 2 (name search) + Phase 3 (the v7 synthesis fold + gated run) are separate plans.
