"""Brain SOLVE layer for B3 group decision.

Two parts:
  - merge_constraints — fold N members' preferences into one set of group
    constraints (union hard, min budget ceiling, consensus soft mood).
  - solve_group — feed those constraints into the existing recommend engine
    (build_base_filter + _find_with_filter + score_candidates), apply the
    group-only allergen-avoid filter + consensus-mood tiebreak, return a ~9
    shortlist or a relaxable blocker.
"""
from collections import Counter

from src.models.finder import StructuredQuery
from src.services.finder.orchestrator import build_base_filter, _find_with_filter
from src.services.finder.scoring import score_candidates

SHORTLIST_N = 9

# StructuredQuery.occasion is a constrained Literal — a group's free-form
# occasion (set at group-creation time) may not be one of these. Only forward
# it to the query when valid; otherwise drop it (it's a soft signal anyway).
_VALID_OCCASIONS = {"date", "friends", "family", "solo", "drinks", "celebration"}


def merge_constraints(members: list[dict], *, area: str, occasion: str | None) -> dict:
    """Union the HARD constraints (dietary, allergens, area), take the MIN budget
    ceiling (nobody priced out), and collect SOFT mood weights (consensus counts)."""
    dietary = sorted({d for m in members for d in (m.get("dietary") or [])})
    allergens = sorted({a for m in members for a in (m.get("allergens") or [])})
    budgets = [m["budgetMax"] for m in members if m.get("budgetMax")]
    mood_weights = dict(Counter(x for m in members for x in (m.get("mood") or [])))
    return {
        "area": area,
        "occasion": occasion,
        "dietary_strict": dietary,
        "avoid_allergens": allergens,
        "budget_max_per_head_inr": min(budgets) if budgets else None,
        "mood_weights": mood_weights,
    }


def _synthetic_query(merged: dict) -> StructuredQuery:
    occ = merged.get("occasion")
    if occ not in _VALID_OCCASIONS:
        occ = None
    return StructuredQuery(
        raw=f"group in {merged['area']}",
        area=merged["area"],
        occasion=occ,
        dietary_strict=merged.get("dietary_strict") or [],
        budget_max_per_head_inr=merged.get("budget_max_per_head_inr"),
    )


def _allergen_ok(doc: dict, avoid: list[str]) -> bool:
    sig = set((doc.get("attributes") or {}).get("allergen_signals") or [])
    return not (sig & set(avoid or []))


def _consensus_bonus(doc: dict, mood_weights: dict) -> float:
    moods = set((doc.get("attributes") or {}).get("good_for_mood") or [])
    return float(sum(w for m, w in (mood_weights or {}).items() if m in moods))


async def _run(db, merged, *, drop_allergens=False, drop_dietary=False):
    m = dict(merged)
    if drop_dietary:
        m["dietary_strict"] = []
    q = _synthetic_query(m)
    filt = build_base_filter(q)
    docs = await _find_with_filter(db, filt, limit=100)
    if not drop_allergens:
        docs = [d for d in docs if _allergen_ok(d, merged.get("avoid_allergens"))]
    return docs


async def solve_group(db, merged: dict, relax: list[str] | None = None) -> dict:
    """Return {pickSlugs[<=9], blocker|None, relaxedConstraints[]}. `db` is the
    database. `relax` drops named constraints the creator chose to loosen."""
    relax = relax or []
    relaxed: list[str] = []
    m = dict(merged)
    if "avoid_allergens" in relax:
        m["avoid_allergens"] = []; relaxed.append("avoid_allergens")
    if "dietary_strict" in relax:
        m["dietary_strict"] = []; relaxed.append("dietary_strict")
    if "budget" in relax:
        m["budget_max_per_head_inr"] = None; relaxed.append("budget")
    merged = m
    docs = await _run(db, merged)
    if not docs:
        relaxed_allergens = await _run(db, merged, drop_allergens=True)
        if relaxed_allergens:
            return {"pickSlugs": [], "relaxedConstraints": [],
                    "blocker": {"reason": "no place avoids everyone's allergens", "relaxable": "avoid_allergens",
                                "wouldYield": len(relaxed_allergens)}}
        relaxed_dietary = await _run(db, merged, drop_allergens=True, drop_dietary=True)
        if relaxed_dietary:
            return {"pickSlugs": [], "relaxedConstraints": [],
                    "blocker": {"reason": "no place satisfies everyone's dietary needs", "relaxable": "dietary_strict",
                                "wouldYield": len(relaxed_dietary)}}
        return {"pickSlugs": [], "relaxedConstraints": [],
                "blocker": {"reason": "no place in this area fits the group", "relaxable": "budget", "wouldYield": 0}}
    ranked = score_candidates(docs, _synthetic_query(merged))
    mw = merged.get("mood_weights") or {}
    ranked.sort(key=lambda d: d["_score"]["score"] + _consensus_bonus(d, mw), reverse=True)
    return {"pickSlugs": [d["finderSlug"] for d in ranked[:SHORTLIST_N]], "blocker": None, "relaxedConstraints": relaxed}
