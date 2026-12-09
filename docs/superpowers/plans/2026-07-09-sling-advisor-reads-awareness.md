# Sling — Advisor Reads the Awareness Engine

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make the Awareness Engine (Plans 1–2) *visible and used* — the Advisor reads the learned operating **profile** and surfaces "🧠 Sling ne seekha: …" on the dashboard card and the WhatsApp brief, so the engine we built finally reaches owners.

**Architecture:** `compute_advisor` reads the Plan-1 profile (`get_profile`) and attaches an `awareness` block to its output; the dashboard `AdvisorCard` and the WhatsApp brief render a one-line "what Sling has learned about you." Fault-tolerant (a profile failure never sinks the Advisor). No new infra.

**Tech Stack:** Python (brain) · React (dashboard) · Node (WhatsApp) · `pytest`, `node --test`, vitest.

**Context:** Consumes Plan 1 (`operating_profiles` + `get_profile`). The Advisor itself (`compute_advisor`, `advisorDelivery.js`, `AdvisorCard.jsx`) shipped in Phase 3A/3B.

## Why the profile, not live-state
The Advisor is a **daily, 24h-cached** surface (dashboard card + 7 AM WhatsApp brief). The **profile** (baseline: who this venue is) is stable and always relevant → cadence-appropriate. **Live-state** (open spots, forgotten tabs) is real-time and would be *stale* in a 7 AM brief → it belongs to the **floor bubble** (a later real-time surface), not here. This slice deliberately wires only the profile.

## Global Constraints
- **Fault-tolerant:** reading the profile is wrapped so a failure yields `awareness: null` and the Advisor still returns its items (mirror the existing ledger try/except in `compute_advisor`).
- **Null-safe + humble:** no profile yet → `awareness: null`; surfaces simply omit the line.
- **Hinglish** for the surfaced line ("Sling ne seekha: …").
- **Deterministic, no LLM.** Reuse `get_profile` (Plan 1) — do not recompute.
- The `awareness` block shape is fixed: `{ "kind": "seat"|"slot"|"mixed"|null, "confidence": float, "summary": str, "peak": str|null }`.

## File Structure
- Modify `sling-agentic-module/src/orchestrator/advisor.py` — attach the `awareness` block in `compute_advisor`.
- Modify `client/src/components/owner/AdvisorCard.jsx` — render the awareness line.
- Modify `server/src/services/whatsapp/advisorDelivery.js` — add the awareness line to the brief header.
- Tests: extend `tests/test_advisor.py`, `AdvisorCard.test.jsx`, `advisorDelivery.test.js`.

Test runner (brain): `cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <file> -q`

---

### Task 1: `compute_advisor` attaches the `awareness` block

**Files:** Modify `sling-agentic-module/src/orchestrator/advisor.py`; extend `tests/test_advisor.py`.

**Interfaces — Consumes:** `get_profile(restaurant_id)` (Plan 1 `src/awareness/profile.py`). **Produces:** `compute_advisor` return dict gains `"awareness": {kind, confidence, summary, peak} | None`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_advisor.py — append
from unittest.mock import patch as _p2, AsyncMock as _AM2

def test_compute_advisor_attaches_awareness_from_profile():
    prof = {"spotSemantics": {"kind": "slot", "confidence": 0.71},
            "summary": "High-volume counter; spots as order-slots; peak 20:00.",
            "rhythm": {"peakWindows": [{"start": "20:00", "end": "21:00"}]}}
    async def go():
        with _p2.object(adv, "_low_stock_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "_unpaid_item", new=_AM2(return_value=[])), \
             _p2.object(adv, "_dead_hour_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "_menu_dog_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "review_and_record", new=_AM2(return_value={"acknowledgments": []})), \
             _p2.object(adv, "get_profile", new=_AM2(return_value=prof)):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["awareness"]["kind"] == "slot"
    assert out["awareness"]["peak"] == "20:00"
    assert "counter" in out["awareness"]["summary"]

def test_compute_advisor_awareness_null_without_profile():
    async def go():
        with _p2.object(adv, "_low_stock_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "_unpaid_item", new=_AM2(return_value=[])), \
             _p2.object(adv, "_dead_hour_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "_menu_dog_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "review_and_record", new=_AM2(return_value={"acknowledgments": []})), \
             _p2.object(adv, "get_profile", new=_AM2(return_value=None)):
            return await adv.compute_advisor("r1")
    assert asyncio.run(go())["awareness"] is None

def test_compute_advisor_survives_profile_failure():
    async def boom(*a, **k):
        raise RuntimeError("profile down")
    async def go():
        with _p2.object(adv, "_low_stock_items", new=_AM2(return_value=[{"id":"stock:i1","category":"stock","impact_inr":400,"urgency":1.0,"confidence":0.9,"title":"t","action":None}])), \
             _p2.object(adv, "_unpaid_item", new=_AM2(return_value=[])), \
             _p2.object(adv, "_dead_hour_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "_menu_dog_items", new=_AM2(return_value=[])), \
             _p2.object(adv, "review_and_record", new=_AM2(return_value={"acknowledgments": []})), \
             _p2.object(adv, "get_profile", new=_AM2(side_effect=boom)):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["awareness"] is None and out["items"]      # list survives
```

- [ ] **Step 2: Run to verify fail** — `... -m pytest tests/test_advisor.py -q` → FAIL (`awareness` key missing).

- [ ] **Step 3: Implement** — in `advisor.py`, add the import `from src.awareness.profile import get_profile` and a helper + wire it into `compute_advisor` (after the ledger block, before the return):
```python
async def _awareness_block(restaurant_id: str) -> dict | None:
    profile = await get_profile(restaurant_id)
    if not profile:
        return None
    ss = profile.get("spotSemantics") or {}
    peaks = (profile.get("rhythm") or {}).get("peakWindows") or []
    return {
        "kind": ss.get("kind"),
        "confidence": ss.get("confidence"),
        "summary": profile.get("summary"),
        "peak": peaks[0].get("start") if peaks else None,
    }
```
Then in `compute_advisor`, replace the final return so it also computes `awareness` fault-tolerantly:
```python
    awareness = None
    try:
        awareness = await _awareness_block(restaurant_id)
    except Exception as e:
        log.warning("advisor_awareness_failed", error=str(e))
    return {"items": _rank(items, top_n=5), "acknowledgments": acknowledgments,
            "awareness": awareness, "generated_at": None}
```

- [ ] **Step 4: Run to verify pass** — all pass. Also run `tests/test_advisor_route.py` (unchanged contract still holds).

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/orchestrator/advisor.py sling-agentic-module/tests/test_advisor.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(advisor): attach awareness block (learned profile) to compute_advisor output"
```

---

### Task 2: Dashboard card shows "Sling ne seekha"

**Files:** Modify `client/src/components/owner/AdvisorCard.jsx`; extend `client/src/components/owner/__tests__/AdvisorCard.test.jsx`.

**Interfaces — Consumes:** `data.awareness` (`{kind, confidence, summary, peak} | null`) from `fetchAdvisor`.

- [ ] **Step 1: Write the failing test**
```jsx
// AdvisorCard.test.jsx — add a case; mock fetchAdvisor to include awareness
it('renders the awareness line when Sling has learned a profile', async () => {
  // fetchAdvisor mock returns { awareness: { kind:'slot', summary:'High-volume counter; peak 20:00.' }, items:[...], acknowledgments:[] }
  render(<AdvisorCard restaurantId="r1" />);
  expect(await screen.findByText(/Sling ne seekha/)).toBeInTheDocument();
  expect(await screen.findByText(/High-volume counter/)).toBeInTheDocument();
});
```
(Update the file's `vi.mock('../../../api/brain', …)` `fetchAdvisor` to include an `awareness` object alongside `items`/`acknowledgments`.)

- [ ] **Step 2: Run to verify fail** — `cd client && npx vitest run src/components/owner/__tests__/AdvisorCard.test.jsx` → FAIL. (Node-22 x64 toolchain, as in Plan 3A. If vitest can't launch, parse-verify via esbuild and note it.)

- [ ] **Step 3: Implement** — in `AdvisorCard.jsx`, read `data.awareness` alongside `items`/`acknowledgments`; when `awareness?.summary` is present, render a small muted line at the top of the card: a brain/insight inline SVG icon + `Sling ne seekha:` (label) + `awareness.summary`. Card still renders when `items.length || acknowledgments.length || awareness`. Match the card's existing styling; inline SVG icon, no emoji-as-icon (the 🧠 in copy is fine as text if used, but prefer an inline SVG insight glyph).

- [ ] **Step 4: Run to verify pass** — vitest passes (or parse-verified).

- [ ] **Step 5: Commit** (`feat(client): AdvisorCard shows "Sling ne seekha" awareness line`)

---

### Task 3: WhatsApp brief header shows the awareness line

**Files:** Modify `server/src/services/whatsapp/advisorDelivery.js`; extend `server/src/services/whatsapp/advisorDelivery.test.js`.

**Interfaces — Consumes:** `advisor.awareness` (`{summary,…} | null`) in `formatAdvisorWhatsApp`.

- [ ] **Step 1: Write the failing test**
```js
// advisorDelivery.test.js — add
test('brief includes the awareness summary line when present', () => {
  const msg = formatAdvisorWhatsApp('Sip & Kush', {
    awareness: { summary: 'High-volume counter; peak 20:00.' },
    acknowledgments: [],
    items: [{ title: '⚠️ Avocado khatam' }],
  });
  assert.match(msg, /Sling ne seekha/);
  assert.match(msg, /High-volume counter/);
});

test('brief omits the awareness line when profile absent', () => {
  const msg = formatAdvisorWhatsApp('Sip & Kush', { awareness: null, acknowledgments: [], items: [{ title: 'x' }] });
  assert.doesNotMatch(msg, /Sling ne seekha/);
});
```

- [ ] **Step 2: Run to verify fail** — `cd server && MONGOMS_ARCH=arm64 node --test src/services/whatsapp/advisorDelivery.test.js` → FAIL.

- [ ] **Step 3: Implement** — in `formatAdvisorWhatsApp`, if `advisor.awareness?.summary` is set, insert a header line `🧠 Sling ne seekha: <summary>` just under the title line (above acknowledgments + items). Keep the existing `null`-when-empty rule based on items+acknowledgments (an awareness-only brief is not sent — it's context, not an action).

- [ ] **Step 4: Run to verify pass** — passes.

- [ ] **Step 5: Commit** (`feat(whatsapp): advisor brief header shows the awareness summary`)

---

## Final verification
```bash
cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_advisor.py tests/test_advisor_route.py -q
cd ../server && MONGOMS_ARCH=arm64 node --test src/services/whatsapp/advisorDelivery.test.js
cd ../client && npx vitest run src/components/owner/__tests__/AdvisorCard.test.jsx
```
**Manual:** for a restaurant with a saved profile, the dashboard card + WhatsApp brief show "Sling ne seekha: …"; for one without a profile yet, the line is simply absent (humble).

## Notes / deferred
- **Real-time surface (forgotten-tab / live-state)** → the **floor bubble** (its own slice); not the daily Advisor.
- **Acting on the profile** (venue-kind-tailored advice — e.g. suppressing seat-only nudges at slot venues) grows as we add venue-specific Advisor items; the profile is now in `compute_advisor` ready for it.
- **Learning loop (Plan 3)** — once these surfaces generate engagement/outcomes, the loop has real data to learn from.
