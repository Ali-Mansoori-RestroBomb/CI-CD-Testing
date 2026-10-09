# Photo → Menu Extraction Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A superadmin uploads menu photos/PDFs for a store, reviews an editable extracted draft, and commits it into that store's `MenuItem` catalog — with undo.

**Architecture:** Node accepts the upload, stores originals in object storage, and runs an in-process job that sends each file (base64) to a new brain endpoint `POST /brain/menu/extract`. The brain calls `LLMRouter.generate("vision_extraction", …)` (Gemini, already built) with a flat JSON schema, then normalises the result deterministically. Node merges per-file results into review rows; the commit reuses `importCsv`'s mapping, extracted into `menuImport.service.js`.

**Tech Stack:** Node 24 ESM + Express + Mongoose (`node:test`, `mongodb-memory-server`, `supertest`); Python 3 FastAPI + pytest (`asyncio_mode = auto`); React + Vite + Tailwind (vitest + happy-dom + Testing Library).

**Spec:** `docs/superpowers/specs/2026-09-29-photo-menu-extraction-design.md` (commit `4cf9334d`). Built on `docs/superpowers/specs/2026-08-10-gemini-provider-slice-design.md` (already implemented on this branch).

## Milestones and build order

| Milestone | Tasks | Ships | Depends on |
|---|---|---|---|
| **A — Brain endpoint** | 1–3 | `POST /brain/menu/extract`, fully stub-tested | nothing |
| **B — Backend models, routes, jobs** | 4–11 | superadmin API: upload → extract → review → commit → undo; crons | A (contract only — B's tests stub the brain) |
| **C — Superadmin review UI** | 12–14 | "Menu import" tab on the restaurant page | B's API |
| **D — Go-live (blocked on Gemini credits)** | 15 | live fixture run + flag flip checklist | A–C, restored credits |

A and B can proceed in parallel after Task 3's response contract is fixed; C needs B's routes. Nothing in A–C makes a live model call.

## Global Constraints

- **No live Gemini/LLM calls** in any task before Task 15. Credits are exhausted (`402 RESOURCE_EXHAUSTED`); all brain tests use stub routers/providers.
- **Feature flag:** `MENU_EXTRACTION_ENABLED` env on the server, default off. Off → every menu-extraction route answers **404**.
- **Permission:** every route `...requirePermission('restaurants')` (spec §13.1). No change to `ADMIN_PERMISSIONS`.
- **Files:** ≤ **10** files per upload, ≤ **12 MB** each; types JPEG / PNG / WebP / HEIC / HEIF / PDF.
- **One brain call per file.** Brain timeout **120 s** (`BRAIN_MENU_EXTRACT_TIMEOUT_MS = 120000`).
- **Per-job spend cap $0.50** (`JOB_BUDGET_USD`), enforced in Node before each file. The brain builds a **fresh `LLMRouter` per request** — never the `routes/marketing.py` singleton (spec §5.4).
- **No fallback** from Gemini (slice §8) — do not change `TASK_ROUTING` or `_FALLBACK_ORDER`.
- **Merge only**, never `replace`. Commit stamps `dataOrigin: { kind: 'photo', importId, importedAt }` on **created** items only; updated items keep their origin and get a before-snapshot.
- **Low-confidence threshold 0.6; price-outlier factor 20× page median** (only when ≥ 5 priced items). Stale-job cutoff **10 min**; sweep every **5 min**. Source images purged **30 days** after the job was last updated.
- Server is ESM (`import`/`export`); API error shape `{ error: 'message' }`.
- No `git push` — this branch stays local until all remaining work is finished.

## Deviations from the spec (decided while planning — review these)

1. **Brain response is the reassembled tree**, not spec §6.1's flat arrays. The flat schema is what the *model* is asked for (§6.2); after §6.4 post-processing the brain returns `items[]` each carrying `category_name`, nested `variants[]` and its own `warnings[]`. Node never sees refs to join.
2. **Brain failures are HTTP 200 with `{ ok: false, error_code }`.** `brainClient.post` returns `null` for any non-2xx, which would erase every error code in spec §9. Only a genuinely unreachable brain becomes `brain_unreachable`.
3. **The $0.50 cap is per job in Node**, not a brain router budget: with one fresh router per request, the router's pre-call budget check can never trip on the first call. The fresh-router rule stays (it is what avoids the singleton's per-process $5 ceiling).
4. **Unknown veg/non-veg blocks commit** (see Review Focus 1) — the spec only highlighted it.
5. **Task 4 fixes a live `importCsv` bug** the spec did not know about (below).

### Pre-existing bugs found while planning

- **`importCsv` rejects every plain-price row.** `!Number.isNaN(priceAc) && priceAc >= 0` is `true` for `null` (`null >= 0`), so a row with no AC columns gets `priceVariants` of null prices and `price: null`; `MenuItem` validation then throws (`price`, `priceVariants.0.price`, `priceVariants.1.price` required — confirmed with `validateSync`). This is the owner endpoint behind `MenuManager.jsx` and onboarding `MenuImportFile.jsx`. The photo commit path goes through this code, so **Task 4 fixes it** with a failing test first.
- **`importCsv` AC/Non-AC rows set `variantType: 'zone'`**, which is not in the enum `['portion','serving','piece','custom']` — also a validation error. Photo extraction never produces AC rows, so this plan **does not fix it**; it needs a product decision on which `variantType` zone pricing should carry. Task 4's golden test pins it as a known failure so any later fix is deliberate.

## Review Focus

1. **Menu with no veg marks** — the model returns `is_veg: null`; a reasonable operator expects the tool never to silently publish a non-veg dish as veg. `importCsv`'s default turns unknown into veg. → Unknown blocks commit until resolved; a bulk "mark unknown as veg / non-veg" action exists. Tests in Task 13 (`selectCommitBlockers`) and Task 10 (server refuses).
2. **iPhone HEIC upload arriving as `application/octet-stream` or empty MIME** — browsers routinely do this. Expect it accepted by extension. Test in Task 9 (`resolveMime`).
3. **Commit clicked while a page is still extracting / double-clicked** — expect 409 "Extraction still running" / a single set of writes. Tests in Task 10.
4. **Category or name differing only in case from the live catalog** ("STARTERS" vs "Starters", "paneer tikka" vs "Paneer Tikka") — expect an update of the existing item, not a duplicate. `importCsv` matches exactly. Tests in Task 7 (`annotateMatches`) and Task 5 (`matchId` update path).
5. **"Market price", "MRP", "0" or "₹ 1,250" printed as the price; the same page photographed twice** — expect no invented or zero price (row blocked as no-price), thousands parsed correctly, and one row per dish. Tests in Task 1 (`parse_price`) and Task 7 (cross-file dedupe) and Task 9 (identical-file skip).

---

## Milestone A — Brain endpoint

### Task 1: Post-processing (pure) + brain venv

**Files:**
- Create: `sling-agentic-module/src/orchestrator/menu_extract_post.py`
- Test: `sling-agentic-module/tests/test_menu_extract_post.py`

**Interfaces:**
- Produces: `parse_price(value) -> float | None`; `normalise_page(raw: dict) -> dict` returning `{"page_quality": {"legible": bool, "issues": [str]}, "categories": [{"ref","name","source_page"}], "items": [{"ref","category_ref","category_name","name","description","price","price_text","is_veg","confidence","source_page","variants":[{"key","label","price"}],"warnings":[str]}]}`. Warning codes: `price_unreadable`, `price_outlier`, `low_confidence`, `uncategorised`. Constants `LOW_CONFIDENCE = 0.6`, `OUTLIER_FACTOR = 20`, `OUTLIER_MIN_PRICED = 5`, `UNCATEGORISED_NAME = "Uncategorised"`.

- [ ] **Step 1: Create the brain virtualenv** (this worktree has only a stale `.venv.bak`)

```bash
cd sling-agentic-module
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m pytest tests/test_router_vision.py -q
```
Expected: the existing router-vision tests pass (proves the env works).

- [ ] **Step 2: Write the failing tests**

```python
"""Deterministic post-processing of one file's extraction (spec §6.4)."""

from __future__ import annotations

import pytest

from src.orchestrator.menu_extract_post import normalise_page, parse_price


@pytest.mark.parametrize("value,expected", [
    ("₹ 1,250", 1250.0),
    ("280/-", 280.0),
    ("Rs.90", 90.0),
    ("Rs 90.50", 90.5),
    (320, 320.0),
    (99.5, 99.5),
    ("Market price", None),
    ("MRP", None),
    ("Seasonal", None),
    ("0", None),
    (0, None),
    ("-50", None),
    ("", None),
    (None, None),
    (True, None),
    ("ask server", None),
])
def test_parse_price(value, expected):
    assert parse_price(value) == expected


def _page(**over):
    base = {
        "page_quality": {"legible": True, "issues": []},
        "categories": [{"ref": "c1", "name": "Starters", "source_page": 1}],
        "items": [],
        "variants": [],
    }
    base.update(over)
    return base


def _item(ref, name, price_text="100", cat="c1", conf=0.9, **extra):
    d = {"ref": ref, "category_ref": cat, "name": name, "price": None,
         "price_text": price_text, "confidence": conf, "is_veg": True,
         "source_page": 1}
    d.update(extra)  # lets a test override any default, including is_veg
    return d


def test_price_text_wins_over_model_number():
    out = normalise_page(_page(items=[_item("i1", "Tikka", price_text="₹ 1,250", price=125)]))
    assert out["items"][0]["price"] == 1250.0


def test_unreadable_price_is_null_and_warned_never_invented():
    out = normalise_page(_page(items=[_item("i1", "Tikka", price_text="Market price", price=300)]))
    item = out["items"][0]
    assert item["price"] is None
    assert "price_unreadable" in item["warnings"]


def test_unknown_category_goes_to_uncategorised():
    out = normalise_page(_page(items=[_item("i1", "Tikka", cat="nope")]))
    assert out["items"][0]["category_name"] == "Uncategorised"
    assert "uncategorised" in out["items"][0]["warnings"]


def test_orphan_variant_is_dropped():
    out = normalise_page(_page(
        items=[_item("i1", "Tikka")],
        variants=[{"item_ref": "ghost", "label": "Half", "price": 90}],
    ))
    assert out["items"][0]["variants"] == []


def test_single_variant_collapses_into_price():
    out = normalise_page(_page(
        items=[_item("i1", "Tikka", price_text=None)],
        variants=[{"item_ref": "i1", "label": "Full", "price": 320}],
    ))
    item = out["items"][0]
    assert item["variants"] == []
    assert item["price"] == 320.0


def test_multiple_variants_get_slug_keys_and_price_from_first():
    out = normalise_page(_page(
        items=[_item("i1", "Dal", price_text=None)],
        variants=[
            {"item_ref": "i1", "label": "Half", "price": 180},
            {"item_ref": "i1", "label": "Full", "price": "320/-"},
        ],
    ))
    item = out["items"][0]
    assert item["variants"] == [
        {"key": "half", "label": "Half", "price": 180.0},
        {"key": "full", "label": "Full", "price": 320.0},
    ]
    assert item["price"] == 180.0


def test_duplicate_variant_labels_get_unique_keys():
    out = normalise_page(_page(
        items=[_item("i1", "Lassi", price_text=None)],
        variants=[
            {"item_ref": "i1", "label": "Regular", "price": 60},
            {"item_ref": "i1", "label": "regular", "price": 80},
        ],
    ))
    assert [v["key"] for v in out["items"][0]["variants"]] == ["regular", "regular_2"]


def test_low_confidence_is_warned():
    out = normalise_page(_page(items=[_item("i1", "Tikka", conf=0.4)]))
    assert "low_confidence" in out["items"][0]["warnings"]


def test_confidence_garbage_becomes_zero():
    out = normalise_page(_page(items=[_item("i1", "Tikka", conf="high")]))
    assert out["items"][0]["confidence"] == 0.0


def test_outlier_flagged_only_with_enough_priced_items():
    few = normalise_page(_page(items=[_item("a", "A", "100"), _item("b", "B", "9000")]))
    assert "price_outlier" not in few["items"][1]["warnings"]

    many = normalise_page(_page(items=[
        _item("a", "A", "100"), _item("b", "B", "120"), _item("c", "C", "110"),
        _item("d", "D", "90"), _item("e", "E", "12000"),
    ]))
    assert "price_outlier" in many["items"][4]["warnings"]


def test_within_file_duplicates_are_dropped_case_insensitively():
    out = normalise_page(_page(items=[_item("a", "Paneer Tikka"), _item("b", "paneer  tikka")]))
    assert [i["ref"] for i in out["items"]] == ["a"]


def test_empty_names_and_refs_are_dropped():
    out = normalise_page(_page(items=[_item("a", "  "), _item("", "Real")]))
    assert out["items"] == []


def test_only_used_categories_are_returned():
    out = normalise_page(_page(
        categories=[{"ref": "c1", "name": "Starters"}, {"ref": "c2", "name": "Empty"}],
        items=[_item("a", "A")],
    ))
    assert [c["name"] for c in out["categories"]] == ["Starters"]


def test_page_quality_defaults_to_illegible_when_missing():
    out = normalise_page({"items": []})
    assert out["page_quality"] == {"legible": False, "issues": []}


def test_non_bool_is_veg_becomes_none():
    out = normalise_page(_page(items=[_item("a", "A", is_veg="yes")]))
    assert out["items"][0]["is_veg"] is None
```

- [ ] **Step 3: Run to verify failure**

Run: `.venv/bin/python -m pytest tests/test_menu_extract_post.py -q`
Expected: collection error `ModuleNotFoundError: No module named 'src.orchestrator.menu_extract_post'`.

- [ ] **Step 4: Implement**

```python
"""Deterministic post-processing for one file's menu extraction (spec §6.4).

Pure functions — no model, no I/O — so every rule is unit-tested directly.
The model is asked for flat arrays joined by `ref` (slice spec §9); this module
validates them and reassembles items with nested variants.
"""

from __future__ import annotations

import re
from statistics import median

LOW_CONFIDENCE = 0.6
OUTLIER_FACTOR = 20
OUTLIER_MIN_PRICED = 5
UNCATEGORISED_REF = "__uncategorised__"
UNCATEGORISED_NAME = "Uncategorised"

# Printed in place of a price on Indian menus; never a number to guess at.
_NON_PRICE = re.compile(r"\b(market|mrp|seasonal|sp|ask|on request)\b", re.IGNORECASE)
_NUMBER = re.compile(r"\d+(?:\.\d+)?")


def _clean(text) -> str:
    return " ".join(str(text or "").split())


def parse_price(value) -> float | None:
    """A positive price, or None. Zero is treated as unreadable, not free."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if value > 0 else None
    text = str(value).replace(",", "").strip()
    if not text or text.startswith("-") or _NON_PRICE.search(text):
        return None
    match = _NUMBER.search(text)
    if not match:
        return None
    price = float(match.group())
    return price if price > 0 else None


def _slug(label: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_") or "v"


def normalise_page(raw: dict) -> dict:
    pq = raw.get("page_quality") or {}
    page_quality = {
        "legible": pq.get("legible") is True,
        "issues": [str(i) for i in (pq.get("issues") or [])],
    }

    categories: dict[str, dict] = {}
    for c in raw.get("categories") or []:
        ref, name = _clean(c.get("ref")), _clean(c.get("name"))
        if ref and name and ref not in categories:
            categories[ref] = {"ref": ref, "name": name, "source_page": c.get("source_page")}

    items: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for it in raw.get("items") or []:
        ref, name = _clean(it.get("ref")), _clean(it.get("name"))
        if not ref or not name:
            continue
        warnings: list[str] = []
        cat_ref = _clean(it.get("category_ref"))
        if cat_ref not in categories:
            categories.setdefault(UNCATEGORISED_REF, {
                "ref": UNCATEGORISED_REF, "name": UNCATEGORISED_NAME, "source_page": None,
            })
            cat_ref = UNCATEGORISED_REF
            warnings.append("uncategorised")
        key = (categories[cat_ref]["name"].lower(), name.lower())
        if key in seen:
            continue
        seen.add(key)

        price_text = it.get("price_text")
        price = parse_price(price_text) if _clean(price_text) else parse_price(it.get("price"))
        try:
            confidence = min(1.0, max(0.0, float(it.get("confidence"))))
        except (TypeError, ValueError):
            confidence = 0.0
        if confidence < LOW_CONFIDENCE:
            warnings.append("low_confidence")
        is_veg = it.get("is_veg")

        items.append({
            "ref": ref,
            "category_ref": cat_ref,
            "name": name,
            "description": _clean(it.get("description")) or None,
            "price": price,
            "price_text": _clean(price_text) or None,
            "is_veg": is_veg if isinstance(is_veg, bool) else None,
            "confidence": confidence,
            "source_page": it.get("source_page"),
            "variants": [],
            "warnings": warnings,
        })

    by_ref = {i["ref"]: i for i in items}
    for v in raw.get("variants") or []:
        item = by_ref.get(_clean(v.get("item_ref")))
        label = _clean(v.get("label"))
        price = parse_price(v.get("price"))
        if item is not None and label and price is not None:
            item["variants"].append({"label": label, "price": price})

    for item in items:
        variants = item["variants"]
        if len(variants) == 1:
            if item["price"] is None:
                item["price"] = variants[0]["price"]
            item["variants"] = []
        elif variants:
            used: set[str] = set()
            keyed = []
            for v in variants:
                base = key = _slug(v["label"])
                n = 2
                while key in used:
                    key = f"{base}_{n}"
                    n += 1
                used.add(key)
                keyed.append({"key": key, "label": v["label"], "price": v["price"]})
            item["variants"] = keyed
            if item["price"] is None:
                item["price"] = keyed[0]["price"]
        if item["price"] is None:
            item["warnings"].append("price_unreadable")

    priced = [i["price"] for i in items if i["price"] is not None]
    if len(priced) >= OUTLIER_MIN_PRICED:
        med = median(priced)
        for item in items:
            if item["price"] is not None and item["price"] > OUTLIER_FACTOR * med:
                item["warnings"].append("price_outlier")

    for item in items:
        item["category_name"] = categories[item["category_ref"]]["name"]
    used_refs = {i["category_ref"] for i in items}
    return {
        "page_quality": page_quality,
        "categories": [c for ref, c in categories.items() if ref in used_refs],
        "items": items,
    }
```

- [ ] **Step 5: Run to verify pass**

Run: `.venv/bin/python -m pytest tests/test_menu_extract_post.py -q`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/orchestrator/menu_extract_post.py sling-agentic-module/tests/test_menu_extract_post.py
git commit -m "feat(brain): menu extraction post-processing (#56)"
```

---

### Task 2: Extraction orchestrator — prompt, schema, error mapping

**Files:**
- Create: `sling-agentic-module/src/orchestrator/menu_extract.py`
- Test: `sling-agentic-module/tests/test_menu_extract.py`

**Interfaces:**
- Consumes: `normalise_page` (Task 1); `LLMRouter.generate(task_type, system, user_msg, *, max_tokens, model, temperature, attachments, response_schema) -> LLMResponse` (`src/llm/router.py:220`); `Attachment`, `AttachmentTooLargeError`, `ResponseIncompleteError` (`src/llm/base.py`); `CircuitOpenError` (`src/agent/circuit_breaker.py`).
- Produces: `async extract_menu_file(*, data: bytes, mime_type: str, filename: str | None, hints: dict | None, router) -> dict` — success `{"ok": True, **normalise_page(...), "usage": {...}}`; failure `{"ok": False, "error_code": str, "message": str, "issues"?: [str], "usage"?: {...}}`. `classify_error(exc) -> str` with codes `too_large | incomplete | rate_limited | provider_unavailable | budget | provider_error`; plus `unreadable` and `bad_output` from `extract_menu_file`. `MENU_SCHEMA: dict`, `SYSTEM_PROMPT: str`, `MAX_OUTPUT_TOKENS = 16000`.

- [ ] **Step 1: Write the failing tests**

```python
"""Orchestrator for one file: model call → JSON → post-processing → result."""

from __future__ import annotations

import json

from google.genai import errors

from src.agent.circuit_breaker import CircuitOpenError
from src.llm.base import AttachmentTooLargeError, LLMResponse, ResponseIncompleteError
from src.orchestrator.menu_extract import (
    MENU_SCHEMA,
    classify_error,
    extract_menu_file,
)


class _StubRouter:
    def __init__(self, text=None, raises=None):
        self._text, self._raises = text, raises
        self.calls = []

    async def generate(self, task_type, system, user_msg, **kw):
        self.calls.append({"task_type": task_type, "system": system, "user_msg": user_msg, **kw})
        if self._raises:
            raise self._raises
        return LLMResponse(text=self._text, model="gemini-3.5-flash-lite", provider="gemini",
                           tokens_in=1032, tokens_out=790, latency_ms=5, cost_usd=0.0023)


_GOOD = {
    "page_quality": {"legible": True, "issues": ["multi_column"]},
    "categories": [{"ref": "c1", "name": "Starters", "source_page": 1}],
    "items": [{"ref": "i1", "category_ref": "c1", "name": "Paneer Tikka", "price": 280,
               "price_text": "280/-", "is_veg": True, "confidence": 0.93, "source_page": 1}],
    "variants": [],
}


def _api_error(code, message="boom"):
    return errors.APIError(code, {"error": {"message": message, "status": "ERROR"}})


async def test_success_returns_normalised_items_and_usage():
    router = _StubRouter(text=json.dumps(_GOOD))
    out = await extract_menu_file(data=b"img", mime_type="image/jpeg", filename="p1.jpg",
                                  hints={"currency": "INR"}, router=router)
    assert out["ok"] is True
    assert out["items"][0]["name"] == "Paneer Tikka"
    assert out["items"][0]["category_name"] == "Starters"
    assert out["usage"] == {"model": "gemini-3.5-flash-lite", "provider": "gemini",
                            "tokens_in": 1032, "tokens_out": 790, "cost_usd": 0.0023}


async def test_call_uses_vision_route_schema_attachment_and_zero_temperature():
    router = _StubRouter(text=json.dumps(_GOOD))
    await extract_menu_file(data=b"img", mime_type="image/png", filename=None, hints=None, router=router)
    call = router.calls[0]
    assert call["task_type"] == "vision_extraction"
    assert call["response_schema"] is MENU_SCHEMA
    assert call["attachments"][0].data == b"img"
    assert call["attachments"][0].mime_type == "image/png"
    assert call["temperature"] == 0.0
    assert call["max_tokens"] == 16000


async def test_illegible_page_is_a_failure_with_issues():
    bad = {**_GOOD, "page_quality": {"legible": False, "issues": ["blur", "glare"]}}
    out = await extract_menu_file(data=b"x", mime_type="image/jpeg", filename=None, hints=None,
                                  router=_StubRouter(text=json.dumps(bad)))
    assert out["ok"] is False
    assert out["error_code"] == "unreadable"
    assert out["issues"] == ["blur", "glare"]
    assert out["usage"]["cost_usd"] == 0.0023


async def test_non_json_output_is_bad_output():
    out = await extract_menu_file(data=b"x", mime_type="image/jpeg", filename=None, hints=None,
                                  router=_StubRouter(text="Sure! Here is the menu:"))
    assert out == {"ok": False, "error_code": "bad_output",
                   "message": "Model output was not a JSON object",
                   "usage": out["usage"]}


async def test_json_array_is_bad_output():
    out = await extract_menu_file(data=b"x", mime_type="image/jpeg", filename=None, hints=None,
                                  router=_StubRouter(text="[]"))
    assert out["error_code"] == "bad_output"


async def test_router_exception_is_classified_not_raised():
    out = await extract_menu_file(data=b"x", mime_type="image/jpeg", filename=None, hints=None,
                                  router=_StubRouter(raises=_api_error(402, "credits depleted")))
    assert out["ok"] is False
    assert out["error_code"] == "provider_unavailable"


def test_classify_error_table():
    assert classify_error(AttachmentTooLargeError("big")) == "too_large"
    assert classify_error(ResponseIncompleteError("cut", tokens_in=1, tokens_out=1, cost_usd=0.0)) == "incomplete"
    assert classify_error(CircuitOpenError("gemini", 30)) == "provider_unavailable"
    assert classify_error(_api_error(402)) == "provider_unavailable"
    assert classify_error(_api_error(401)) == "provider_unavailable"
    assert classify_error(_api_error(403)) == "provider_unavailable"
    assert classify_error(_api_error(429)) == "rate_limited"
    # Credit exhaustion can also arrive as 429 RESOURCE_EXHAUSTED with a billing message.
    assert classify_error(_api_error(429, "Your prepayment credits are depleted")) == "provider_unavailable"
    assert classify_error(_api_error(500)) == "provider_error"
    assert classify_error(RuntimeError("Session cost budget exceeded: $0.51 >= $0.50.")) == "budget"
    assert classify_error(RuntimeError("No LLM provider available for task 'vision_extraction'.")) == "provider_unavailable"
    assert classify_error(ValueError("anything else")) == "provider_error"
```

Before running, confirm the two constructor signatures the table uses — adjust the test call (not the code) if they differ:

```bash
grep -n "class CircuitOpenError" -A6 src/agent/circuit_breaker.py
grep -n "class ResponseIncompleteError" -A14 src/llm/base.py
```

- [ ] **Step 2: Run to verify failure**

Run: `.venv/bin/python -m pytest tests/test_menu_extract.py -q`
Expected: `ModuleNotFoundError: No module named 'src.orchestrator.menu_extract'`.

- [ ] **Step 3: Implement**

```python
"""Photo → menu extraction for ONE uploaded file (spec §6).

Calls LLMRouter with task "vision_extraction" (Gemini, no fallback), parses the
structured output, and hands it to the deterministic post-processor. Never
raises for an expected failure: every one becomes {"ok": False, "error_code"},
because Node's brainClient turns any non-2xx into null and would lose the code.
"""

from __future__ import annotations

import json

import structlog
from google.genai import errors as genai_errors

from src.agent.circuit_breaker import CircuitOpenError
from src.llm.base import Attachment, AttachmentTooLargeError, ResponseIncompleteError
from src.orchestrator.menu_extract_post import normalise_page

log = structlog.get_logger()

# ~100 items ≈ 8k output tokens (slice spec §4); headroom for dense pages.
MAX_OUTPUT_TOKENS = 16000

_BILLING_WORDS = ("credit", "prepay", "billing")

SYSTEM_PROMPT = """You transcribe restaurant menus from photos or PDFs into structured data.

Rules:
- Transcribe only what is printed. Never invent an item, a category or a price.
- If a price cannot be read, set "price" to null and copy whatever is printed into "price_text".
- Always copy the printed price text exactly into "price_text" (e.g. "280/-", "Rs.90").
- Read multi-column layouts column by column. A category header governs the items beneath it in its own column.
- Size or portion columns (Half/Full, S/M/L, Regular/Large) are "variants" of one item, not separate items.
- "is_veg": true for a green dot/square veg mark, false for a red/brown non-veg mark, null when there is no mark.
- "confidence": 0 to 1, how sure you are that the item's name and price are read correctly.
- Ignore taxes and service-charge notes, phone numbers, addresses, offers and decorative text.
- Fill "page_quality" first. Set "legible" to false when the menu text cannot be read reliably
  (blur, glare, cropped, too small, handwritten), and list the reasons in "issues".
- Every "ref" is a short unique id you choose. Items point to categories with "category_ref";
  variants point to items with "item_ref".
"""

MENU_SCHEMA: dict = {
    "type": "object",
    "properties": {
        "page_quality": {
            "type": "object",
            "properties": {
                "legible": {"type": "boolean"},
                "issues": {
                    "type": "array",
                    "items": {"type": "string", "enum": [
                        "low_resolution", "blur", "glare", "cropped", "multi_column",
                        "handwritten", "decorative_font", "non_latin_script", "not_a_menu",
                    ]},
                },
            },
            "required": ["legible", "issues"],
        },
        "categories": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "ref": {"type": "string"},
                    "name": {"type": "string"},
                    "source_page": {"type": "integer"},
                },
                "required": ["ref", "name"],
            },
        },
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "ref": {"type": "string"},
                    "category_ref": {"type": "string"},
                    "name": {"type": "string"},
                    "description": {"type": "string", "nullable": True},
                    "price": {"type": "number", "nullable": True},
                    "price_text": {"type": "string", "nullable": True},
                    "is_veg": {"type": "boolean", "nullable": True},
                    "confidence": {"type": "number"},
                    "source_page": {"type": "integer"},
                },
                "required": ["ref", "category_ref", "name", "price", "confidence"],
            },
        },
        "variants": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "item_ref": {"type": "string"},
                    "label": {"type": "string"},
                    "price": {"type": "number", "nullable": True},
                },
                "required": ["item_ref", "label", "price"],
            },
        },
    },
    "required": ["page_quality", "categories", "items", "variants"],
}


def classify_error(exc: BaseException) -> str:
    if isinstance(exc, AttachmentTooLargeError):
        return "too_large"
    if isinstance(exc, ResponseIncompleteError):
        return "incomplete"
    if isinstance(exc, CircuitOpenError):
        return "provider_unavailable"
    if isinstance(exc, genai_errors.APIError):
        code = getattr(exc, "code", None)
        if code == 429:
            text = str(exc).lower()
            return "provider_unavailable" if any(w in text for w in _BILLING_WORDS) else "rate_limited"
        if code in (401, 402, 403):
            return "provider_unavailable"
        return "provider_error"
    message = str(exc)
    if message.startswith("Session cost budget exceeded"):
        return "budget"
    if message.startswith("No LLM provider available") or "cannot accept attachments" in message:
        return "provider_unavailable"
    return "provider_error"


def build_user_msg(hints: dict | None) -> str:
    hints = hints or {}
    currency = str(hints.get("currency") or "INR")[:8]
    return f"Extract every menu item from the attached file. Prices are in {currency}."


async def extract_menu_file(*, data: bytes, mime_type: str, filename: str | None,
                            hints: dict | None, router) -> dict:
    try:
        resp = await router.generate(
            "vision_extraction",
            SYSTEM_PROMPT,
            build_user_msg(hints),
            max_tokens=MAX_OUTPUT_TOKENS,
            temperature=0.0,
            attachments=[Attachment(data=data, mime_type=mime_type, filename=filename)],
            response_schema=MENU_SCHEMA,
        )
    except Exception as exc:  # noqa: BLE001 — every failure becomes a code
        code = classify_error(exc)
        log.warning("menu_extract_failed", error_code=code, error=str(exc)[:300], filename=filename)
        return {"ok": False, "error_code": code, "message": str(exc)[:300]}

    usage = {
        "model": resp.model, "provider": resp.provider,
        "tokens_in": resp.tokens_in, "tokens_out": resp.tokens_out, "cost_usd": resp.cost_usd,
    }
    try:
        raw = json.loads(resp.text)
    except ValueError:
        raw = None
    if not isinstance(raw, dict):
        return {"ok": False, "error_code": "bad_output",
                "message": "Model output was not a JSON object", "usage": usage}

    page = normalise_page(raw)
    if not page["page_quality"]["legible"]:
        return {"ok": False, "error_code": "unreadable", "message": "Page could not be read",
                "issues": page["page_quality"]["issues"], "usage": usage}
    return {"ok": True, **page, "usage": usage}
```

Adjust `test_illegible_page_is_a_failure_with_issues` only if needed — it asserts `issues` and `usage`, which the code above returns.

- [ ] **Step 4: Run to verify pass**

Run: `.venv/bin/python -m pytest tests/test_menu_extract.py tests/test_menu_extract_post.py -q`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/orchestrator/menu_extract.py sling-agentic-module/tests/test_menu_extract.py
git commit -m "feat(brain): menu extraction orchestrator with error mapping (#56)"
```

---

### Task 3: `POST /brain/menu/extract` route

**Files:**
- Create: `sling-agentic-module/src/routes/menu_extract.py`
- Modify: `sling-agentic-module/src/app.py` (import beside the other `from src.routes...` lines ~127–153; `include_router` beside ~155)
- Test: `sling-agentic-module/tests/test_menu_extract_route.py`

**Interfaces:**
- Consumes: `extract_menu_file` (Task 2); `LLMRouter` from `src.llm`.
- Produces (the Node contract): `POST /brain/menu/extract` body `{ restaurant_id: str, file_index: int 0–9, mime_type: "image/jpeg"|"image/png"|"image/webp"|"image/heic"|"image/heif"|"application/pdf", filename?: str, data_b64: str, hints?: {currency?: str} }` → 200 with Task 2's dict. 400 for invalid base64, 422 for schema violations.

- [ ] **Step 1: Write the failing tests**

```python
"""Route-level guarantees for POST /brain/menu/extract."""

from __future__ import annotations

import base64

from fastapi import FastAPI
from fastapi.testclient import TestClient

import src.routes.menu_extract as route_mod


class _FakeRouter:
    instances: list["_FakeRouter"] = []

    def __init__(self, *a, **kw):
        self.closed = False
        _FakeRouter.instances.append(self)

    async def close(self):
        self.closed = True


def _client(monkeypatch, result=None):
    _FakeRouter.instances = []
    seen = {}

    async def fake_extract(**kw):
        seen.update(kw)
        return result or {"ok": True, "page_quality": {"legible": True, "issues": []},
                          "categories": [], "items": [], "usage": {}}

    monkeypatch.setattr(route_mod, "LLMRouter", _FakeRouter)
    monkeypatch.setattr(route_mod, "extract_menu_file", fake_extract)
    app = FastAPI()
    app.include_router(route_mod.router)
    return TestClient(app), seen


def _body(**over):
    body = {"restaurant_id": "r1", "file_index": 0, "mime_type": "image/jpeg",
            "filename": "p1.jpg", "data_b64": base64.b64encode(b"jpegbytes").decode()}
    body.update(over)
    return body


def test_decodes_and_passes_bytes(monkeypatch):
    client, seen = _client(monkeypatch)
    res = client.post("/brain/menu/extract", json=_body())
    assert res.status_code == 200
    assert seen["data"] == b"jpegbytes"
    assert seen["mime_type"] == "image/jpeg"
    assert seen["filename"] == "p1.jpg"


def test_fresh_router_per_request_and_closed(monkeypatch):
    """Spec §5.4: never the process-wide marketing singleton."""
    client, _ = _client(monkeypatch)
    client.post("/brain/menu/extract", json=_body())
    client.post("/brain/menu/extract", json=_body())
    assert len(_FakeRouter.instances) == 2
    assert all(r.closed for r in _FakeRouter.instances)


def test_failure_result_is_still_200(monkeypatch):
    client, _ = _client(monkeypatch, result={"ok": False, "error_code": "rate_limited", "message": "x"})
    res = client.post("/brain/menu/extract", json=_body())
    assert res.status_code == 200
    assert res.json()["error_code"] == "rate_limited"


def test_invalid_base64_is_400(monkeypatch):
    client, _ = _client(monkeypatch)
    res = client.post("/brain/menu/extract", json=_body(data_b64="!!!not-base64!!!"))
    assert res.status_code == 400


def test_disallowed_mime_is_422(monkeypatch):
    client, _ = _client(monkeypatch)
    res = client.post("/brain/menu/extract", json=_body(mime_type="image/gif"))
    assert res.status_code == 422


def test_file_index_out_of_range_is_422(monkeypatch):
    client, _ = _client(monkeypatch)
    assert client.post("/brain/menu/extract", json=_body(file_index=10)).status_code == 422


def test_route_is_registered_on_the_app():
    from src.app import app
    assert any(getattr(r, "path", None) == "/brain/menu/extract" for r in app.routes)
```

- [ ] **Step 2: Run to verify failure**

Run: `.venv/bin/python -m pytest tests/test_menu_extract_route.py -q`
Expected: `ModuleNotFoundError: No module named 'src.routes.menu_extract'`.

- [ ] **Step 3: Implement the route**

```python
"""POST /brain/menu/extract — photo → menu extraction for one file (spec #56 §6).

Internal: Node's brainClient calls it over loopback like every /brain route.
Builds a FRESH LLMRouter per request. The lazy singleton in routes/marketing.py
has a per-instance budget that is effectively per-process; reusing it would
make extraction stop working after a few hundred stores until a restart.
"""

from __future__ import annotations

import base64
import binascii
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from src.llm import LLMRouter
from src.orchestrator.menu_extract import extract_menu_file

router = APIRouter()

# 12 MB raw (GeminiProvider._MAX_INLINE_BYTES) is ~16 MB base64; small slack.
MAX_B64_CHARS = 17 * 1024 * 1024


class MenuExtractRequest(BaseModel):
    restaurant_id: str = Field(..., min_length=1, max_length=64)
    file_index: int = Field(..., ge=0, le=9)
    mime_type: Literal["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"]
    filename: str | None = Field(None, max_length=255)
    data_b64: str = Field(..., min_length=1, max_length=MAX_B64_CHARS)
    hints: dict | None = None


@router.post("/brain/menu/extract")
async def menu_extract(req: MenuExtractRequest) -> dict:
    try:
        data = base64.b64decode(req.data_b64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="data_b64 is not valid base64")

    llm = LLMRouter()
    try:
        return await extract_menu_file(
            data=data, mime_type=req.mime_type, filename=req.filename,
            hints=req.hints, router=llm,
        )
    finally:
        await llm.close()
```

- [ ] **Step 4: Register in `src/app.py`**

After `from src.routes.finder import router as finder_router` add:

```python
from src.routes.menu_extract import router as menu_extract_router
```

After the last `app.include_router(...)` for brain routes add:

```python
app.include_router(menu_extract_router, tags=["brain"])
```

- [ ] **Step 5: Run to verify pass**

Run: `.venv/bin/python -m pytest tests/test_menu_extract_route.py tests/test_menu_extract.py tests/test_menu_extract_post.py tests/test_router_vision.py -q`
Expected: all pass (router-vision proves `TASK_ROUTING` untouched). If `test_route_is_registered_on_the_app` fails on import because `src.app` needs env at import, set the minimum env in that test with `monkeypatch.setenv` for whatever key the error names and re-run.

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/routes/menu_extract.py sling-agentic-module/src/app.py sling-agentic-module/tests/test_menu_extract_route.py
git commit -m "feat(brain): POST /brain/menu/extract (#56)"
```

---

## Milestone B — Backend models, routes, jobs

All server tests: `cd server && node --test <file>`. They use `mongodb-memory-server` like `src/scripts/grant-platform-health.test.js`. (Known local issue: some unrelated DB suites hang; run only the named files.)

### Task 4: Pin `importCsv` with a golden test and fix the null-price bug

**Files:**
- Test: `server/src/controllers/menuImportCsv.golden.test.js`
- Modify: `server/src/controllers/menu.controller.js` (the price-variant block inside `importCsv`, ~lines 651–669)

**Interfaces:**
- Produces: a golden test that Task 5 must keep green unchanged.

- [ ] **Step 1: Write the golden test (it will fail on the plain-price rows — that is the bug)**

```js
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Golden behaviour of importCsv. menuImport.service.js (Task 5) must keep every
// assertion here green without editing this file.
describe('importCsv golden', () => {
  let mongoServer, MenuItem, importCsv;
  const rid = new mongoose.Types.ObjectId();

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ importCsv } = await import('./menu.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await MenuItem.deleteMany({}); });

  async function run(csv, mode = 'merge') {
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: rid }, body: { csv, mode }, query: {} };
    let body, error;
    const res = { json: (b) => { body = b; }, status() { return this; } };
    await importCsv(req, res, (e) => { error = e; });
    return { body, error };
  }

  const HEADER = 'name,category,price,price_small,price_medium,price_large,isveg,spice_level,description';

  test('plain-price row creates one item with that price and no variants', async () => {
    const { body, error } = await run(`${HEADER}\nPaneer Tikka,Starters,280,,,,yes,medium,Smoky`);
    assert.equal(error, undefined);
    assert.deepEqual(body, { created: 1, updated: 0, errors: [] });
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Paneer Tikka' }).lean();
    assert.equal(item.price, 280);
    assert.equal(item.priceVariants, undefined);
    assert.equal(item.variantType, undefined);
    assert.equal(item.isVeg, true);
    assert.equal(item.spiceLevel, 'medium');
    assert.equal(item.description, 'Smoky');
    assert.equal(item.category, 'Starters');
  });

  test('S/M/L row becomes three portion variants priced from small', async () => {
    const { body } = await run(`${HEADER}\nCold Coffee,Drinks,120,120,150,180,veg,,`);
    assert.deepEqual(body, { created: 1, updated: 0, errors: [] });
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Cold Coffee' }).lean();
    assert.equal(item.price, 120);
    assert.equal(item.variantType, 'portion');
    assert.deepEqual(item.priceVariants.map((v) => [v.key, v.price]), [['small', 120], ['medium', 150], ['large', 180]]);
  });

  test('invalid rows are reported, not thrown', async () => {
    const { body } = await run(`${HEADER}\nBroken,Starters,abc,,,,,,\n,Mains,100,,,,,,`);
    assert.deepEqual(body, {
      created: 0, updated: 0,
      errors: [{ row: 2, message: 'valid price required' }, { row: 3, message: 'name and category required' }],
    });
  });

  test('isveg no → non-veg', async () => {
    await run(`${HEADER}\nChicken 65,Starters,320,,,,no,hot,`);
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Chicken 65' }).lean();
    assert.equal(item.isVeg, false);
  });

  test('merge updates the item matched by exact name + category', async () => {
    await MenuItem.create({ restaurantId: rid, name: 'Paneer Tikka', category: 'Starters', price: 250 });
    const { body } = await run(`${HEADER}\nPaneer Tikka,Starters,280,,,,yes,,`);
    assert.deepEqual(body, { created: 0, updated: 1, errors: [] });
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 1);
    assert.equal((await MenuItem.findOne({ restaurantId: rid }).lean()).price, 280);
  });

  // KNOWN BUG, deliberately not fixed in #56: AC/Non-AC rows set
  // variantType 'zone', which MenuItem's enum rejects. Pinned so a fix is a
  // deliberate edit of this test, not an accident.
  test('KNOWN BUG: AC/Non-AC row fails validation (variantType zone)', async () => {
    const { error } = await run('name,category,price,price_ac,price_non_ac\nDal,Mains,260,300,260');
    assert.equal(error?.name, 'ValidationError');
    assert.ok(error.errors.variantType);
  });
});
```

- [ ] **Step 2: Run to verify the bug**

Run: `cd server && node --test src/controllers/menuImportCsv.golden.test.js`
Expected: the plain-price, invalid-row-free, veg and merge tests FAIL (`ValidationError: price … required`); S/M/L also fails for the same reason on the preceding AC branch; KNOWN BUG passes.

- [ ] **Step 3: Fix the variant conditions** — in `importCsv`, replace the three `if/else if` conditions that start `if (!Number.isNaN(priceAc) && priceAc >= 0 && !Number.isNaN(priceNonAc) ...` with a null-safe check. Directly above that block add:

```js
      // `null >= 0` is true, so the old `!Number.isNaN(x) && x >= 0` accepted a
      // missing column as a price and built null-priced variants for every
      // plain row — which MenuItem then refused.
      const isPrice = (n) => n != null && !Number.isNaN(n) && n >= 0;
```

and change the conditions to:

```js
      if (isPrice(priceAc) && isPrice(priceNonAc)) {
        // unchanged body
      } else if (isPrice(priceSmall) && isPrice(priceMedium) && isPrice(priceLarge)) {
        // unchanged body
      } else if (isPrice(priceAc)) {
        // unchanged body
      }
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/controllers/menuImportCsv.golden.test.js`
Expected: 6/6 pass.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/menu.controller.js server/src/controllers/menuImportCsv.golden.test.js
git commit -m "fix(menu): importCsv no longer builds null-priced variants for plain rows

\`null >= 0\` is true, so a row without AC/size columns got priceVariants
of null prices and failed MenuItem validation. Golden test pins current
behaviour ahead of the #56 extraction; the AC/Non-AC 'zone' variantType
failure is pinned as a known bug, not fixed here."
```

---

### Task 5: Extract `menuImport.service.js` from `importCsv`

**Files:**
- Create: `server/src/services/menuImport.service.js`
- Modify: `server/src/controllers/menu.controller.js` (remove `parseBool`, `parseIsVeg`, `getRowVal` and the body of `importCsv`'s loop; import from the service)
- Test: `server/src/services/menuImport.service.test.js`

**Interfaces:**
- Consumes: Task 4's golden test (must pass unmodified).
- Produces:
  - `parseBool(val, defaultValue)`, `parseIsVeg(val)`, `getRowVal(row, ...keys)` — moved verbatim.
  - `buildMenuItemPayload(row, restaurantId) -> { payload } | { error: string }` — the per-row mapping, error messages unchanged (`'name and category required'`, `'valid price required'`). **New:** if `Array.isArray(row.priceVariants) && row.priceVariants.length >= 2`, use them (`{ key, label, price: Number(price) }`) with `variantType: 'portion'`, `price` = first variant's price.
  - `buildMergeUpdate(payload, existing) -> object` — today's `update` object, verbatim.
  - `upsertMenuItemPayloads(restaurantId, entries, { mode = 'merge', importId = null, originKind = null } = {}) -> Promise<{ created, updated, createdIds, updatedSnapshots }>` where `entries = [{ payload, matchId? }]`. `matchId` → update by `_id` (scoped to `restaurantId`) instead of exact name+category. With `importId`, **created** payloads get `dataOrigin: { kind: originKind, importId, importedAt: new Date() }`; updates never do. `updatedSnapshots = [{ menuItemId, before }]` where `before` has exactly the keys of the update, from the existing document.

- [ ] **Step 1: Write the failing service tests**

```js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('menuImport.service', () => {
  let mongoServer, MenuItem, svc;
  const rid = new mongoose.Types.ObjectId();

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MenuItem = (await import('../models/MenuItem.js')).default;
    svc = await import('./menuImport.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await MenuItem.deleteMany({}); });

  test('buildMenuItemPayload accepts explicit priceVariants as portion', () => {
    const { payload } = svc.buildMenuItemPayload({
      name: 'Dal', category: 'Mains', price: '180',
      priceVariants: [{ key: 'half', label: 'Half', price: 180 }, { key: 'full', label: 'Full', price: '320' }],
    }, rid);
    assert.equal(payload.variantType, 'portion');
    assert.equal(payload.price, 180);
    assert.deepEqual(payload.priceVariants, [
      { key: 'half', label: 'Half', price: 180 },
      { key: 'full', label: 'Full', price: 320 },
    ]);
  });

  test('buildMenuItemPayload reports the same errors as importCsv', () => {
    assert.deepEqual(svc.buildMenuItemPayload({ name: '', category: 'X', price: '1' }, rid), { error: 'name and category required' });
    assert.deepEqual(svc.buildMenuItemPayload({ name: 'A', category: 'X', price: 'abc' }, rid), { error: 'valid price required' });
  });

  test('importId stamps created items only; updates get a before-snapshot', async () => {
    const existing = await MenuItem.create({ restaurantId: rid, name: 'Tikka', category: 'Starters', price: 250 });
    const importId = new mongoose.Types.ObjectId();
    const a = svc.buildMenuItemPayload({ name: 'Tikka', category: 'Starters', price: '280' }, rid).payload;
    const b = svc.buildMenuItemPayload({ name: 'Naan', category: 'Breads', price: '40' }, rid).payload;

    const r = await svc.upsertMenuItemPayloads(rid, [{ payload: a }, { payload: b }], { importId, originKind: 'photo' });

    assert.equal(r.created, 1);
    assert.equal(r.updated, 1);
    const naan = await MenuItem.findOne({ name: 'Naan' }).lean();
    assert.equal(String(naan.dataOrigin.importId), String(importId));
    assert.equal(naan.dataOrigin.kind, 'photo');
    assert.deepEqual(r.createdIds.map(String), [String(naan._id)]);
    const tikka = await MenuItem.findById(existing._id).lean();
    assert.equal(tikka.dataOrigin?.importId, undefined);
    assert.equal(tikka.price, 280);
    assert.equal(String(r.updatedSnapshots[0].menuItemId), String(existing._id));
    assert.equal(r.updatedSnapshots[0].before.price, 250);
    assert.deepEqual(Object.keys(r.updatedSnapshots[0].before).sort(),
      Object.keys(svc.buildMergeUpdate(a, existing.toObject())).sort());
  });

  test('matchId updates that item even when name/category casing differs', async () => {
    const existing = await MenuItem.create({ restaurantId: rid, name: 'Paneer Tikka', category: 'Starters', price: 250 });
    const payload = svc.buildMenuItemPayload({ name: 'paneer tikka', category: 'STARTERS', price: '300' }, rid).payload;
    const r = await svc.upsertMenuItemPayloads(rid, [{ payload, matchId: existing._id }]);
    assert.equal(r.updated, 1);
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 1);
    assert.equal((await MenuItem.findById(existing._id).lean()).price, 300);
  });

  test('matchId from another restaurant is ignored (falls back to create)', async () => {
    const other = await MenuItem.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'X', category: 'Y', price: 1 });
    const payload = svc.buildMenuItemPayload({ name: 'X', category: 'Y', price: '5' }, rid).payload;
    const r = await svc.upsertMenuItemPayloads(rid, [{ payload, matchId: other._id }]);
    assert.equal(r.created, 1);
    assert.equal((await MenuItem.findById(other._id).lean()).price, 1);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/menuImport.service.test.js`
Expected: `Cannot find module '.../menuImport.service.js'`.

- [ ] **Step 3: Create the service.** Move `parseBool`, `parseIsVeg`, `getRowVal` from `menu.controller.js` verbatim and export them. Build `buildMenuItemPayload` from `importCsv`'s loop body (from `const name = getRowVal(row, 'name', 'item')` through the `payload` object), returning `{ error }` where the loop pushed an error and `{ payload }` at the end. Insert the explicit-variants branch **before** the AC/size branches:

```js
  let priceVariants;
  let explicitVariantType;
  if (Array.isArray(row.priceVariants) && row.priceVariants.length >= 2) {
    priceVariants = row.priceVariants.map((v) => ({ key: String(v.key), label: String(v.label), price: Number(v.price) }));
    if (priceVariants.some((v) => !isPrice(v.price))) return { error: 'valid price required' };
    explicitVariantType = 'portion';
  } else {
    // the fixed AC / S-M-L / AC-only branches from Task 4, unchanged
  }
```

and set `variantType: explicitVariantType ?? (the existing expression)`. `buildMergeUpdate(payload, existing)` returns the existing `update` object literal verbatim. Then:

```js
export async function upsertMenuItemPayloads(restaurantId, entries, { mode = 'merge', importId = null, originKind = null } = {}) {
  let created = 0;
  let updated = 0;
  const createdIds = [];
  const updatedSnapshots = [];

  for (const { payload, matchId } of entries) {
    if (mode === 'merge') {
      const existing = matchId
        ? await MenuItem.findOne({ _id: matchId, restaurantId })
        : await MenuItem.findOne({ restaurantId, name: payload.name, category: payload.category });
      if (existing) {
        const update = buildMergeUpdate(payload, existing);
        const current = existing.toObject();
        const before = Object.fromEntries(Object.keys(update).map((k) => [k, current[k] ?? null]));
        await MenuItem.updateOne({ _id: existing._id }, { $set: update });
        updatedSnapshots.push({ menuItemId: existing._id, before });
        updated++;
        continue;
      }
    }
    const doc = importId
      ? { ...payload, dataOrigin: { kind: originKind, importId, importedAt: new Date() } }
      : payload;
    const item = await MenuItem.create(doc);
    createdIds.push(item._id);
    created++;
  }
  return { created, updated, createdIds, updatedSnapshots };
}
```

- [ ] **Step 4: Rewrite `importCsv`** to use the service, keeping its request/response contract:

```js
export async function importCsv(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const csvRaw = req.body?.csv ?? req.body?.data;
    const mode = (req.body?.mode ?? req.query?.mode ?? 'merge').toLowerCase() === 'replace' ? 'replace' : 'merge';
    if (!csvRaw || typeof csvRaw !== 'string') {
      return res.status(400).json({ error: 'Request body must include csv (string)' });
    }
    const { rows } = parseCSV(csvRaw);
    const errors = [];
    if (mode === 'replace') {
      await MenuItem.deleteMany({ restaurantId });
    }
    const entries = [];
    rows.forEach((row, rowIndex) => {
      const built = buildMenuItemPayload(row, restaurantId);
      if (built.error) errors.push({ row: rowIndex + 2, message: built.error });
      else entries.push({ payload: built.payload });
    });
    const { created, updated } = await upsertMenuItemPayloads(restaurantId, entries, { mode });
    res.json({ created, updated, errors });
  } catch (err) {
    next(err);
  }
}
```

Add `import { buildMenuItemPayload, upsertMenuItemPayloads } from '../services/menuImport.service.js';` and delete the moved helpers from the controller. Before deleting, confirm nothing else in the controller uses them: `grep -n "parseBool\|parseIsVeg\|getRowVal" src/controllers/menu.controller.js` must show only the import line afterwards.

Note one ordering change: the old loop wrote row by row, interleaving errors and writes; the new code validates all rows, then writes. The response is identical; only a crash mid-import differs (earlier rows no longer written before a later row's validation error — which never happens, since validation errors are collected, not thrown).

- [ ] **Step 5: Run to verify pass**

Run: `cd server && node --test src/services/menuImport.service.test.js src/controllers/menuImportCsv.golden.test.js`
Expected: all pass, golden file unmodified (`git diff --stat src/controllers/menuImportCsv.golden.test.js` empty).

- [ ] **Step 6: Commit**

```bash
git add server/src/services/menuImport.service.js server/src/services/menuImport.service.test.js server/src/controllers/menu.controller.js
git commit -m "refactor(menu): extract importCsv mapping + merge into menuImport.service (#56)"
```

---

### Task 6: `MenuExtraction` model + `'photo'` origin

**Files:**
- Create: `server/src/models/MenuExtraction.js`
- Modify: `server/src/models/MenuItem.js` (`dataOrigin.kind` enum, ~line 194)
- Test: `server/src/models/menuExtraction.model.test.js`

**Interfaces:**
- Produces: `MenuExtraction` with `status ∈ extracting | review | committing | committed | undoing | undone`; `files[]` with `status ∈ queued | extracting | done | failed`, `error`, `issues`, `result`, `usage`, `attempts`, `queuedAt`, `startedAt`, `finishedAt`, `name`, `mime`, `size`, `sha256`, `storageKey`, `url`; `draft: { rows, fileIndexes, savedAt }`; `commit: { connectImportId, created, updated, skipped, committedAt, committedBy, updatedSnapshots }`; `totals: { costUsd, tokensIn, tokensOut }`; `filesPurgedAt`.

- [ ] **Step 1: Write the failing test**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

test('MenuItem accepts dataOrigin.kind photo', async () => {
  const MenuItem = (await import('./MenuItem.js')).default;
  const doc = new MenuItem({ restaurantId: new mongoose.Types.ObjectId(), name: 'A', category: 'B', price: 1,
    dataOrigin: { kind: 'photo' } });
  assert.equal(doc.validateSync()?.errors?.['dataOrigin.kind'], undefined);
});

test('MenuExtraction defaults and enums', async () => {
  const MenuExtraction = (await import('./MenuExtraction.js')).default;
  const job = new MenuExtraction({ restaurantId: new mongoose.Types.ObjectId(), files: [{ name: 'p.jpg', mime: 'image/jpeg' }] });
  assert.equal(job.validateSync(), undefined);
  assert.equal(job.status, 'extracting');
  assert.equal(job.files[0].status, 'queued');
  assert.equal(job.files[0].attempts, 0);
  assert.equal(job.totals.costUsd, 0);
  job.status = 'nope';
  assert.ok(job.validateSync().errors.status);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/models/menuExtraction.model.test.js`
Expected: FAIL — `photo` not in enum; `MenuExtraction.js` not found.

- [ ] **Step 3: Implement.** In `MenuItem.js` change the enum to `['native', 'petpooja', 'tmbill', 'dotpe', 'posist', 'ristro365', 'other', 'photo']`. Create:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/** One uploaded file of a photo → menu extraction job (spec #56 §7.1). */
const ExtractionFileSchema = new Schema({
  name: String,
  mime: String,
  size: Number,
  sha256: String,
  storageKey: { type: String, default: null },
  url: { type: String, default: null },
  status: { type: String, enum: ['queued', 'extracting', 'done', 'failed'], default: 'queued' },
  error: { type: String, default: null },
  issues: { type: [String], default: undefined },
  result: { type: Schema.Types.Mixed, default: null },
  usage: { type: Schema.Types.Mixed, default: null },
  attempts: { type: Number, default: 0 },
  queuedAt: Date,
  startedAt: Date,
  finishedAt: Date,
}, { _id: false });

const MenuExtractionSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  status: {
    type: String,
    enum: ['extracting', 'review', 'committing', 'committed', 'undoing', 'undone'],
    default: 'extracting',
    index: true,
  },
  files: { type: [ExtractionFileSchema], default: [] },
  draft: {
    rows: { type: [Schema.Types.Mixed], default: undefined },
    fileIndexes: { type: [Number], default: undefined },
    savedAt: Date,
  },
  commit: {
    connectImportId: { type: Schema.Types.ObjectId, ref: 'ConnectImport' },
    created: Number,
    updated: Number,
    skipped: Number,
    committedAt: Date,
    committedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    updatedSnapshots: { type: [Schema.Types.Mixed], default: undefined },
  },
  totals: {
    costUsd: { type: Number, default: 0 },
    tokensIn: { type: Number, default: 0 },
    tokensOut: { type: Number, default: 0 },
  },
  filesPurgedAt: Date,
}, { timestamps: true });

MenuExtractionSchema.index({ restaurantId: 1, createdAt: -1 });

export default mongoose.model('MenuExtraction', MenuExtractionSchema);
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/models/menuExtraction.model.test.js`
Expected: 2/2 pass.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/MenuExtraction.js server/src/models/MenuItem.js server/src/models/menuExtraction.model.test.js
git commit -m "feat(menu): MenuExtraction model and 'photo' data origin (#56)"
```

---

### Task 7: Review rows (pure) — cross-file merge, catalog matching, commit mapping

**Files:**
- Create: `server/src/services/menuExtraction/reviewRows.js`
- Test: `server/src/services/menuExtraction/reviewRows.test.js`

**Interfaces:**
- Consumes: brain item shape (Task 1/2): `{ ref, category_name, name, description, price, price_text, is_veg, confidence, source_page, variants:[{key,label,price}], warnings:[] }`.
- Produces:
  - `normKey(s) -> string` (lowercase, trimmed, whitespace collapsed).
  - `buildReviewRows(files, { skipFileIndexes = [], existingRows = [] } = {}) -> Row[]` where `files` is `MenuExtraction.files` (only `status: 'done'` with `result` are used). `Row = { rowId: '<fileIndex>:<ref>', fileIndex, sourcePage, include, category, name, description, price, priceText, variants, isVeg, confidence, warnings }`. Cross-file duplicates by `(normKey(category), normKey(name))` keep the higher-confidence row; rows already in `existingRows` (same key) are not re-added. Category casing unified to the first-seen spelling. `include` defaults to `price != null`.
  - `annotateMatches(rows, catalog) -> Row[]` adding `match: 'new'|'update'`, `matchId`, `currentPrice`, and rewriting `category` to the catalog's spelling when it matches case-insensitively. `catalog = [{ _id, name, category, price }]`.
  - `rowToImportRow(row) -> object` for `buildMenuItemPayload`: `{ name, category, price: String(...), description, isveg: 'yes'|'no', priceVariants? }`.
  - `commitBlockers(rows) -> { noPrice: number, vegUnknown: number }` over included rows.

- [ ] **Step 1: Write the failing tests**

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildReviewRows, annotateMatches, rowToImportRow, commitBlockers, normKey } from './reviewRows.js';

const item = (ref, name, over = {}) => ({
  ref, category_name: 'Starters', name, description: null, price: 100, price_text: '100',
  is_veg: true, confidence: 0.9, source_page: 1, variants: [], warnings: [], ...over,
});
const done = (items) => ({ status: 'done', result: { items } });

describe('buildReviewRows', () => {
  test('rows carry file index, ref-based id and include=price present', () => {
    const rows = buildReviewRows([done([item('i1', 'Tikka'), item('i2', 'Soup', { price: null })])]);
    assert.deepEqual(rows.map((r) => [r.rowId, r.fileIndex, r.include]), [['0:i1', 0, true], ['0:i2', 0, false]]);
  });

  test('failed/queued files contribute nothing', () => {
    const rows = buildReviewRows([{ status: 'failed', result: null }, done([item('i1', 'Tikka')])]);
    assert.deepEqual(rows.map((r) => r.rowId), ['1:i1']);
  });

  test('same dish on two photos keeps the higher-confidence row', () => {
    const rows = buildReviewRows([
      done([item('a', 'Paneer Tikka', { confidence: 0.7 })]),
      done([item('b', 'paneer tikka', { category_name: 'STARTERS', confidence: 0.95 })]),
    ]);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].rowId, '1:b');
  });

  test('category casing unified to first seen', () => {
    const rows = buildReviewRows([done([item('a', 'A')]), done([item('b', 'B', { category_name: 'STARTERS' })])]);
    assert.deepEqual(rows.map((r) => r.category), ['Starters', 'Starters']);
  });

  test('skipFileIndexes and existingRows are respected', () => {
    const files = [done([item('a', 'A')]), done([item('b', 'B')])];
    const existing = [{ category: 'Starters', name: 'B' }];
    assert.deepEqual(buildReviewRows(files, { skipFileIndexes: [0], existingRows: existing }), []);
  });
});

describe('annotateMatches', () => {
  const catalog = [{ _id: 'm1', name: 'Paneer Tikka', category: 'Starters', price: 250 }];

  test('case-insensitive match marks update and adopts catalog spelling', () => {
    const [row] = annotateMatches([{ name: 'paneer tikka', category: 'STARTERS' }], catalog);
    assert.equal(row.match, 'update');
    assert.equal(row.matchId, 'm1');
    assert.equal(row.currentPrice, 250);
    assert.equal(row.category, 'Starters');
  });

  test('category-only match adopts spelling but stays new', () => {
    const [row] = annotateMatches([{ name: 'Naan', category: 'starters' }], catalog);
    assert.equal(row.match, 'new');
    assert.equal(row.matchId, null);
    assert.equal(row.category, 'Starters');
  });
});

describe('rowToImportRow / commitBlockers', () => {
  test('maps variants and veg', () => {
    const r = rowToImportRow({ name: 'Dal', category: 'Mains', price: 180, description: null, isVeg: false,
      variants: [{ key: 'half', label: 'Half', price: 180 }, { key: 'full', label: 'Full', price: 320 }] });
    assert.deepEqual(r, { name: 'Dal', category: 'Mains', price: '180', description: '', isveg: 'no',
      priceVariants: [{ key: 'half', label: 'Half', price: 180 }, { key: 'full', label: 'Full', price: 320 }] });
  });

  test('blockers count only included rows', () => {
    const rows = [
      { include: true, price: null, variants: [], isVeg: true },
      { include: true, price: 10, variants: [], isVeg: null },
      { include: false, price: null, variants: [], isVeg: null },
    ];
    assert.deepEqual(commitBlockers(rows), { noPrice: 1, vegUnknown: 1 });
  });

  test('normKey', () => {
    assert.equal(normKey('  Paneer   TIKKA '), 'paneer tikka');
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/menuExtraction/reviewRows.test.js`
Expected: module not found.

- [ ] **Step 3: Implement**

```js
// Pure transforms between brain results, review rows and import rows (spec #56 §6.4, §7.2).

export const normKey = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const rowKey = (category, name) => `${normKey(category)}\u0000${normKey(name)}`;

export function buildReviewRows(files, { skipFileIndexes = [], existingRows = [] } = {}) {
  const skip = new Set(skipFileIndexes);
  const taken = new Set(existingRows.map((r) => rowKey(r.category, r.name)));
  const categorySpelling = new Map(existingRows.map((r) => [normKey(r.category), r.category]));
  const byKey = new Map();

  files.forEach((file, fileIndex) => {
    if (skip.has(fileIndex) || file?.status !== 'done' || !file.result) return;
    for (const it of file.result.items || []) {
      const catNorm = normKey(it.category_name);
      if (!categorySpelling.has(catNorm)) categorySpelling.set(catNorm, it.category_name);
      const key = rowKey(it.category_name, it.name);
      if (taken.has(key)) continue;
      const row = {
        rowId: `${fileIndex}:${it.ref}`,
        fileIndex,
        sourcePage: it.source_page ?? null,
        include: it.price != null,
        category: categorySpelling.get(catNorm),
        name: it.name,
        description: it.description ?? null,
        price: it.price ?? null,
        priceText: it.price_text ?? null,
        variants: it.variants || [],
        isVeg: typeof it.is_veg === 'boolean' ? it.is_veg : null,
        confidence: it.confidence ?? 0,
        warnings: it.warnings || [],
      };
      const prev = byKey.get(key);
      if (!prev || row.confidence > prev.confidence) byKey.set(key, row);
    }
  });
  return [...byKey.values()];
}

export function annotateMatches(rows, catalog) {
  const categories = new Map(catalog.map((c) => [normKey(c.category), c.category]));
  const items = new Map(catalog.map((c) => [rowKey(c.category, c.name), c]));
  return rows.map((row) => {
    const hit = items.get(rowKey(row.category, row.name));
    return {
      ...row,
      category: categories.get(normKey(row.category)) ?? row.category,
      match: hit ? 'update' : 'new',
      matchId: hit ? hit._id : null,
      currentPrice: hit ? hit.price : null,
    };
  });
}

export function rowToImportRow(row) {
  const variants = Array.isArray(row.variants) ? row.variants : [];
  const price = row.price ?? variants[0]?.price;
  const out = {
    name: String(row.name ?? '').trim(),
    category: String(row.category ?? '').trim(),
    price: price == null ? '' : String(price),
    description: row.description ? String(row.description) : '',
    isveg: row.isVeg === false ? 'no' : 'yes',
  };
  if (variants.length >= 2) out.priceVariants = variants.map(({ key, label, price: p }) => ({ key, label, price: p }));
  return out;
}

export function commitBlockers(rows) {
  const included = rows.filter((r) => r.include);
  return {
    noPrice: included.filter((r) => r.price == null && !(r.variants?.length)).length,
    vegUnknown: included.filter((r) => typeof r.isVeg !== 'boolean').length,
  };
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/menuExtraction/reviewRows.test.js`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/menuExtraction/
git commit -m "feat(menu): review-row merge, catalog matching and commit mapping (#56)"
```

---

### Task 8: Job runner, brain client call, stale sweep, per-job cap

**Files:**
- Create: `server/src/services/menuExtraction/deps.js`, `server/src/services/menuExtraction/runner.js`
- Modify: `server/src/services/brainClient.js` (timeout constant near line 30; `extractMenu` in the `brain` object at line 197)
- Test: `server/src/services/menuExtraction/runner.test.js`

**Interfaces:**
- Consumes: `MenuExtraction` (Task 6); brain contract (Task 3).
- Produces:
  - `deps` — mutable test seam: `{ extract(body), putObject({key, body, contentType}), deleteObject(key), fetchBytes(url) }`.
  - `JOB_BUDGET_USD = 0.5`, `STALE_MS = 600000`, `CONCURRENCY = 3`.
  - `runFile(jobId, index, bytes) -> Promise<void>`; `runJob(jobId, buffers: Buffer[]) -> Promise<void>`; `finalizeIfDone(jobId)`; `sweepStale({ now } = {}) -> Promise<number>` (files failed).
  - `brain.extractMenu(body)` → brain JSON or `null`.

- [ ] **Step 1: Add the brain client call**

In `brainClient.js` beside the other timeouts:

```js
/** Photo → menu extraction: one file, Gemini vision + provider retries. */
const BRAIN_MENU_EXTRACT_TIMEOUT_MS = 120000;
```

In `export const brain = {`:

```js
  extractMenu: (body) => post('/brain/menu/extract', body, BRAIN_MENU_EXTRACT_TIMEOUT_MS),
```

- [ ] **Step 2: Create `deps.js`**

```js
// Every I/O edge of menu extraction goes through this object so tests can
// replace it (ESM exports cannot be stubbed; object properties can).
import { brain } from '../brainClient.js';
import { putPublicObject, deletePublicObject } from '../storage.service.js';

export const deps = {
  extract: (body) => brain.extractMenu(body),
  putObject: (args) => putPublicObject(args),
  deleteObject: (key) => deletePublicObject(key),
  fetchBytes: async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`fetch ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  },
};
```

- [ ] **Step 3: Write the failing runner tests**

```js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('menu extraction runner', () => {
  let mongoServer, MenuExtraction, runner, deps;
  const rid = new mongoose.Types.ObjectId();
  const ok = (cost = 0.002) => ({ ok: true, page_quality: { legible: true, issues: [] }, categories: [],
    items: [{ ref: 'i1', name: 'Tikka' }], usage: { cost_usd: cost, tokens_in: 10, tokens_out: 5 } });

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MenuExtraction = (await import('../../models/MenuExtraction.js')).default;
    runner = await import('./runner.js');
    ({ deps } = await import('./deps.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await MenuExtraction.deleteMany({}); });

  const makeJob = (n = 1, over = {}) => MenuExtraction.create({
    restaurantId: rid,
    files: Array.from({ length: n }, (_, i) => ({ name: `p${i}.jpg`, mime: 'image/jpeg', queuedAt: new Date() })),
    ...over,
  });

  test('success stores result, usage, totals and moves the job to review', async () => {
    const calls = [];
    deps.extract = async (body) => { calls.push(body); return ok(); };
    const job = await makeJob(2);
    await runner.runJob(job._id, [Buffer.from('a'), Buffer.from('b')]);
    const after = await MenuExtraction.findById(job._id).lean();
    assert.equal(after.status, 'review');
    assert.deepEqual(after.files.map((f) => f.status), ['done', 'done']);
    assert.equal(after.files[0].result.items[0].name, 'Tikka');
    assert.equal(after.files[0].attempts, 1);
    assert.ok(Math.abs(after.totals.costUsd - 0.004) < 1e-9);
    assert.equal(calls[0].data_b64, Buffer.from('a').toString('base64'));
    assert.equal(calls[0].mime_type, 'image/jpeg');
    assert.equal(calls[1].file_index, 1);
  });

  test('brain failure codes and unreachable brain become failed files', async () => {
    const answers = [{ ok: false, error_code: 'unreadable', issues: ['blur'] }, null];
    deps.extract = async () => answers.shift();
    const job = await makeJob(2);
    await runner.runJob(job._id, [Buffer.from('a'), Buffer.from('b')]);
    const after = await MenuExtraction.findById(job._id).lean();
    assert.deepEqual(after.files.map((f) => [f.status, f.error]), [['failed', 'unreadable'], ['failed', 'brain_unreachable']]);
    assert.deepEqual(after.files[0].issues, ['blur']);
    assert.equal(after.status, 'review');
  });

  test('a thrown extract is brain_unreachable, not a crash', async () => {
    deps.extract = async () => { throw new Error('boom'); };
    const job = await makeJob(1);
    await runner.runJob(job._id, [Buffer.from('a')]);
    assert.equal((await MenuExtraction.findById(job._id).lean()).files[0].error, 'brain_unreachable');
  });

  test('per-job cap: files after the job reaches $0.50 fail with budget, no call made', async () => {
    let n = 0;
    deps.extract = async () => { n++; return ok(); };
    const job = await makeJob(1, { totals: { costUsd: 0.5 } });
    await runner.runJob(job._id, [Buffer.from('a')]);
    const after = await MenuExtraction.findById(job._id).lean();
    assert.equal(n, 0);
    assert.equal(after.files[0].error, 'budget');
  });

  test('at most 3 files in flight', async () => {
    let inFlight = 0; let peak = 0;
    deps.extract = async () => { inFlight++; peak = Math.max(peak, inFlight); await new Promise((r) => setTimeout(r, 20)); inFlight--; return ok(); };
    const job = await makeJob(7);
    await runner.runJob(job._id, Array.from({ length: 7 }, () => Buffer.from('x')));
    assert.equal(peak, 3);
  });

  test('sweepStale fails old extracting and queued files and finalizes', async () => {
    const old = new Date(Date.now() - 11 * 60 * 1000);
    const job = await MenuExtraction.create({ restaurantId: rid, files: [
      { name: 'a', status: 'extracting', startedAt: old },
      { name: 'b', status: 'queued', queuedAt: old },
      { name: 'c', status: 'done', result: { items: [] } },
    ] });
    const fresh = await MenuExtraction.create({ restaurantId: rid, files: [{ name: 'd', status: 'extracting', startedAt: new Date() }] });
    const n = await runner.sweepStale();
    assert.equal(n, 2);
    const after = await MenuExtraction.findById(job._id).lean();
    assert.deepEqual(after.files.map((f) => f.error), ['interrupted', 'interrupted', null]);
    assert.equal(after.status, 'review');
    assert.equal((await MenuExtraction.findById(fresh._id).lean()).status, 'extracting');
  });
});
```

- [ ] **Step 4: Run to verify failure**

Run: `cd server && node --test src/services/menuExtraction/runner.test.js`
Expected: `Cannot find module './runner.js'`.

- [ ] **Step 5: Implement `runner.js`**

```js
// In-process job runner for photo → menu extraction (spec #56 §5.3).
// Each file's result is written as it lands, so a restart loses at most the
// files in flight — sweepStale() marks those 'interrupted' for a retry.
import MenuExtraction from '../../models/MenuExtraction.js';
import { deps } from './deps.js';

export const JOB_BUDGET_USD = 0.5;
export const STALE_MS = 10 * 60 * 1000;
export const CONCURRENCY = 3;

const f = (i, field) => `files.${i}.${field}`;

async function failFile(jobId, index, error, extra = {}) {
  await MenuExtraction.updateOne({ _id: jobId }, {
    $set: { [f(index, 'status')]: 'failed', [f(index, 'error')]: error, [f(index, 'finishedAt')]: new Date(), ...extra },
  });
}

export async function runFile(jobId, index, bytes) {
  const job = await MenuExtraction.findById(jobId).select('restaurantId files totals').lean();
  if (!job) return;
  const file = job.files[index];
  if ((job.totals?.costUsd || 0) >= JOB_BUDGET_USD) {
    await failFile(jobId, index, 'budget');
    console.error(`[menu-extraction] job ${jobId} hit the $${JOB_BUDGET_USD} cap`);
    return;
  }

  await MenuExtraction.updateOne({ _id: jobId }, {
    $set: { [f(index, 'status')]: 'extracting', [f(index, 'startedAt')]: new Date(), [f(index, 'error')]: null },
    $inc: { [f(index, 'attempts')]: 1 },
  });

  let res = null;
  try {
    res = await deps.extract({
      restaurant_id: String(job.restaurantId),
      file_index: index,
      mime_type: file.mime,
      filename: file.name,
      data_b64: bytes.toString('base64'),
      hints: { currency: 'INR' },
    });
  } catch (err) {
    console.error('[menu-extraction] extract threw:', err.message);
  }

  const usage = res?.usage || null;
  const inc = usage
    ? { 'totals.costUsd': usage.cost_usd || 0, 'totals.tokensIn': usage.tokens_in || 0, 'totals.tokensOut': usage.tokens_out || 0 }
    : {};

  if (res?.ok) {
    const { page_quality, categories, items } = res;
    await MenuExtraction.updateOne({ _id: jobId }, {
      $set: {
        [f(index, 'status')]: 'done',
        [f(index, 'result')]: { page_quality, categories, items },
        [f(index, 'usage')]: usage,
        [f(index, 'issues')]: page_quality?.issues || [],
        [f(index, 'finishedAt')]: new Date(),
      },
      ...(usage ? { $inc: inc } : {}),
    });
    return;
  }
  await failFile(jobId, index, res ? res.error_code || 'provider_error' : 'brain_unreachable', {
    [f(index, 'issues')]: res?.issues || [],
    [f(index, 'usage')]: usage,
  });
  if (usage) await MenuExtraction.updateOne({ _id: jobId }, { $inc: inc });
}

export async function finalizeIfDone(jobId) {
  await MenuExtraction.updateOne(
    { _id: jobId, status: 'extracting', files: { $not: { $elemMatch: { status: { $in: ['queued', 'extracting'] } } } } },
    { $set: { status: 'review' } }
  );
}

/** @param {Buffer[]} buffers index-aligned with job.files; null entries are skipped */
export async function runJob(jobId, buffers) {
  const queue = buffers.map((b, i) => [i, b]).filter(([, b]) => b);
  const worker = async () => {
    while (queue.length) {
      const [i, bytes] = queue.shift();
      await runFile(jobId, i, bytes);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
  await finalizeIfDone(jobId);
}

export async function sweepStale({ now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - STALE_MS);
  const stuck = { $or: [
    { status: 'extracting', startedAt: { $lt: cutoff } },
    { status: 'queued', queuedAt: { $lt: cutoff } },
  ] };
  const jobs = await MenuExtraction.find({ status: 'extracting', files: { $elemMatch: stuck } }).select('files').lean();
  let failed = 0;
  for (const job of jobs) {
    const set = {};
    job.files.forEach((file, i) => {
      const old = (file.status === 'extracting' && file.startedAt < cutoff) || (file.status === 'queued' && file.queuedAt < cutoff);
      if (old) {
        set[f(i, 'status')] = 'failed';
        set[f(i, 'error')] = 'interrupted';
        set[f(i, 'finishedAt')] = now;
        failed++;
      }
    });
    await MenuExtraction.updateOne({ _id: job._id }, { $set: set });
    await finalizeIfDone(job._id);
  }
  return failed;
}
```

- [ ] **Step 6: Run to verify pass**

Run: `cd server && node --test src/services/menuExtraction/runner.test.js`
Expected: 6/6 pass.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/menuExtraction/deps.js server/src/services/menuExtraction/runner.js server/src/services/menuExtraction/runner.test.js server/src/services/brainClient.js
git commit -m "feat(menu): extraction job runner, per-job cap and stale sweep (#56)"
```

---

### Task 9: Routes — flag, list, upload, get, retry, draft

**Files:**
- Create: `server/src/services/menuExtraction/mime.js`, `server/src/controllers/menuExtraction.controller.js`, `server/src/routes/menuExtraction.routes.js`
- Modify: `server/src/routes/superadmin.routes.js` (import; mount beside line 66)
- Test: `server/src/services/menuExtraction/mime.test.js`, `server/src/controllers/menuExtraction.controller.test.js`

**Interfaces:**
- Consumes: Tasks 6–8.
- Produces (client contract, all under `/api/v1/superadmin/restaurants/:id/menu-extractions`):
  - `GET /` → `{ jobs: [{ id, status, createdAt, fileCount, costUsd, created }] }` (last 20).
  - `POST /` multipart `files[]` → `202 { id, skippedDuplicates }`; 400 codes `NO_FILES | INVALID_FILE_TYPE | FILE_TOO_LARGE | TOO_MANY_FILES`; 404 unknown restaurant; 503 storage missing.
  - `GET /:jobId` → `{ job: { id, status, files: [{ name, mime, status, error, issues, url, attempts }], totals, commit }, rows: Row[] (annotated) }`.
  - `POST /:jobId/files/:index/retry` → `202`; 409 unless job `review` and file `failed`; 409 after 3 attempts; 410 if the source was purged.
  - `PATCH /:jobId/draft` body `{ rows }` → `{ savedAt }`; 409 unless `review`.
  - `resolveMime({ mimetype, originalname }) -> string | null`.

- [ ] **Step 1: `resolveMime` test + implementation**

```js
// mime.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveMime } from './mime.js';

test('declared allowed types pass through', () => {
  assert.equal(resolveMime({ mimetype: 'image/jpeg', originalname: 'a.jpg' }), 'image/jpeg');
  assert.equal(resolveMime({ mimetype: 'application/pdf', originalname: 'menu.pdf' }), 'application/pdf');
});

test('iPhone HEIC sent as octet-stream or empty is accepted by extension', () => {
  assert.equal(resolveMime({ mimetype: 'application/octet-stream', originalname: 'IMG_0001.HEIC' }), 'image/heic');
  assert.equal(resolveMime({ mimetype: '', originalname: 'IMG_0002.heif' }), 'image/heif');
});

test('anything else is refused', () => {
  assert.equal(resolveMime({ mimetype: 'image/gif', originalname: 'a.gif' }), null);
  assert.equal(resolveMime({ mimetype: 'application/octet-stream', originalname: 'menu.docx' }), null);
});
```

```js
// mime.js
const BY_EXT = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif', pdf: 'application/pdf',
};
const ALLOWED = new Set(Object.values(BY_EXT));

/** Browsers routinely send HEIC as '' or application/octet-stream, so fall back to the extension. */
export function resolveMime({ mimetype, originalname }) {
  const declared = String(mimetype || '').toLowerCase();
  if (ALLOWED.has(declared)) return declared;
  const ext = String(originalname || '').split('.').pop().toLowerCase();
  return BY_EXT[ext] || null;
}

export const EXT_FOR_MIME = Object.fromEntries(Object.entries(BY_EXT).map(([ext, m]) => [m, ext]));
```

Run: `cd server && node --test src/services/menuExtraction/mime.test.js` → FAIL first (missing module), then PASS after creating `mime.js`.

- [ ] **Step 2: Write the failing controller tests** (real superadmin router, like `superadminSearch.controller.test.js`)

```js
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';

const token = (role = 'root', permissions = []) =>
  jwt.sign({ id: '000000000000000000000001', role, permissions }, process.env.JWT_SECRET);

describe('menu extraction routes', () => {
  let mongoServer, app, request, Restaurant, MenuExtraction, MenuItem, deps, rid;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuExtraction = (await import('../models/MenuExtraction.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ deps } = await import('../services/menuExtraction/deps.js'));
    const { default: supertest } = await import('supertest');
    const superadminRouter = (await import('../routes/superadmin.routes.js')).default;
    app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/superadmin', superadminRouter);
    request = () => supertest(app);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    process.env.MENU_EXTRACTION_ENABLED = 'true';
    await Promise.all([Restaurant.deleteMany({}), MenuExtraction.deleteMany({}), MenuItem.deleteMany({})]);
    const r = await Restaurant.create({
      name: 'Kebabji', slug: `keb-${Date.now()}`, orderType: 'delivery',
      owner: { name: 'O', email: `k${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
    });
    rid = String(r._id);
    deps.putObject = async ({ key }) => `https://cdn.test/${key}`;
    deps.fetchBytes = async () => Buffer.from('refetched');
    deps.extract = async () => ({ ok: true, page_quality: { legible: true, issues: [] }, categories: [],
      items: [{ ref: 'i1', category_name: 'Starters', name: 'Tikka', price: 280, is_veg: true, confidence: 0.9, variants: [], warnings: [] }],
      usage: { cost_usd: 0.002, tokens_in: 1, tokens_out: 1 } });
  });

  const base = () => `/superadmin/restaurants/${rid}/menu-extractions`;
  const auth = (t = token()) => ({ Authorization: `Bearer ${t}` });
  async function waitForStatus(id, status) {
    for (let i = 0; i < 100; i++) {
      const job = await MenuExtraction.findById(id).lean();
      if (job?.status === status) return job;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`job never reached ${status}`);
  }
  const upload = (req, files) => files.reduce((r, [buf, name]) => r.attach('files', buf, name), req);

  test('flag off → 404 on every route', async () => {
    process.env.MENU_EXTRACTION_ENABLED = 'false';
    const res = await request().get(base()).set(auth());
    assert.equal(res.status, 404);
  });

  test('admin without restaurants permission → 403', async () => {
    const res = await request().get(base()).set(auth(token('support', ['dashboard'])));
    assert.equal(res.status, 403);
  });

  test('upload → 202, runs extraction, GET shows annotated rows', async () => {
    await MenuItem.create({ restaurantId: rid, name: 'tikka', category: 'STARTERS', price: 250 });
    const res = await upload(request().post(base()).set(auth()),
      [[Buffer.from('jpeg-bytes'), 'p1.jpg']]);
    assert.equal(res.status, 202);
    await waitForStatus(res.body.id, 'review');
    const got = await request().get(`${base()}/${res.body.id}`).set(auth());
    assert.equal(got.status, 200);
    assert.equal(got.body.job.files[0].status, 'done');
    assert.equal(got.body.job.files[0].url.startsWith('https://cdn.test/menu-extractions/'), true);
    assert.equal(got.body.rows.length, 1);
    assert.equal(got.body.rows[0].match, 'update');
    assert.equal(got.body.rows[0].category, 'STARTERS');
  });

  test('identical files in one upload are extracted once', async () => {
    let calls = 0;
    const real = deps.extract;
    deps.extract = async (b) => { calls++; return real(b); };
    const res = await upload(request().post(base()).set(auth()),
      [[Buffer.from('same'), 'a.jpg'], [Buffer.from('same'), 'b.jpg']]);
    assert.equal(res.body.skippedDuplicates, 1);
    await waitForStatus(res.body.id, 'review');
    assert.equal(calls, 1);
  });

  test('HEIC as octet-stream accepted; gif refused', async () => {
    const ok = await request().post(base()).set(auth())
      .attach('files', Buffer.from('heic'), { filename: 'IMG_1.HEIC', contentType: 'application/octet-stream' });
    assert.equal(ok.status, 202);
    const bad = await request().post(base()).set(auth())
      .attach('files', Buffer.from('gif'), { filename: 'x.gif', contentType: 'image/gif' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, 'INVALID_FILE_TYPE');
  });

  test('no files → 400 NO_FILES; storage missing → 503', async () => {
    const none = await request().post(base()).set(auth());
    assert.equal(none.status, 400);
    deps.putObject = async () => { throw new Error('No object storage configured'); };
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    assert.equal(res.status, 503);
  });

  test('retry re-runs a failed file from storage', async () => {
    deps.extract = async () => ({ ok: false, error_code: 'rate_limited' });
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    await waitForStatus(res.body.id, 'review');
    deps.extract = async (b) => {
      assert.equal(b.data_b64, Buffer.from('refetched').toString('base64'));
      return { ok: true, page_quality: { legible: true, issues: [] }, categories: [], items: [], usage: { cost_usd: 0 } };
    };
    const retry = await request().post(`${base()}/${res.body.id}/files/0/retry`).set(auth());
    assert.equal(retry.status, 202);
    const job = await waitForStatus(res.body.id, 'review');
    assert.equal(job.files[0].status, 'done');
    assert.equal(job.files[0].attempts, 2);
  });

  test('retry of a done file → 409', async () => {
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    await waitForStatus(res.body.id, 'review');
    const retry = await request().post(`${base()}/${res.body.id}/files/0/retry`).set(auth());
    assert.equal(retry.status, 409);
  });

  test('draft PATCH is returned by GET instead of fresh rows', async () => {
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    await waitForStatus(res.body.id, 'review');
    const { body } = await request().get(`${base()}/${res.body.id}`).set(auth());
    const edited = body.rows.map((r) => ({ ...r, name: 'Paneer Tikka' }));
    const patch = await request().patch(`${base()}/${res.body.id}/draft`).set(auth()).send({ rows: edited });
    assert.equal(patch.status, 200);
    const again = await request().get(`${base()}/${res.body.id}`).set(auth());
    assert.equal(again.body.rows[0].name, 'Paneer Tikka');
  });

  test('another restaurant cannot read the job', async () => {
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    const other = new mongoose.Types.ObjectId();
    const got = await request().get(`/superadmin/restaurants/${other}/menu-extractions/${res.body.id}`).set(auth());
    assert.equal(got.status, 404);
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `cd server && node --test src/controllers/menuExtraction.controller.test.js`
Expected: 404s everywhere (router not mounted).

- [ ] **Step 4: Create the routes file**

```js
// server/src/routes/menuExtraction.routes.js
import { Router } from 'express';
import multer from 'multer';
import { requirePermission } from '../middleware/auth.middleware.js';
import { resolveMime } from '../services/menuExtraction/mime.js';
import * as ctrl from '../controllers/menuExtraction.controller.js';

export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 12 * 1024 * 1024;

const router = Router({ mergeParams: true });

// Off by default until Gemini credits are restored and the live check passes (spec §10).
function requireMenuExtractionEnabled(req, res, next) {
  if (process.env.MENU_EXTRACTION_ENABLED !== 'true') return res.status(404).json({ error: 'Not found' });
  next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES },
  fileFilter: (_req, file, cb) => {
    if (resolveMime(file)) return cb(null, true);
    const err = new Error('Upload JPEG, PNG, WebP, HEIC or PDF files');
    err.code = 'INVALID_FILE_TYPE';
    cb(err);
  },
});

function handleUpload(req, res, next) {
  upload.array('files', MAX_FILES)(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'INVALID_FILE_TYPE') return res.status(400).json({ error: err.message, code: err.code });
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Each file must be 12 MB or less — split large PDFs or upload page photos', code: 'FILE_TOO_LARGE' });
    }
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: `Upload at most ${MAX_FILES} files`, code: 'TOO_MANY_FILES' });
    }
    if (err.message?.includes('Boundary not found')) return res.status(400).json({ error: 'No files attached', code: 'NO_FILES' });
    return res.status(400).json({ error: err.message, code: 'UPLOAD_ERROR' });
  });
}

const gate = [requireMenuExtractionEnabled, ...requirePermission('restaurants')];

router.get('/', ...gate, ctrl.listJobs);
router.post('/', ...gate, handleUpload, ctrl.createJob);
router.get('/:jobId', ...gate, ctrl.getJob);
router.post('/:jobId/files/:index/retry', ...gate, ctrl.retryFile);
router.patch('/:jobId/draft', ...gate, ctrl.saveDraft);
router.post('/:jobId/commit', ...gate, ctrl.commitJob);
router.post('/:jobId/undo', ...gate, ctrl.undoJob);

export default router;
```

Mount in `superadmin.routes.js`: `import menuExtractionRouter from './menuExtraction.routes.js';` and **before** `router.use('/restaurants/:id', restaurantDetailRouter);`:

```js
router.use('/restaurants/:id/menu-extractions', menuExtractionRouter);
```

- [ ] **Step 5: Create the controller** (commit/undo are stubs answering 501 until Task 10)

```js
// server/src/controllers/menuExtraction.controller.js
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import MenuExtraction from '../models/MenuExtraction.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { deps } from '../services/menuExtraction/deps.js';
import { runJob } from '../services/menuExtraction/runner.js';
import { resolveMime, EXT_FOR_MIME } from '../services/menuExtraction/mime.js';
import { buildReviewRows, annotateMatches } from '../services/menuExtraction/reviewRows.js';

export const MAX_ATTEMPTS = 3;
const MAX_DRAFT_ROWS = 2000;

async function loadJob(req, res, select) {
  const { id, jobId } = req.params;
  if (!mongoose.isValidObjectId(jobId)) { res.status(404).json({ error: 'Not found' }); return null; }
  const q = MenuExtraction.findOne({ _id: jobId, restaurantId: id });
  const job = await (select ? q.select(select) : q).lean();
  if (!job) res.status(404).json({ error: 'Not found' });
  return job;
}

export async function assembleRows(job) {
  const catalog = await MenuItem.find({ restaurantId: job.restaurantId }).select('name category price').lean();
  const draftRows = job.draft?.rows || [];
  const fresh = buildReviewRows(job.files, {
    skipFileIndexes: job.draft?.fileIndexes || [],
    existingRows: draftRows,
  });
  return annotateMatches([...draftRows, ...fresh], catalog);
}

function publicJob(job) {
  return {
    id: job._id,
    status: job.status,
    files: job.files.map(({ name, mime, status, error, issues, url, attempts }) => ({ name, mime, status, error, issues: issues || [], url, attempts })),
    totals: job.totals,
    commit: job.commit?.committedAt
      ? { created: job.commit.created, updated: job.commit.updated, skipped: job.commit.skipped, committedAt: job.commit.committedAt }
      : null,
    createdAt: job.createdAt,
  };
}

export async function listJobs(req, res, next) {
  try {
    const jobs = await MenuExtraction.find({ restaurantId: req.params.id })
      .sort({ createdAt: -1 }).limit(20).select('status createdAt files.status totals commit.created').lean();
    res.json({ jobs: jobs.map((j) => ({
      id: j._id, status: j.status, createdAt: j.createdAt, fileCount: j.files.length,
      costUsd: j.totals?.costUsd || 0, created: j.commit?.created ?? null,
    })) });
  } catch (err) { next(err); }
}

export async function createJob(req, res, next) {
  try {
    const rid = req.params.id;
    if (!req.files?.length) return res.status(400).json({ error: 'No files attached', code: 'NO_FILES' });
    const restaurant = await Restaurant.findById(rid).select('name').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const jobId = new mongoose.Types.ObjectId();
    const seen = new Set();
    const accepted = [];
    for (const file of req.files) {
      const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
      if (seen.has(sha256)) continue;
      seen.add(sha256);
      accepted.push({ file, sha256, mime: resolveMime(file) });
    }

    const now = new Date();
    const files = [];
    try {
      for (const [i, { file, sha256, mime }] of accepted.entries()) {
        const storageKey = `menu-extractions/${rid}/${jobId}/${i}-${sha256.slice(0, 12)}.${EXT_FOR_MIME[mime]}`;
        const url = await deps.putObject({ key: storageKey, body: file.buffer, contentType: mime });
        files.push({ name: String(file.originalname || `file-${i}`).slice(0, 255), mime, size: file.size, sha256, storageKey, url, status: 'queued', queuedAt: now });
      }
    } catch (err) {
      if (/storage/i.test(err.message || '')) return res.status(503).json({ error: 'Photo storage is not configured' });
      throw err;
    }

    await MenuExtraction.create({ _id: jobId, restaurantId: rid, createdBy: req.user.id, files });
    await req.audit('menu_extraction.upload', 'restaurant', 'restaurant', rid, restaurant.name, { jobId, files: files.length });

    res.status(202).json({ id: jobId, skippedDuplicates: req.files.length - accepted.length });
    runJob(jobId, accepted.map((a) => a.file.buffer)).catch((err) => console.error('[menu-extraction] job failed:', err.message));
  } catch (err) { next(err); }
}

export async function getJob(req, res, next) {
  try {
    const job = await loadJob(req, res);
    if (!job) return;
    const rows = job.status === 'extracting' ? [] : await assembleRows(job);
    res.json({ job: publicJob(job), rows });
  } catch (err) { next(err); }
}

export async function retryFile(req, res, next) {
  try {
    const job = await loadJob(req, res);
    if (!job) return;
    const index = Number(req.params.index);
    const file = job.files[index];
    if (!Number.isInteger(index) || !file) return res.status(404).json({ error: 'Not found' });
    if (job.status !== 'review' || file.status !== 'failed') return res.status(409).json({ error: 'Only a failed file of a job in review can be retried' });
    if (file.attempts >= MAX_ATTEMPTS) return res.status(409).json({ error: `Tried ${MAX_ATTEMPTS} times — retake the photo and upload it again` });
    if (!file.url) return res.status(410).json({ error: 'The source file has been purged' });

    const bytes = await deps.fetchBytes(file.url);
    const moved = await MenuExtraction.updateOne(
      { _id: job._id, status: 'review', [`files.${index}.status`]: 'failed' },
      {
        $set: { status: 'extracting', [`files.${index}.status`]: 'queued', [`files.${index}.queuedAt`]: new Date() },
        $pull: { 'draft.rows': { fileIndex: index }, 'draft.fileIndexes': index },
      }
    );
    if (!moved.modifiedCount) return res.status(409).json({ error: 'Job changed — reload and try again' });
    await req.audit('menu_extraction.retry', 'restaurant', 'restaurant', job.restaurantId, null, { jobId: job._id, index });
    res.status(202).json({ ok: true });
    runJob(job._id, job.files.map((_, i) => (i === index ? bytes : null))).catch((err) => console.error('[menu-extraction] retry failed:', err.message));
  } catch (err) { next(err); }
}

export async function saveDraft(req, res, next) {
  try {
    const rows = req.body?.rows;
    if (!Array.isArray(rows) || rows.length > MAX_DRAFT_ROWS) return res.status(400).json({ error: 'rows must be an array' });
    const job = await loadJob(req, res, 'status files.status');
    if (!job) return;
    const fileIndexes = job.files.map((f, i) => (f.status === 'done' ? i : null)).filter((i) => i != null);
    const savedAt = new Date();
    const r = await MenuExtraction.updateOne(
      { _id: job._id, status: 'review' },
      { $set: { draft: { rows, fileIndexes, savedAt } } }
    );
    if (!r.modifiedCount) return res.status(409).json({ error: 'This job can no longer be edited' });
    res.json({ savedAt });
  } catch (err) { next(err); }
}

export async function commitJob(_req, res) { res.status(501).json({ error: 'Not implemented' }); }
export async function undoJob(_req, res) { res.status(501).json({ error: 'Not implemented' }); }
```

Note: `$pull` on `draft.fileIndexes` when `draft` is unset is a no-op in MongoDB; if the test run shows "Cannot apply $pull to a non-array value", guard with `...(job.draft?.rows ? { $pull: … } : {})`.

- [ ] **Step 6: Run to verify pass**

Run: `cd server && node --test src/controllers/menuExtraction.controller.test.js src/services/menuExtraction/mime.test.js`
Expected: all pass.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/menuExtraction/mime.js server/src/services/menuExtraction/mime.test.js server/src/controllers/menuExtraction.controller.js server/src/controllers/menuExtraction.controller.test.js server/src/routes/menuExtraction.routes.js server/src/routes/superadmin.routes.js
git commit -m "feat(menu): superadmin menu-extraction upload, review, retry and draft routes (#56)"
```

---

### Task 10: Commit and undo

**Files:**
- Modify: `server/src/controllers/menuExtraction.controller.js` (replace the two 501 stubs)
- Test: `server/src/controllers/menuExtraction.commit.test.js`

**Interfaces:**
- Consumes: `buildMenuItemPayload`, `upsertMenuItemPayloads` (Task 5); `rowToImportRow`, `commitBlockers`, `annotateMatches` (Task 7); `assembleRows` (Task 9); `ConnectImport`; `rollbackImport` (`services/connect/ingest.service.js`); `Order`.
- Produces: `POST /:jobId/commit` body `{ rows? }` → `{ created, updated, skipped, errors: [{ rowId, message }] }`; 409 while extracting / already committed / in progress; 400 `{ error, blockers: { noPrice, vegUnknown } }`. `POST /:jobId/undo` → `{ deleted, restored }`; 409 unless committed, or when an order references a created item.

- [ ] **Step 1: Write the failing tests.** Reuse Task 9's harness verbatim (the `before`/`after`/`beforeEach`, `token`, `auth`, `base`, `upload`, `waitForStatus`), then:

```js
  async function readyJob() {
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    await waitForStatus(res.body.id, 'review');
    return res.body.id;
  }

  test('commit while extracting → 409', async () => {
    deps.extract = () => new Promise(() => {}); // never resolves
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    const c = await request().post(`${base()}/${res.body.id}/commit`).set(auth()).send({});
    assert.equal(c.status, 409);
    assert.match(c.body.error, /still running/i);
  });

  test('commit creates items stamped photo, records ConnectImport', async () => {
    const id = await readyJob();
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({});
    assert.equal(c.status, 200);
    assert.deepEqual({ created: c.body.created, updated: c.body.updated, skipped: c.body.skipped }, { created: 1, updated: 0, skipped: 0 });
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Tikka' }).lean();
    assert.equal(item.dataOrigin.kind, 'photo');
    const ConnectImport = (await import('../models/ConnectImport.js')).default;
    const ci = await ConnectImport.findById(item.dataOrigin.importId).lean();
    assert.equal(ci.posSource, 'photo');
    assert.equal(ci.counts.menuItemsIngested, 1);
    assert.equal((await MenuExtraction.findById(id).lean()).status, 'committed');
  });

  test('double commit writes once', async () => {
    const id = await readyJob();
    const [a, b] = await Promise.all([
      request().post(`${base()}/${id}/commit`).set(auth()).send({}),
      request().post(`${base()}/${id}/commit`).set(auth()).send({}),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 1);
  });

  test('unknown veg or missing price on an included row blocks commit', async () => {
    const id = await readyJob();
    const { body } = await request().get(`${base()}/${id}`).set(auth());
    const rows = body.rows.map((r) => ({ ...r, isVeg: null }));
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({ rows });
    assert.equal(c.status, 400);
    assert.deepEqual(c.body.blockers, { noPrice: 0, vegUnknown: 1 });
    assert.equal((await MenuExtraction.findById(id).lean()).status, 'review');
  });

  test('excluded rows are skipped', async () => {
    const id = await readyJob();
    const { body } = await request().get(`${base()}/${id}`).set(auth());
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({ rows: body.rows.map((r) => ({ ...r, include: false })) });
    assert.equal(c.status, 200);
    assert.equal(c.body.skipped, 1);
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 0);
  });

  test('undo deletes created items and restores updated ones', async () => {
    const existing = await MenuItem.create({ restaurantId: rid, name: 'Tikka', category: 'Starters', price: 250 });
    deps.extract = async () => ({ ok: true, page_quality: { legible: true, issues: [] }, categories: [], items: [
      { ref: 'a', category_name: 'Starters', name: 'Tikka', price: 280, is_veg: true, confidence: 0.9, variants: [], warnings: [] },
      { ref: 'b', category_name: 'Breads', name: 'Naan', price: 40, is_veg: true, confidence: 0.9, variants: [], warnings: [] },
    ], usage: { cost_usd: 0 } });
    const id = await readyJob();
    await request().post(`${base()}/${id}/commit`).set(auth()).send({});
    assert.equal((await MenuItem.findById(existing._id).lean()).price, 280);

    const u = await request().post(`${base()}/${id}/undo`).set(auth());
    assert.equal(u.status, 200);
    assert.deepEqual(u.body, { deleted: 1, restored: 1 });
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid, name: 'Naan' }), 0);
    assert.equal((await MenuItem.findById(existing._id).lean()).price, 250);
    assert.equal((await MenuExtraction.findById(id).lean()).status, 'undone');
  });

  test('undo refused once an order references a created item', async () => {
    const id = await readyJob();
    await request().post(`${base()}/${id}/commit`).set(auth()).send({});
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Tikka' }).lean();
    const Order = (await import('../models/Order.js')).default;
    await Order.collection.insertOne({ restaurantId: new mongoose.Types.ObjectId(rid), items: [{ menuItemId: item._id }] });
    const u = await request().post(`${base()}/${id}/undo`).set(auth());
    assert.equal(u.status, 409);
    assert.equal(await MenuItem.countDocuments({ _id: item._id }), 1);
  });
```

(`Order.collection.insertOne` bypasses Order's many required fields; the undo check only reads `restaurantId` and `items.menuItemId`.)

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/controllers/menuExtraction.commit.test.js`
Expected: FAIL — 501 responses.

- [ ] **Step 3: Implement.** Add imports to the controller:

```js
import ConnectImport from '../models/ConnectImport.js';
import Order from '../models/Order.js';
import { rollbackImport } from '../services/connect/ingest.service.js';
import { buildMenuItemPayload, upsertMenuItemPayloads } from '../services/menuImport.service.js';
import { rowToImportRow, commitBlockers } from '../services/menuExtraction/reviewRows.js';
```

Replace the stubs:

```js
const STATUS_CONFLICT = {
  extracting: 'Extraction still running — wait for every page to finish',
  committing: 'Commit already in progress',
  committed: 'Already committed',
  undoing: 'Undo in progress',
  undone: 'This import was undone — start a new upload',
};

export async function commitJob(req, res, next) {
  let jobId = null;
  try {
    const job = await loadJob(req, res, 'status');
    if (!job) return;
    jobId = job._id;
    const claimed = await MenuExtraction.findOneAndUpdate(
      { _id: job._id, status: 'review' }, { $set: { status: 'committing' } }, { new: true }
    ).lean();
    if (!claimed) {
      const now = await MenuExtraction.findById(job._id).select('status').lean();
      jobId = null;
      return res.status(409).json({ error: STATUS_CONFLICT[now?.status] || 'Job is not ready to commit' });
    }

    const rows = Array.isArray(req.body?.rows)
      ? annotateMatches(req.body.rows, await MenuItem.find({ restaurantId: claimed.restaurantId }).select('name category price').lean())
      : await assembleRows(claimed);
    const blockers = commitBlockers(rows);
    if (blockers.noPrice || blockers.vegUnknown) {
      await MenuExtraction.updateOne({ _id: claimed._id }, { $set: { status: 'review' } });
      jobId = null;
      return res.status(400).json({ error: 'Resolve rows with no price or unknown veg/non-veg first', blockers });
    }

    const included = rows.filter((r) => r.include);
    const errors = [];
    const entries = [];
    for (const row of included) {
      const built = buildMenuItemPayload(rowToImportRow(row), claimed.restaurantId);
      if (built.error) errors.push({ rowId: row.rowId, message: built.error });
      else entries.push({ payload: built.payload, matchId: row.matchId || undefined });
    }

    const ci = await ConnectImport.create({
      restaurantId: claimed.restaurantId,
      posSource: 'photo',
      uploadedByUserId: req.user.id,
      files: claimed.files.map((f) => ({ name: f.name, size: f.size, sha256: f.sha256, entityType: 'menu', mime: f.mime })),
      status: 'ingesting',
    });
    const result = await upsertMenuItemPayloads(claimed.restaurantId, entries, { mode: 'merge', importId: ci._id, originKind: 'photo' });
    await ConnectImport.updateOne({ _id: ci._id }, {
      $set: { status: errors.length ? 'completed_partial' : 'completed', completedAt: new Date(), 'counts.menuItemsIngested': result.created, 'counts.rowsFailed': errors.length },
    });

    const skipped = rows.length - included.length;
    await MenuExtraction.updateOne({ _id: claimed._id }, { $set: {
      status: 'committed',
      commit: {
        connectImportId: ci._id, created: result.created, updated: result.updated, skipped,
        committedAt: new Date(), committedBy: req.user.id, updatedSnapshots: result.updatedSnapshots,
      },
    } });
    jobId = null;
    await req.audit('menu_extraction.commit', 'restaurant', 'restaurant', claimed.restaurantId, null, {
      jobId: claimed._id, created: result.created, updated: result.updated, skipped, errors: errors.length,
    });
    res.json({ created: result.created, updated: result.updated, skipped, errors });
  } catch (err) {
    if (jobId) await MenuExtraction.updateOne({ _id: jobId, status: 'committing' }, { $set: { status: 'review' } }).catch(() => {});
    next(err);
  }
}

export async function undoJob(req, res, next) {
  let jobId = null;
  try {
    const job = await loadJob(req, res, 'status');
    if (!job) return;
    const claimed = await MenuExtraction.findOneAndUpdate(
      { _id: job._id, status: 'committed' }, { $set: { status: 'undoing' } }, { new: true }
    ).lean();
    if (!claimed) return res.status(409).json({ error: 'Only a committed import can be undone' });
    jobId = claimed._id;

    const importId = claimed.commit.connectImportId;
    const createdIds = await MenuItem.find({ 'dataOrigin.importId': importId }).distinct('_id');
    if (createdIds.length && await Order.exists({ restaurantId: claimed.restaurantId, 'items.menuItemId': { $in: createdIds } })) {
      await MenuExtraction.updateOne({ _id: jobId }, { $set: { status: 'committed' } });
      jobId = null;
      return res.status(409).json({ error: 'Orders already use items from this import — edit the menu by hand instead' });
    }

    await rollbackImport(importId);
    let restored = 0;
    for (const { menuItemId, before } of claimed.commit.updatedSnapshots || []) {
      const r = await MenuItem.updateOne({ _id: menuItemId, restaurantId: claimed.restaurantId }, { $set: before });
      restored += r.matchedCount;
    }
    await ConnectImport.updateOne({ _id: importId }, { $set: { status: 'cancelled' } });
    await MenuExtraction.updateOne({ _id: jobId }, { $set: { status: 'undone' } });
    jobId = null;
    await req.audit('menu_extraction.undo', 'restaurant', 'restaurant', claimed.restaurantId, null, {
      jobId: claimed._id, deleted: createdIds.length, restored,
    });
    res.json({ deleted: createdIds.length, restored });
  } catch (err) {
    if (jobId) await MenuExtraction.updateOne({ _id: jobId, status: 'undoing' }, { $set: { status: 'committed' } }).catch(() => {});
    next(err);
  }
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/controllers/menuExtraction.commit.test.js src/controllers/menuExtraction.controller.test.js`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/menuExtraction.controller.js server/src/controllers/menuExtraction.commit.test.js
git commit -m "feat(menu): commit and undo for photo menu imports (#56)"
```

---

### Task 11: Crons — stale sweep and 30-day source purge

**Files:**
- Create: `server/src/services/menuExtraction/purge.js`
- Modify: `server/src/services/cron.service.js` (beside `startSelfiePurgeCron`, ~line 206), `server/server.js` (import list line 21; call beside line 121)
- Test: `server/src/services/menuExtraction/purge.test.js`

**Interfaces:**
- Consumes: `sweepStale` (Task 8), `deps.deleteObject` (Task 8).
- Produces: `RETENTION_DAYS = 30`; `purgeOldExtractionFiles({ now } = {}) -> { jobs, deleted, failed }`; `startMenuExtractionSweepCron()`, `startMenuExtractionPurgeCron()`.

- [ ] **Step 1: Write the failing test**

```js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('menu extraction purge', () => {
  let mongoServer, MenuExtraction, purge, deps;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MenuExtraction = (await import('../../models/MenuExtraction.js')).default;
    purge = await import('./purge.js');
    ({ deps } = await import('./deps.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await MenuExtraction.deleteMany({}); });

  test('deletes sources of jobs untouched for 30 days; keeps recent and in-flight ones', async () => {
    const deleted = [];
    deps.deleteObject = async (key) => { deleted.push(key); };
    const old = new Date(Date.now() - 31 * 86400000);
    const rid = new mongoose.Types.ObjectId();
    const files = [{ name: 'a', storageKey: 'k1', url: 'u1', status: 'done' }];
    const stale = await MenuExtraction.create({ restaurantId: rid, status: 'committed', files });
    const extracting = await MenuExtraction.create({ restaurantId: rid, status: 'extracting', files: [{ ...files[0], storageKey: 'k2' }] });
    const recent = await MenuExtraction.create({ restaurantId: rid, status: 'review', files: [{ ...files[0], storageKey: 'k3' }] });
    await MenuExtraction.collection.updateMany({ _id: { $in: [stale._id, extracting._id] } }, { $set: { updatedAt: old } });

    const r = await purge.purgeOldExtractionFiles();

    assert.deepEqual(deleted, ['k1']);
    assert.deepEqual(r, { jobs: 1, deleted: 1, failed: 0 });
    const after = await MenuExtraction.findById(stale._id).lean();
    assert.equal(after.files[0].storageKey, null);
    assert.equal(after.files[0].url, null);
    assert.ok(after.filesPurgedAt);
    assert.equal((await MenuExtraction.findById(recent._id).lean()).files[0].storageKey, 'k3');
  });

  test('a failed delete keeps the key for the next run', async () => {
    deps.deleteObject = async () => { throw new Error('503'); };
    const job = await MenuExtraction.create({ restaurantId: new mongoose.Types.ObjectId(), status: 'review',
      files: [{ name: 'a', storageKey: 'k1', url: 'u1' }] });
    await MenuExtraction.collection.updateOne({ _id: job._id }, { $set: { updatedAt: new Date(Date.now() - 31 * 86400000) } });
    const r = await purge.purgeOldExtractionFiles();
    assert.equal(r.failed, 1);
    const after = await MenuExtraction.findById(job._id).lean();
    assert.equal(after.files[0].storageKey, 'k1');
    assert.equal(after.filesPurgedAt, undefined);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && node --test src/services/menuExtraction/purge.test.js`
Expected: module not found.

- [ ] **Step 3: Implement `purge.js`**

```js
// Deletes uploaded menu photos 30 days after a job last changed (spec #56 §10).
// The job row survives; only the storage objects and their keys/urls go.
import MenuExtraction from '../../models/MenuExtraction.js';
import { deps } from './deps.js';

export const RETENTION_DAYS = 30;
const BATCH = 200;

export async function purgeOldExtractionFiles({ now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * 86400000);
  const jobs = await MenuExtraction.find({
    updatedAt: { $lt: cutoff },
    status: { $nin: ['extracting', 'committing', 'undoing'] },
    filesPurgedAt: { $exists: false },
  }).select('files').limit(BATCH).lean();

  let deleted = 0;
  let failed = 0;
  let purgedJobs = 0;
  for (const job of jobs) {
    const set = {};
    let jobFailed = false;
    for (const [i, file] of job.files.entries()) {
      if (!file.storageKey) continue;
      try {
        await deps.deleteObject(file.storageKey);
        set[`files.${i}.storageKey`] = null;
        set[`files.${i}.url`] = null;
        deleted++;
      } catch (err) {
        jobFailed = true;
        failed++;
        console.error(`[menu-extraction-purge] ${file.storageKey}: ${err.message}`);
      }
    }
    if (!jobFailed) {
      set.filesPurgedAt = now;
      purgedJobs++;
    }
    if (Object.keys(set).length) {
      // timestamps:false — a purge must not reset the job's own retention clock.
      await MenuExtraction.updateOne({ _id: job._id }, { $set: set }, { timestamps: false });
    }
  }
  return { jobs: purgedJobs, deleted, failed };
}
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && node --test src/services/menuExtraction/purge.test.js`
Expected: 2/2 pass.

- [ ] **Step 5: Wire the crons.** In `cron.service.js` add imports and, below `startSelfiePurgeCron`:

```js
import { sweepStale } from './menuExtraction/runner.js';
import { purgeOldExtractionFiles } from './menuExtraction/purge.js';

/** Photo → menu: fail files stuck >10 min (process restart mid-job), every 5 min. */
export function startMenuExtractionSweepCron() {
  const run = async () => {
    try {
      const n = await sweepStale();
      if (n) console.log(`[menu-extraction] marked ${n} stuck file(s) interrupted`);
    } catch (err) {
      console.error('[menu-extraction] sweep failed:', err.message);
    }
  };
  run(); // once at boot: anything 'extracting' from before this process is dead
  cron.schedule('*/5 * * * *', run);
}

/** Photo → menu: delete source images 30 days after the job last changed. */
export function startMenuExtractionPurgeCron() {
  cron.schedule('50 3 * * *', async () => {
    try {
      const r = await purgeOldExtractionFiles();
      if (r.deleted || r.failed) console.log(`[menu-extraction-purge] jobs=${r.jobs} deleted=${r.deleted} failed=${r.failed}`);
    } catch (err) {
      console.error('[menu-extraction-purge] run failed:', err.message);
    }
  }, { timezone: 'Asia/Kolkata' });
}
```

In `server.js` add both names to the import list on line 21 and call them next to `startSelfiePurgeCron();`.

- [ ] **Step 6: Verify boot wiring**

Run: `cd server && node --check server.js && node -e "import('./src/services/cron.service.js').then(m => console.log(typeof m.startMenuExtractionSweepCron, typeof m.startMenuExtractionPurgeCron))"`
Expected: `function function`.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/menuExtraction/purge.js server/src/services/menuExtraction/purge.test.js server/src/services/cron.service.js server/server.js
git commit -m "feat(menu): stale-job sweep and 30-day source purge crons (#56)"
```

---

## Milestone C — Superadmin review UI

Client tests: `cd client && npx vitest run <path>`. **This worktree has no `client/node_modules`** — run `cd client && npm ci` once before Task 12.

### Task 12: API client, image check, upload panel, "Menu import" tab

**Files:**
- Create: `client/src/api/superadminMenuExtraction.js`, `client/src/pages/superadmin/menuExtraction/imageCheck.js`, `client/src/pages/superadmin/menuExtraction/fileErrors.js`, `client/src/pages/superadmin/menuExtraction/UploadPanel.jsx`, `client/src/pages/superadmin/menuExtraction/MenuImportTab.jsx`
- Modify: `client/src/pages/superadmin/RestaurantDetailPage.jsx` (`TABS` line 11; tab render ~line 333)
- Test: `client/src/pages/superadmin/__tests__/menuExtraction.imageCheck.test.js`, `client/src/pages/superadmin/__tests__/MenuImportTab.test.jsx`

**Interfaces:**
- Consumes: Task 9 routes.
- Produces: API fns `listMenuExtractions(rid)`, `uploadMenuFiles(rid, files)`, `getMenuExtraction(rid, jobId)`, `retryMenuFile(rid, jobId, index)`, `saveMenuDraft(rid, jobId, rows)`, `commitMenuExtraction(rid, jobId, rows)`, `undoMenuExtraction(rid, jobId)`; `MIN_SHORT_SIDE = 1000`; `checkImageResolution(file) -> Promise<{ ok: boolean, shortSide?: number, skipped?: true }>`; `FILE_ERROR_TEXT: Record<string, string>`; `<MenuImportTab restaurantId />` which renders `<ReviewPanel restaurantId jobId onBack />` (Task 14) for a selected job.

- [ ] **Step 1: API module**

```js
// client/src/api/superadminMenuExtraction.js
import axios from './axiosInstance.js';

const base = (rid) => `/superadmin/restaurants/${rid}/menu-extractions`;

export const listMenuExtractions = (rid) => axios.get(base(rid)).then((r) => r.data);
export const uploadMenuFiles = (rid, files) => {
  const form = new FormData();
  files.forEach((f) => form.append('files', f));
  return axios.post(base(rid), form).then((r) => r.data);
};
export const getMenuExtraction = (rid, jobId) => axios.get(`${base(rid)}/${jobId}`).then((r) => r.data);
export const retryMenuFile = (rid, jobId, index) => axios.post(`${base(rid)}/${jobId}/files/${index}/retry`).then((r) => r.data);
export const saveMenuDraft = (rid, jobId, rows) => axios.patch(`${base(rid)}/${jobId}/draft`, { rows }).then((r) => r.data);
export const commitMenuExtraction = (rid, jobId, rows) => axios.post(`${base(rid)}/${jobId}/commit`, { rows }).then((r) => r.data);
export const undoMenuExtraction = (rid, jobId) => axios.post(`${base(rid)}/${jobId}/undo`).then((r) => r.data);
```

- [ ] **Step 2: Failing tests for `imageCheck` and `fileErrors`**

```js
// __tests__/menuExtraction.imageCheck.test.js
import { describe, it, expect, vi, afterEach } from 'vitest';
import { checkImageResolution, MIN_SHORT_SIDE } from '../menuExtraction/imageCheck.js';
import { FILE_ERROR_TEXT } from '../menuExtraction/fileErrors.js';

afterEach(() => { vi.unstubAllGlobals(); });

describe('checkImageResolution', () => {
  it('flags an image whose short side is under the minimum', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1200, height: 800, close() {} }));
    expect(await checkImageResolution(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toEqual({ ok: false, shortSide: 800 });
  });
  it('passes a large image', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 3000, height: 4000, close() {} }));
    expect(await checkImageResolution(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toEqual({ ok: true, shortSide: 3000 });
  });
  it('skips PDFs and HEIC (browsers cannot decode HEIC)', async () => {
    expect(await checkImageResolution(new File(['x'], 'm.pdf', { type: 'application/pdf' }))).toEqual({ ok: true, skipped: true });
    expect(await checkImageResolution(new File(['x'], 'IMG.HEIC', { type: '' }))).toEqual({ ok: true, skipped: true });
  });
  it('skips when decoding fails rather than blocking the upload', async () => {
    vi.stubGlobal('createImageBitmap', async () => { throw new Error('bad'); });
    expect(await checkImageResolution(new File(['x'], 'a.png', { type: 'image/png' }))).toEqual({ ok: true, skipped: true });
  });
  it('threshold is 1000', () => { expect(MIN_SHORT_SIDE).toBe(1000); });
});

describe('FILE_ERROR_TEXT', () => {
  it('has operator text for every brain and runner error code', () => {
    for (const code of ['unreadable', 'too_large', 'incomplete', 'bad_output', 'rate_limited',
      'provider_unavailable', 'provider_error', 'budget', 'interrupted', 'brain_unreachable']) {
      expect(FILE_ERROR_TEXT[code], code).toBeTruthy();
    }
  });
});
```

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/menuExtraction.imageCheck.test.js` → FAIL (modules missing).

- [ ] **Step 3: Implement**

```js
// imageCheck.js — a warning, never a block: the model decides legibility (spec §4).
export const MIN_SHORT_SIDE = 1000;

export async function checkImageResolution(file) {
  const isHeic = /\.hei[cf]$/i.test(file.name) || /hei[cf]/i.test(file.type);
  if (!file.type.startsWith('image/') || isHeic) return { ok: true, skipped: true };
  try {
    const bmp = await createImageBitmap(file);
    const shortSide = Math.min(bmp.width, bmp.height);
    bmp.close?.();
    return { ok: shortSide >= MIN_SHORT_SIDE, shortSide };
  } catch {
    return { ok: true, skipped: true };
  }
}
```

Note: a `.HEIC` with empty `type` hits `!file.type.startsWith('image/')` first — both paths return skipped.

```js
// fileErrors.js — plain-language text for each per-file failure code (spec §9).
export const FILE_ERROR_TEXT = {
  unreadable: 'The menu could not be read from this photo. Retake it closer, in good light, without glare.',
  too_large: 'This file is too large to process. Split the PDF or upload photos of each page.',
  incomplete: 'The page was too dense to finish. Retry, or photograph each half separately.',
  bad_output: 'The result came back malformed. Retry this page.',
  rate_limited: 'The AI service is busy. Retry in a minute.',
  provider_unavailable: 'AI extraction is unavailable right now. Contact engineering.',
  provider_error: 'The AI service returned an error. Retry this page.',
  budget: 'This upload reached its spending cap. Contact engineering if the menu is genuinely this large.',
  interrupted: 'Processing was interrupted by a server restart. Retry this page.',
  brain_unreachable: 'The extraction service could not be reached. Retry this page.',
};

export const ISSUE_TEXT = {
  low_resolution: 'low resolution', blur: 'blurry', glare: 'glare', cropped: 'cropped',
  multi_column: 'multi-column — check category grouping', handwritten: 'handwritten',
  decorative_font: 'decorative font', non_latin_script: 'non-Latin script', not_a_menu: 'not a menu',
};
```

Run the test again → PASS.

- [ ] **Step 4: Failing test for the tab**

```jsx
// __tests__/MenuImportTab.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import MenuImportTab from '../menuExtraction/MenuImportTab.jsx';
import * as api from '../../../api/superadminMenuExtraction.js';

vi.mock('../../../api/superadminMenuExtraction.js');

describe('MenuImportTab', () => {
  it('says the feature is off when the list route 404s', async () => {
    api.listMenuExtractions.mockRejectedValue({ response: { status: 404 } });
    render(<MenuImportTab restaurantId="r1" />);
    expect(await screen.findByText(/not enabled on this server/i)).toBeTruthy();
  });

  it('shows the upload panel and past jobs when enabled', async () => {
    api.listMenuExtractions.mockResolvedValue({ jobs: [{ id: 'j1', status: 'committed', createdAt: '2026-09-29T10:00:00Z', fileCount: 3, costUsd: 0.02, created: 41 }] });
    render(<MenuImportTab restaurantId="r1" />);
    expect(await screen.findByText(/Import from photos/i)).toBeTruthy();
    expect(screen.getByText(/41 created/i)).toBeTruthy();
  });
});
```

Run → FAIL (component missing).

- [ ] **Step 5: Implement `UploadPanel.jsx` and `MenuImportTab.jsx`**

```jsx
// UploadPanel.jsx
import { useState } from 'react';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { uploadMenuFiles } from '../../../api/superadminMenuExtraction.js';
import { checkImageResolution, MIN_SHORT_SIDE } from './imageCheck.js';

const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,application/pdf';
const MAX_FILES = 10;

export default function UploadPanel({ restaurantId, onUploaded }) {
  const [files, setFiles] = useState([]);
  const [warnings, setWarnings] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function pick(e) {
    const chosen = [...e.target.files].slice(0, MAX_FILES);
    setFiles(chosen);
    setError(e.target.files.length > MAX_FILES ? `Only the first ${MAX_FILES} files will be uploaded` : '');
    const checks = await Promise.all(chosen.map(checkImageResolution));
    setWarnings(Object.fromEntries(chosen.map((f, i) => [f.name, checks[i]])));
  }

  async function submit() {
    setBusy(true);
    setError('');
    try {
      const { id } = await uploadMenuFiles(restaurantId, files);
      setFiles([]);
      onUploaded(id);
    } catch (err) {
      setError(err.response?.data?.error || 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-gray-900">Import from photos</h3>
      <p className="mt-1 text-xs text-gray-500">Up to {MAX_FILES} photos or PDFs, 12 MB each. You review everything before it touches the menu.</p>
      <input type="file" multiple accept={ACCEPT} onChange={pick} className="mt-3 block w-full text-sm" aria-label="Menu files" />
      {files.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs">
          {files.map((f) => (
            <li key={f.name} className="flex justify-between gap-2">
              <span className="truncate">{f.name}</span>
              {warnings[f.name] && !warnings[f.name].ok && (
                <span className="shrink-0 text-amber-700">Low resolution ({warnings[f.name].shortSide}px &lt; {MIN_SHORT_SIDE}px) — may misread</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <Alert variant="error" className="mt-3">{error}</Alert>}
      <Button className="mt-3" disabled={!files.length || busy} onClick={submit}>{busy ? 'Uploading…' : 'Extract menu'}</Button>
    </div>
  );
}
```

```jsx
// MenuImportTab.jsx
import { useCallback, useEffect, useState } from 'react';
import { listMenuExtractions } from '../../../api/superadminMenuExtraction.js';
import UploadPanel from './UploadPanel.jsx';
import ReviewPanel from './ReviewPanel.jsx';

export default function MenuImportTab({ restaurantId }) {
  const [state, setState] = useState({ loading: true, enabled: true, jobs: [] });
  const [jobId, setJobId] = useState(null);

  const load = useCallback(async () => {
    try {
      const { jobs } = await listMenuExtractions(restaurantId);
      setState({ loading: false, enabled: true, jobs });
    } catch (err) {
      setState({ loading: false, enabled: err.response?.status !== 404, jobs: [], error: err.response?.status !== 404 });
    }
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  if (state.loading) return <p className="text-sm text-gray-500">Loading…</p>;
  if (!state.enabled) return <p className="text-sm text-gray-500">Menu import from photos is not enabled on this server.</p>;
  if (jobId) return <ReviewPanel restaurantId={restaurantId} jobId={jobId} onBack={() => { setJobId(null); load(); }} />;

  return (
    <div className="space-y-4">
      <UploadPanel restaurantId={restaurantId} onUploaded={setJobId} />
      {state.jobs.length > 0 && (
        <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white text-sm">
          {state.jobs.map((j) => (
            <li key={j.id}>
              <button type="button" onClick={() => setJobId(j.id)} className="flex w-full justify-between gap-3 px-4 py-2 text-left hover:bg-gray-50">
                <span>{new Date(j.createdAt).toLocaleString()} · {j.fileCount} file(s)</span>
                <span className="text-gray-500">{j.status}{j.created != null ? ` · ${j.created} created` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
```

`ReviewPanel` does not exist until Task 14. Create a placeholder now so the tab compiles, and replace it in Task 14:

```jsx
// ReviewPanel.jsx (replaced in Task 14)
export default function ReviewPanel({ onBack }) {
  return <button type="button" onClick={onBack}>Back</button>;
}
```

- [ ] **Step 6: Add the tab.** In `RestaurantDetailPage.jsx`: `import MenuImportTab from './menuExtraction/MenuImportTab.jsx';`, change `TABS` to `['Overview', 'Timeline', 'Dashboard', 'Notes', 'Menu import']`, and after the Notes render line add `{tab === 4 && <MenuImportTab restaurantId={id} />}`.

- [ ] **Step 7: Run to verify pass**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/menuExtraction.imageCheck.test.js src/pages/superadmin/__tests__/MenuImportTab.test.jsx`
Expected: all pass.

- [ ] **Step 8: Commit**

```bash
git add client/src/api/superadminMenuExtraction.js client/src/pages/superadmin/menuExtraction/ client/src/pages/superadmin/__tests__/menuExtraction.imageCheck.test.js client/src/pages/superadmin/__tests__/MenuImportTab.test.jsx client/src/pages/superadmin/RestaurantDetailPage.jsx
git commit -m "feat(superadmin): menu import tab with upload and resolution warning (#56)"
```

---

### Task 13: Review state reducer (pure)

**Files:**
- Create: `client/src/pages/superadmin/menuExtraction/reviewReducer.js`
- Test: `client/src/pages/superadmin/__tests__/menuExtraction.reviewReducer.test.js`

**Interfaces:**
- Consumes: annotated `Row` (Task 7/9).
- Produces: `initReviewState(rows) -> { rows, dirty: false }`; `reviewReducer(state, action)` with actions `{type:'load', rows}`, `{type:'edit', rowId, field, value}` (fields `name|category|description|price|isVeg`), `{type:'toggle', rowId}`, `{type:'renameCategory', from, to}` (also used for "merge into"), `{type:'setUnknownVeg', isVeg}`; `selectCommitBlockers(rows) -> { noPrice, vegUnknown }` (same rule as server `commitBlockers`); `selectWarningCount(rows)`; `selectCategories(rows) -> string[]`; `parsePriceInput(str) -> number | null`.

- [ ] **Step 1: Write the failing tests**

```js
import { describe, it, expect } from 'vitest';
import {
  initReviewState, reviewReducer, selectCommitBlockers, selectWarningCount, selectCategories, parsePriceInput,
} from '../menuExtraction/reviewReducer.js';

const row = (rowId, over = {}) => ({ rowId, include: true, category: 'Starters', name: rowId, price: 100,
  variants: [], isVeg: true, warnings: [], ...over });

describe('reviewReducer', () => {
  it('edit changes one field and marks dirty', () => {
    const s = reviewReducer(initReviewState([row('a'), row('b')]), { type: 'edit', rowId: 'a', field: 'name', value: 'Tikka' });
    expect(s.rows[0].name).toBe('Tikka');
    expect(s.rows[1].name).toBe('b');
    expect(s.dirty).toBe(true);
  });

  it('editing price to a number clears price_unreadable', () => {
    const s = reviewReducer(initReviewState([row('a', { price: null, warnings: ['price_unreadable', 'low_confidence'] })]),
      { type: 'edit', rowId: 'a', field: 'price', value: 250 });
    expect(s.rows[0].warnings).toEqual(['low_confidence']);
  });

  it('toggle flips include', () => {
    const s = reviewReducer(initReviewState([row('a')]), { type: 'toggle', rowId: 'a' });
    expect(s.rows[0].include).toBe(false);
  });

  it('renameCategory merges case-insensitively and clears uncategorised', () => {
    const s = reviewReducer(initReviewState([
      row('a', { category: 'STARTERS' }), row('b', { category: 'Uncategorised', warnings: ['uncategorised'] }), row('c', { category: 'Mains' }),
    ]), { type: 'renameCategory', from: 'starters', to: 'Starters' });
    expect(s.rows.map((r) => r.category)).toEqual(['Starters', 'Uncategorised', 'Mains']);
    const s2 = reviewReducer(s, { type: 'renameCategory', from: 'Uncategorised', to: 'Mains' });
    expect(s2.rows[1]).toMatchObject({ category: 'Mains', warnings: [] });
  });

  it('setUnknownVeg only touches rows with unknown veg', () => {
    const s = reviewReducer(initReviewState([row('a', { isVeg: null }), row('b', { isVeg: true })]),
      { type: 'setUnknownVeg', isVeg: false });
    expect(s.rows.map((r) => r.isVeg)).toEqual([false, true]);
  });

  it('load replaces rows and resets dirty', () => {
    const s = reviewReducer({ rows: [], dirty: true }, { type: 'load', rows: [row('z')] });
    expect(s).toEqual({ rows: [row('z')], dirty: false });
  });
});

describe('selectors', () => {
  it('commit blockers count included rows only; variants count as a price', () => {
    expect(selectCommitBlockers([
      row('a', { price: null }),
      row('b', { price: null, variants: [{ key: 'h', label: 'Half', price: 90 }] }),
      row('c', { isVeg: null }),
      row('d', { include: false, price: null, isVeg: null }),
    ])).toEqual({ noPrice: 1, vegUnknown: 1 });
  });

  it('warning count and category list', () => {
    const rows = [row('a', { warnings: ['low_confidence'] }), row('b', { category: 'Mains' }), row('c', { include: false, warnings: ['x'] })];
    expect(selectWarningCount(rows)).toBe(1);
    expect(selectCategories(rows)).toEqual(['Mains', 'Starters']);
  });

  it('parsePriceInput', () => {
    expect(parsePriceInput('₹ 1,250')).toBe(1250);
    expect(parsePriceInput('')).toBe(null);
    expect(parsePriceInput('0')).toBe(null);
    expect(parsePriceInput('abc')).toBe(null);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/menuExtraction.reviewReducer.test.js`
Expected: module not found.

- [ ] **Step 3: Implement**

```js
// Review-screen state for photo → menu extraction (spec #56 §8). Pure.
const norm = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const without = (warnings, code) => (warnings || []).filter((w) => w !== code);

export const initReviewState = (rows) => ({ rows, dirty: false });

export function parsePriceInput(text) {
  const m = String(text ?? '').replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  const n = m ? Number(m[0]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function reviewReducer(state, action) {
  const mapRows = (fn) => ({ rows: state.rows.map(fn), dirty: true });
  switch (action.type) {
    case 'load':
      return initReviewState(action.rows);
    case 'edit':
      return mapRows((r) => {
        if (r.rowId !== action.rowId) return r;
        const next = { ...r, [action.field]: action.value };
        if (action.field === 'price' && action.value != null) next.warnings = without(r.warnings, 'price_unreadable');
        return next;
      });
    case 'toggle':
      return mapRows((r) => (r.rowId === action.rowId ? { ...r, include: !r.include } : r));
    case 'renameCategory':
      return mapRows((r) => (norm(r.category) === norm(action.from)
        ? { ...r, category: action.to, warnings: without(r.warnings, 'uncategorised') }
        : r));
    case 'setUnknownVeg':
      return mapRows((r) => (typeof r.isVeg === 'boolean' ? r : { ...r, isVeg: action.isVeg }));
    default:
      return state;
  }
}

export function selectCommitBlockers(rows) {
  const included = rows.filter((r) => r.include);
  return {
    noPrice: included.filter((r) => r.price == null && !(r.variants?.length)).length,
    vegUnknown: included.filter((r) => typeof r.isVeg !== 'boolean').length,
  };
}

export const selectWarningCount = (rows) => rows.filter((r) => r.include && r.warnings?.length).length;

export const selectCategories = (rows) => [...new Set(rows.map((r) => r.category))].sort((a, b) => a.localeCompare(b));
```

Note: `renameCategory` from `'Uncategorised'` clears the `uncategorised` warning because the row's category now matches `from`; a rename of a *different* category leaves other rows' warnings alone — as the test pins.

- [ ] **Step 4: Run to verify pass** — same command → all pass.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/superadmin/menuExtraction/reviewReducer.js client/src/pages/superadmin/__tests__/menuExtraction.reviewReducer.test.js
git commit -m "feat(superadmin): menu review state reducer and commit blockers (#56)"
```

---

### Task 14: Review panel — polling, split view, edit, autosave, commit, undo

**Files:**
- Modify (replace placeholder): `client/src/pages/superadmin/menuExtraction/ReviewPanel.jsx`
- Test: `client/src/pages/superadmin/__tests__/ReviewPanel.test.jsx`

**Interfaces:**
- Consumes: API (Task 12), reducer (Task 13), `FILE_ERROR_TEXT`/`ISSUE_TEXT` (Task 12).
- Produces: `<ReviewPanel restaurantId jobId onBack />`. Polls `getMenuExtraction` every **3 s** while `job.status === 'extracting'`; autosaves the draft **1.5 s** after the last edit; Commit disabled while blockers exist; Undo shown when `committed`.

- [ ] **Step 1: Write the failing tests**

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ReviewPanel from '../menuExtraction/ReviewPanel.jsx';
import * as api from '../../../api/superadminMenuExtraction.js';

vi.mock('../../../api/superadminMenuExtraction.js');

const job = (over = {}) => ({ id: 'j1', status: 'review', totals: { costUsd: 0.025 }, commit: null,
  files: [{ name: 'p1.jpg', mime: 'image/jpeg', status: 'done', error: null, issues: ['multi_column'], url: 'https://cdn/p1.jpg', attempts: 1 },
          { name: 'p2.jpg', mime: 'image/jpeg', status: 'failed', error: 'unreadable', issues: ['blur'], url: 'https://cdn/p2.jpg', attempts: 1 }],
  ...over });
const rows = [
  { rowId: '0:a', fileIndex: 0, include: true, category: 'Starters', name: 'Paneer Tikka', price: 280, priceText: '280/-', variants: [], isVeg: true, warnings: [], match: 'update', currentPrice: 250 },
  { rowId: '0:b', fileIndex: 0, include: true, category: 'Starters', name: 'Soup', price: 120, priceText: '120', variants: [], isVeg: null, warnings: ['low_confidence'], match: 'new' },
];

beforeEach(() => { vi.resetAllMocks(); });

describe('ReviewPanel', () => {
  it('shows file status text, match labels and blocks commit on unknown veg', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    expect(await screen.findByText(/could not be read from this photo/i)).toBeTruthy();
    expect(screen.getByText(/multi-column/i)).toBeTruthy();
    expect(screen.getByText(/250 → 280/)).toBeTruthy();
    expect(screen.getByText(/1 row.*veg\/non-veg unknown/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /commit/i }).disabled).toBe(true);
  });

  it('bulk-setting unknown veg unblocks commit, and commit sends rows', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows });
    api.commitMenuExtraction.mockResolvedValue({ created: 1, updated: 1, skipped: 0, errors: [] });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /mark unknown as veg/i }));
    const commit = screen.getByRole('button', { name: /commit/i });
    expect(commit.disabled).toBe(false);
    api.getMenuExtraction.mockResolvedValue({ job: job({ status: 'committed', commit: { created: 1, updated: 1, skipped: 0 } }), rows });
    fireEvent.click(commit);
    await waitFor(() => expect(api.commitMenuExtraction).toHaveBeenCalled());
    const sent = api.commitMenuExtraction.mock.calls[0][2];
    expect(sent.every((r) => typeof r.isVeg === 'boolean')).toBe(true);
    expect(await screen.findByRole('button', { name: /undo/i })).toBeTruthy();
  });

  it('retry calls the API for the failed file', async () => {
    api.getMenuExtraction.mockResolvedValue({ job: job(), rows });
    api.retryMenuFile.mockResolvedValue({ ok: true });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /retry p2\.jpg/i }));
    await waitFor(() => expect(api.retryMenuFile).toHaveBeenCalledWith('r1', 'j1', 1));
  });

  it('polls while extracting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.getMenuExtraction
      .mockResolvedValueOnce({ job: job({ status: 'extracting' }), rows: [] })
      .mockResolvedValue({ job: job(), rows });
    render(<ReviewPanel restaurantId="r1" jobId="j1" onBack={() => {}} />);
    await vi.advanceTimersByTimeAsync(3100);
    await waitFor(() => expect(api.getMenuExtraction).toHaveBeenCalledTimes(2));
    vi.useRealTimers();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/ReviewPanel.test.jsx`
Expected: FAIL (placeholder has none of this).

- [ ] **Step 3: Implement `ReviewPanel.jsx`**

```jsx
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import {
  getMenuExtraction, retryMenuFile, saveMenuDraft, commitMenuExtraction, undoMenuExtraction,
} from '../../../api/superadminMenuExtraction.js';
import {
  initReviewState, reviewReducer, selectCommitBlockers, selectWarningCount, selectCategories, parsePriceInput,
} from './reviewReducer.js';
import { FILE_ERROR_TEXT, ISSUE_TEXT } from './fileErrors.js';

const POLL_MS = 3000;
const AUTOSAVE_MS = 1500;
const USD_TO_INR = 84; // display only
const WARN_TEXT = { price_unreadable: 'price unreadable', price_outlier: 'price looks wrong', low_confidence: 'low confidence', uncategorised: 'no category' };

export default function ReviewPanel({ restaurantId, jobId, onBack }) {
  const [job, setJob] = useState(null);
  const [state, dispatch] = useReducer(reviewReducer, initReviewState([]));
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const saveTimer = useRef(null);

  const load = useCallback(async () => {
    const data = await getMenuExtraction(restaurantId, jobId);
    setJob(data.job);
    dispatch({ type: 'load', rows: data.rows });
    return data.job;
  }, [restaurantId, jobId]);

  useEffect(() => {
    let timer;
    let cancelled = false;
    const tick = async () => {
      try {
        const j = await load();
        if (!cancelled && j.status === 'extracting') timer = setTimeout(tick, POLL_MS);
      } catch {
        if (!cancelled) setMessage({ kind: 'error', text: 'Could not load this import' });
      }
    };
    tick();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [load]);

  useEffect(() => {
    if (!state.dirty || job?.status !== 'review') return undefined;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveMenuDraft(restaurantId, jobId, state.rows).catch(() => setMessage({ kind: 'error', text: 'Draft not saved — keep this tab open' }));
    }, AUTOSAVE_MS);
    return () => clearTimeout(saveTimer.current);
  }, [state, job?.status, restaurantId, jobId]);

  if (!job) return <p className="text-sm text-gray-500">Loading…</p>;

  const blockers = selectCommitBlockers(state.rows);
  const warningCount = selectWarningCount(state.rows);
  const categories = selectCategories(state.rows);
  const canCommit = job.status === 'review' && state.rows.some((r) => r.include) && !blockers.noPrice && !blockers.vegUnknown && !busy;
  const pageRows = state.rows.filter((r) => r.fileIndex === page);
  const file = job.files[page];

  async function act(fn, ok) {
    setBusy(true);
    setMessage(null);
    try {
      const out = await fn();
      if (ok) setMessage({ kind: 'success', text: ok(out) });
      await load();
    } catch (err) {
      setMessage({ kind: 'error', text: err.response?.data?.error || 'Something went wrong' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="text-sm text-gray-600 hover:underline">← All imports</button>
        <span className="text-xs text-gray-500">Extraction cost ₹{((job.totals?.costUsd || 0) * USD_TO_INR).toFixed(2)}</span>
      </div>

      {job.status === 'extracting' && <Alert>Reading the menu… this page refreshes on its own.</Alert>}
      {message && <Alert variant={message.kind}>{message.text}</Alert>}

      <ul className="flex flex-wrap gap-2 text-xs">
        {job.files.map((f, i) => (
          <li key={f.name} className={`rounded-lg border px-3 py-2 ${i === page ? 'border-gray-900' : 'border-gray-200'}`}>
            <button type="button" onClick={() => setPage(i)} className="font-medium">{f.name}</button>
            <span className="ml-2 text-gray-500">{f.status}</span>
            {f.issues?.length > 0 && <div className="text-amber-700">{f.issues.map((x) => ISSUE_TEXT[x] || x).join(', ')}</div>}
            {f.status === 'failed' && (
              <div className="mt-1 max-w-xs text-red-700">
                {FILE_ERROR_TEXT[f.error] || f.error}
                {job.status === 'review' && (
                  <button type="button" aria-label={`Retry ${f.name}`} className="ml-2 underline"
                    onClick={() => act(() => retryMenuFile(restaurantId, jobId, i))}>Retry</button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-gray-200 bg-gray-50 p-2">
          {file?.url && file.mime !== 'application/pdf' && <img src={file.url} alt={`Source ${file.name}`} className="max-h-[70vh] w-full object-contain" />}
          {file?.url && file.mime === 'application/pdf' && <a href={file.url} target="_blank" rel="noreferrer" className="text-sm underline">Open {file.name}</a>}
          {!file?.url && <p className="p-4 text-sm text-gray-500">Source image no longer stored.</p>}
        </div>

        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-500">
              <tr><th className="p-2">Use</th><th className="p-2">Item</th><th className="p-2">Category</th><th className="p-2">Price</th><th className="p-2">Veg</th><th className="p-2">Match</th></tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r.rowId} className={r.warnings?.length ? 'bg-amber-50' : ''}>
                  <td className="p-2"><input type="checkbox" checked={r.include} aria-label={`Include ${r.name}`} disabled={job.status !== 'review'}
                    onChange={() => dispatch({ type: 'toggle', rowId: r.rowId })} /></td>
                  <td className="p-2">
                    <input value={r.name} aria-label="Name" className="w-full rounded border px-1" disabled={job.status !== 'review'}
                      onChange={(e) => dispatch({ type: 'edit', rowId: r.rowId, field: 'name', value: e.target.value })} />
                    {r.warnings?.length > 0 && <div className="text-xs text-amber-700">{r.warnings.map((w) => WARN_TEXT[w] || w).join(', ')}</div>}
                  </td>
                  <td className="p-2">
                    <input value={r.category} aria-label="Category" list="menu-categories" className="w-full rounded border px-1" disabled={job.status !== 'review'}
                      onChange={(e) => dispatch({ type: 'edit', rowId: r.rowId, field: 'category', value: e.target.value })} />
                  </td>
                  <td className="p-2">
                    <input defaultValue={r.price ?? ''} aria-label="Price" className="w-20 rounded border px-1" disabled={job.status !== 'review'}
                      onBlur={(e) => dispatch({ type: 'edit', rowId: r.rowId, field: 'price', value: parsePriceInput(e.target.value) })} />
                    {r.priceText && <div className="text-xs text-gray-400">printed: {r.priceText}</div>}
                    {r.variants?.length > 0 && <div className="text-xs text-gray-500">{r.variants.map((v) => `${v.label} ${v.price}`).join(' · ')}</div>}
                  </td>
                  <td className="p-2">
                    <select value={r.isVeg == null ? '' : String(r.isVeg)} aria-label="Veg" disabled={job.status !== 'review'}
                      onChange={(e) => dispatch({ type: 'edit', rowId: r.rowId, field: 'isVeg', value: e.target.value === '' ? null : e.target.value === 'true' })}>
                      <option value="">?</option><option value="true">Veg</option><option value="false">Non-veg</option>
                    </select>
                  </td>
                  <td className="p-2 text-xs">{r.match === 'update' ? `Updates · ${r.currentPrice} → ${r.price ?? '?'}` : 'New'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <datalist id="menu-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </div>
      </div>

      {job.status === 'review' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-white p-3 text-sm">
          <CategoryMerge categories={categories} onMerge={(from, to) => dispatch({ type: 'renameCategory', from, to })} />
          {blockers.vegUnknown > 0 && (
            <>
              <span className="text-red-700">{blockers.vegUnknown} row(s): veg/non-veg unknown</span>
              <Button variant="secondary" onClick={() => dispatch({ type: 'setUnknownVeg', isVeg: true })}>Mark unknown as veg</Button>
              <Button variant="secondary" onClick={() => dispatch({ type: 'setUnknownVeg', isVeg: false })}>Mark unknown as non-veg</Button>
            </>
          )}
          {blockers.noPrice > 0 && <span className="text-red-700">{blockers.noPrice} row(s) have no price — fix or untick</span>}
          <span className="ml-auto text-gray-500">{warningCount} with warnings</span>
          <Button disabled={!canCommit} onClick={() => act(() => commitMenuExtraction(restaurantId, jobId, state.rows),
            (o) => `Committed: ${o.created} created, ${o.updated} updated, ${o.skipped} skipped`)}>Commit to menu</Button>
        </div>
      )}

      {job.status === 'committed' && (
        <div className="flex items-center gap-3 text-sm">
          <span>{job.commit?.created} created · {job.commit?.updated} updated · {job.commit?.skipped} skipped</span>
          <Button variant="secondary" disabled={busy} onClick={() => act(() => undoMenuExtraction(restaurantId, jobId),
            (o) => `Undone: ${o.deleted} removed, ${o.restored} restored`)}>Undo import</Button>
        </div>
      )}
    </div>
  );
}

function CategoryMerge({ categories, onMerge }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  return (
    <span className="flex items-center gap-1">
      <select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Category to rename">
        <option value="">Rename / merge…</option>
        {categories.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <input value={to} onChange={(e) => setTo(e.target.value)} list="menu-categories" placeholder="into" aria-label="New category" className="w-32 rounded border px-1" />
      <Button variant="secondary" disabled={!from || !to.trim()} onClick={() => { onMerge(from, to.trim()); setFrom(''); setTo(''); }}>Apply</Button>
    </span>
  );
}
```

Before running, check the shared components' props: `grep -n "variant" client/src/components/ui/Button.jsx client/src/components/ui/Alert.jsx`. If `Alert` does not accept `success`/`error` or `Button` has no `secondary`, map to the names those files define — do not add new variants.

- [ ] **Step 4: Run to verify pass**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/ReviewPanel.test.jsx src/pages/superadmin/__tests__/MenuImportTab.test.jsx src/pages/superadmin/__tests__/menuExtraction.reviewReducer.test.js`
Expected: all pass.

- [ ] **Step 5: Build check**

Run: `cd client && npm run build`
Expected: build succeeds.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/superadmin/menuExtraction/ReviewPanel.jsx client/src/pages/superadmin/__tests__/ReviewPanel.test.jsx
git commit -m "feat(superadmin): menu extraction review panel (#56)"
```

---

## Milestone D — Go-live (blocked until Gemini credits are restored)

### Task 15: Live fixture check and flag flip

**Files:**
- Create: `sling-agentic-module/tests/fixtures/menus/README.md`, `sling-agentic-module/tests/test_menu_extract_live.py`

**Interfaces:**
- Consumes: Tasks 1–3; `RUN_GEMINI_LIVE=1` convention from `tests/test_gemini_live.py`.

- [ ] **Step 1: Add the skipped live test** (runs nothing by default)

```python
"""Live go/no-go for photo → menu extraction (spec #56 §11). Spends money.

Skipped unless RUN_GEMINI_LIVE=1. Fixtures + hand counts live in
tests/fixtures/menus/ (see README there); each entry is (file, mime, expected_items).
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from src.llm import LLMRouter
from src.orchestrator.menu_extract import extract_menu_file

pytestmark = pytest.mark.skipif(os.getenv("RUN_GEMINI_LIVE") != "1", reason="live Gemini call; set RUN_GEMINI_LIVE=1")

FIXTURES = Path(__file__).parent / "fixtures" / "menus"
CASES = json.loads((FIXTURES / "cases.json").read_text()) if (FIXTURES / "cases.json").exists() else []


@pytest.mark.parametrize("case", CASES, ids=[c["file"] for c in CASES])
async def test_live_extraction_within_tolerance(case):
    router = LLMRouter()
    try:
        out = await extract_menu_file(
            data=(FIXTURES / case["file"]).read_bytes(), mime_type=case["mime"],
            filename=case["file"], hints={"currency": "INR"}, router=router,
        )
    finally:
        await router.close()
    assert out["ok"], out
    got = len(out["items"])
    assert abs(got - case["expected_items"]) <= max(1, round(case["expected_items"] * 0.10)), got
    assert out["usage"]["cost_usd"] < 0.01
```

`fixtures/menus/README.md`:

```markdown
# Menu extraction live fixtures

Five real menus (owner permission required — these are shop menus, not customer data):
single-column, two-column, Half/Full grid, low-resolution phone photo, digital PDF.

`cases.json`: `[{ "file": "two-column.jpg", "mime": "image/jpeg", "expected_items": 42 }, …]`
with `expected_items` counted by hand. Keep files under 12 MB.
```

- [ ] **Step 2: Verify it skips**

Run: `cd sling-agentic-module && .venv/bin/python -m pytest tests/test_menu_extract_live.py -q`
Expected: skipped / no tests (no credits needed).

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/tests/test_menu_extract_live.py sling-agentic-module/tests/fixtures/menus/README.md
git commit -m "test(brain): live go/no-go harness for menu extraction (#56)"
```

- [ ] **Step 4: Go-live checklist (only once credits are restored — each is a human decision)**
  1. Confirm the model id: `.venv/bin/python -c "from google import genai; import os; print([m.name for m in genai.Client(api_key=os.environ['GEMINI_API_KEY']).models.list() if 'flash-lite' in m.name])"` includes `gemini-3.5-flash-lite` (else set `GEMINI_DEFAULT_MODEL`).
  2. Confirm `"nullable": True` in `MENU_SCHEMA` is honoured (a null price comes back as `null`, not `0`) on one fixture.
  3. Add the five fixtures + `cases.json`; run `RUN_GEMINI_LIVE=1 .venv/bin/python -m pytest tests/test_menu_extract_live.py -v`. All pass → go.
  4. Set `MENU_EXTRACTION_ENABLED=true` on the server; restart; do one real import on a staging store end to end, including undo.

---

## Self-review notes (for the reviewer)

- **Spec coverage:** §4 flow → Tasks 12–14; §5.1 per-file → Task 8; §5.2 transport → Tasks 3/8; §5.3 job + sweep → Tasks 8/11; §5.4 fresh router → Task 3 (+ cap in Task 8, deviation 3); §6 brain → Tasks 1–3; §7.1 model → Task 6; §7.2 commit reuse → Tasks 4–5/10; §7.3 undo → Tasks 5/10; §7.4 routes → Tasks 9–10; §8 UI → Tasks 12–14; §9 errors → Tasks 2/8/9/12; §10 flag + retention → Tasks 9/11/15; §11 testing → every task + Task 15; §13 decisions → Global Constraints.
- **Not covered, deliberately:** spec §5.2's "explicit 20 MB request limit on the FastAPI route" is implemented as the Pydantic `max_length` on `data_b64` (Starlette has no body-size setting); PDFs are shown as a link, not rendered inline.
```
