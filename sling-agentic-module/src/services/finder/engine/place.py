"""Typo-tolerant venue resolution for place-questions. Hallucination-safe.

Token-level fuzzy match: the diner's words are matched word-by-word against the
catalog name (so 'dillip juice center' -> 'Dilip juice centre', 'M3 fast food' ->
'M3 Fast Food and Juice Centre'). The score is the geometric mean of per-word best
similarities, so EVERY diner word must match well — this rejects coincidental
overlap on common words. Returns None when nothing clears the bar (no hallucination).

Candidate fetch is anchored on the most DISTINCTIVE diner word (skipping common
leading words like 'hotel'/'the'), two-stage (4-char prefix, then 3-char to catch a
typo in that word), so the real venue is reliably in the small candidate set even
without a fuzzy search index.
"""
import difflib
import logging
import re

log = logging.getLogger(__name__)
_CONF = 0.7
# Common leading/filler & venue-type words — poor anchors (too many matches), so we
# anchor candidate fetch on a more distinctive word when one exists.
_STOP = {"the", "hotel", "hotal", "cafe", "café", "restaurant", "resto", "new", "royal",
         "shree", "shri", "sri", "sai", "om", "pure", "veg", "family", "fine",
         "food", "foods", "fast", "juice", "center", "centre", "corner", "point",
         "house", "kitchen", "dining", "dine", "bar", "sweets", "sweet", "snacks",
         "snack", "and", "coldrink", "colddrink", "cold", "drink"}
_PROJ = {"name": 1, "slug": 1, "finderSlug": 1, "cuisines": 1, "area": 1,
         "attributes": 1, "google": 1, "sources": 1, "perHeadInr": 1, "priceBand": 1}


def _norm(s: str) -> str:
    return (s or "").lower().replace("'", "").replace("’", "").strip()


def _toks(s: str) -> list[str]:
    return [t for t in re.split(r"[^a-z0-9]+", _norm(s)) if t]


def _score(qtoks: list[str], dtoks: list[str]) -> float:
    if not qtoks or not dtoks:
        return 0.0
    prod = 1.0
    for qt in qtoks:
        best = max((difflib.SequenceMatcher(None, qt, dt).ratio() for dt in dtoks), default=0.0)
        prod *= max(best, 1e-6)
    return prod ** (1.0 / len(qtoks))


def _anchor(qtoks: list[str]) -> str:
    """The diner word to fetch candidates on: the FIRST distinctive (non-common) word —
    venue names usually lead with their distinctive part ('Dilip' juice centre, 'M3'
    fast food). Falls back to the longest word when every word is common."""
    cands = [t for t in qtoks if t not in _STOP and len(t) >= 2]
    if cands:
        return cands[0]
    return max(qtoks, key=len)


async def _fetch_score(db, qtoks, prefix):
    rx = re.escape(prefix)
    best, best_score = None, 0.0
    cur = db.finderrestaurants.find({"name": {"$regex": rx, "$options": "i"}}, _PROJ).limit(600)
    async for d in cur:
        s = _score(qtoks, _toks(d.get("name")))
        if s > best_score:
            best, best_score = d, s
    return best, best_score


async def resolve_venue(db, name) -> dict | None:
    qtoks = _toks(name)
    if not qtoks or len("".join(qtoks)) < 2:
        return None
    anchor = _anchor(qtoks)
    # stage 1: 4-char prefix of the anchor word (distinctive, small set)
    best, score = await _fetch_score(db, qtoks, anchor[:4])
    # stage 2: if nothing confident, widen to a 3-char prefix (catches a typo in the anchor)
    if score < _CONF and len(anchor) >= 3:
        b2, s2 = await _fetch_score(db, qtoks, anchor[:3])
        if s2 > score:
            best, score = b2, s2
    return best if score >= _CONF else None
