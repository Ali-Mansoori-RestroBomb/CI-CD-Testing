"""Parse gosom's rich `about` attribute list into clean structured fields.

gosom emits an `about` list shaped like:
    [{"id": "service_options",
      "name": "Service options",
      "options": [{"name": "Delivery", "enabled": True}, ...]},
     ...]

`parse_about` is a PURE function (no I/O). It maps each section's options
through CLOSED per-section synonym dicts to canonical tokens. This is
deliberately robust to Google wording drift: anything not in the synonym
map is silently ignored (the verbatim `about` list is preserved elsewhere
in the dedup output for future re-parse). Only keys with signal are
returned; empty/None input → {}.
"""
from typing import Any

# ── Per-section synonym maps (lowercased option name → canonical token) ──────
# Keep these CLOSED. Unknown option names fall through and are dropped.

_SERVICE_OPTIONS = {
    "delivery": "delivery",
    "dine-in": "dine_in",
    "dine in": "dine_in",
    "takeaway": "takeaway",
    "takeout": "takeaway",
    "takeout/takeaway": "takeaway",
    "curbside pickup": "curbside_pickup",
    "no-contact delivery": "no_contact_delivery",
    "no contact delivery": "no_contact_delivery",
}

# Offerings split into three buckets: dietary tokens, alcohol flag, misc list.
_OFFERINGS_DIETARY = {
    "vegetarian options": "vegetarian_options",
    "vegan options": "vegan_options",
    "halal food": "halal",
    "halal": "halal",
    "healthy options": "healthy_options",
    "organic dishes": "organic",
    "organic": "organic",
}
_OFFERINGS_ALCOHOL = {
    "serves alcohol", "alcohol", "beer", "cocktails", "wine",
    "hard liquor", "spirits",
}
_OFFERINGS_MISC = {
    "coffee": "coffee",
    "late-night food": "late_night_food",
    "late night food": "late_night_food",
    "small plates": "small_plates",
}

_AMENITIES = {
    "wi-fi": "wifi",
    "free wi-fi": "wifi",
    "paid wi-fi": "wifi",
    "air-conditioned": "air_conditioning",
    "restroom": "restroom",
    "bar onsite": "bar_onsite",
    "bar on-site": "bar_onsite",
}

_PLANNING_RESERVATIONS = {
    "accepts reservations",
    "reservations required",
    "reservations recommended",
}

_ATMOSPHERE = {
    "casual": "casual",
    "cosy": "cosy",
    "cozy": "cosy",
    "romantic": "romantic",
    "trendy": "trendy",
    "upmarket": "upmarket",
    "quiet": "quiet",
}

_CROWD = {
    "family-friendly": "family_friendly",
    "family friendly": "family_friendly",
    "groups": "groups",
    "lgbtq+ friendly": "lgbtq_friendly",
    "lgbtq friendly": "lgbtq_friendly",
    "transgender safespace": "lgbtq_friendly",
    "tourists": "tourists",
    "college students": "college_students",
}

_CHILDREN_GOOD_FOR_KIDS = {
    "good for kids",
    "high chairs",
    "kids' menu",
    "kids menu",
}

_PARKING = {
    "free parking lot": "free",
    "free street parking": "street",
    "free parking garage": "garage",
    "free of charge street parking": "street",
    "paid parking lot": "paid",
    "paid street parking": "street",
    "paid parking garage": "garage",
    "valet parking": "valet",
    "parking": "free",
}

# popular_for + dining_options both feed mealTimes.
_MEAL_TIMES = {
    "breakfast": "breakfast",
    "brunch": "brunch",
    "lunch": "lunch",
    "dinner": "dinner",
    "dessert": "dessert",
    "catering": "catering",
    "seating": None,  # explicitly drop non-meal dining_options noise
}

_PAYMENTS = {
    "credit cards": "credit_card",
    "credit card": "credit_card",
    "debit cards": "debit_card",
    "debit card": "debit_card",
    "nfc mobile payments": "nfc",
    "nfc": "nfc",
}


def _enabled_option_names(item: Any) -> list[str]:
    """Return lowercased+stripped names of enabled options in a section item.

    Defensive: item may not be a dict; `options` may be missing/None/non-list;
    each option may lack `name`; `enabled` may be absent (treat presence as
    enabled, per gosom convention).
    """
    if not isinstance(item, dict):
        return []
    options = item.get("options")
    if not isinstance(options, list):
        return []
    names: list[str] = []
    for opt in options:
        if not isinstance(opt, dict):
            continue
        if "enabled" in opt and not opt.get("enabled"):
            continue
        name = opt.get("name")
        if isinstance(name, str) and name.strip():
            names.append(name.strip().lower())
    return names


def _map_list(names: list[str], synonyms: dict) -> list[str]:
    """Map names via a synonym dict to a deduped, order-preserving token list."""
    out: list[str] = []
    for n in names:
        token = synonyms.get(n)
        if token and token not in out:
            out.append(token)
    return out


def _section_id(item: Any) -> str:
    if not isinstance(item, dict):
        return ""
    sid = item.get("id")
    if isinstance(sid, str) and sid:
        return sid.strip().lower()
    # Fall back to name → snake-ish id.
    name = item.get("name")
    if isinstance(name, str) and name:
        return name.strip().lower().replace(" ", "_")
    return ""


def parse_about(about: list | None) -> dict:
    """Map gosom `about` → clean structured fields. Empty/None → {}."""
    if not about or not isinstance(about, list):
        return {}

    service_options: list[str] = []
    dietary: list[str] = []
    serves_alcohol = False
    offerings: list[str] = []
    amenities: list[str] = []
    wheelchair = False
    accepts_reservations = False
    atmosphere: list[str] = []
    crowd: list[str] = []
    good_for_kids = False
    parking: list[str] = []
    meal_times: list[str] = []
    payments: list[str] = []

    for item in about:
        sid = _section_id(item)
        names = _enabled_option_names(item)
        if not names:
            continue

        if sid == "service_options":
            for t in _map_list(names, _SERVICE_OPTIONS):
                if t not in service_options:
                    service_options.append(t)

        elif sid == "offerings":
            for t in _map_list(names, _OFFERINGS_DIETARY):
                if t not in dietary:
                    dietary.append(t)
            if any(n in _OFFERINGS_ALCOHOL for n in names):
                serves_alcohol = True
            for t in _map_list(names, _OFFERINGS_MISC):
                if t not in offerings:
                    offerings.append(t)

        elif sid == "amenities":
            for t in _map_list(names, _AMENITIES):
                if t not in amenities:
                    amenities.append(t)

        elif sid == "accessibility":
            if any(n.startswith("wheelchair-accessible") or
                   n.startswith("wheelchair accessible") for n in names):
                wheelchair = True

        elif sid == "planning":
            if any(n in _PLANNING_RESERVATIONS for n in names):
                accepts_reservations = True

        elif sid == "atmosphere":
            for t in _map_list(names, _ATMOSPHERE):
                if t not in atmosphere:
                    atmosphere.append(t)

        elif sid == "crowd":
            for t in _map_list(names, _CROWD):
                if t not in crowd:
                    crowd.append(t)

        elif sid == "children":
            if any(n in _CHILDREN_GOOD_FOR_KIDS for n in names):
                good_for_kids = True

        elif sid == "parking":
            for t in _map_list(names, _PARKING):
                if t not in parking:
                    parking.append(t)

        elif sid in ("popular_for", "dining_options"):
            for n in names:
                token = _MEAL_TIMES.get(n)
                if token and token not in meal_times:
                    meal_times.append(token)

        elif sid == "payments":
            for t in _map_list(names, _PAYMENTS):
                if t not in payments:
                    payments.append(t)

    out: dict = {}
    if service_options:
        out["serviceOptions"] = service_options
    if dietary:
        out["dietary"] = dietary
    if serves_alcohol:
        out["servesAlcohol"] = True
    if offerings:
        out["offerings"] = offerings
    if amenities:
        out["amenities"] = amenities
    if wheelchair:
        out["wheelchairAccessible"] = True
    if accepts_reservations:
        out["acceptsReservations"] = True
    if atmosphere:
        out["atmosphere"] = atmosphere
    if crowd:
        out["crowd"] = crowd
    if good_for_kids:
        out["goodForKids"] = True
    if parking:
        out["parking"] = parking
    if meal_times:
        out["mealTimes"] = meal_times
    if payments:
        out["payments"] = payments
    return out
