"""Medical allergen-avoid gate. Conservative: EXCLUDE places whose enrichment
`allergen_signals` flags an avoided allergen (the tag means 'commonly uses X',
not 'contains X'), and ALWAYS surface a 'confirm with staff — we can't guarantee'
caption. Docs with no allergen data still pass (we can't claim they're unsafe),
but the caption applies to every result when an allergy was named."""
from src.models.finder import StructuredQuery


def _allergen_clause(q: StructuredQuery) -> dict | None:
    """Mongo clause dropping docs whose allergen_signals contains any avoided
    allergen. None when no allergen was named."""
    allergens = [a for a in (q.avoid_allergens or []) if a]
    if not allergens:
        return None
    return {"attributes.allergen_signals": {"$nin": allergens}}


def allergen_confirm(q: StructuredQuery) -> str | None:
    """Always-on medical caption when the diner named an allergy. Never a
    guarantee — allergen_signals is 'commonly uses', and coverage is partial."""
    allergens = [a for a in (q.avoid_allergens or []) if a]
    if not allergens:
        return None
    names = ", ".join(allergens)
    return f"Tell staff about your {names} allergy — we can't guarantee a {names}-free kitchen."
