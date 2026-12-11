from src.services.finder.orchestrator import build_base_filter, relax_budget
from src.models.finder import StructuredQuery
import json


def test_floor_clause_present_and_relaxable():
    q = StructuredQuery(raw="premium dinner", budget_min_per_head_inr=2000)
    f = build_base_filter(q)
    blob = json.dumps(f)
    assert "perHeadInr" in blob and "$gte" in blob          # floor clause exists
    # relaxable: null / missing perHeadInr still passes (coverage gap)
    assert "$exists" in blob


def test_no_floor_clause_when_unset():
    q = StructuredQuery(raw="dinner")
    f = build_base_filter(q)
    assert "$gte" not in json.dumps(f)
