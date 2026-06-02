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
