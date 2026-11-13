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
