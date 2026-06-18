"""Typo-tolerant venue resolution for place-questions. Hallucination-safe."""
import difflib, logging
log = logging.getLogger(__name__)
_CONF = 0.6

def _norm(s: str) -> str:
    return (s or "").lower().replace("'", "").replace("’", "").strip()

async def resolve_venue(db, name) -> dict | None:
    q = _norm(name)
    if len(q) < 3:
        return None
    # candidate fetch: loose regex on the first token (cheap), then fuzzy rank in-process
    token = q.split()[0]
    cur = db.finderrestaurants.find(
        {"name": {"$regex": token[:5], "$options": "i"}}, {"name": 1, "slug": 1, "finderSlug": 1,
        "cuisines": 1, "area": 1, "attributes": 1, "google": 1})
    best, best_score = None, 0.0
    async for d in cur:
        score = difflib.SequenceMatcher(None, q, _norm(d.get("name"))).ratio()
        if score > best_score:
            best, best_score = d, score
    return best if best_score >= _CONF else None
