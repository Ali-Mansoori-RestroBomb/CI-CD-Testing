from src.ingest.schemas import EnrichedAttributes
from src.services.finder.orchestrator import build_base_filter
from src.models.finder import StructuredQuery
import json


def _has_sea_facing_clause(f):
    blob = json.dumps(f)
    return "attributes.sea_facing" in blob


def test_schema_has_sea_facing_default_false():
    a = EnrichedAttributes()
    assert a.sea_facing is False
    assert EnrichedAttributes(sea_facing=True).sea_facing is True


def test_filter_uses_sea_facing_clause_relaxable():
    q = StructuredQuery(raw="sea facing dinner", seating_required=["sea_facing"])
    f = build_base_filter(q)
    assert _has_sea_facing_clause(f)               # filters on the new bool field
    # the dead seating_type $in for 'sea_facing' must be gone (it never matched)
    assert '"sea_facing"' not in json.dumps(f).replace("attributes.sea_facing", "")


def test_other_seating_tags_still_use_seating_type():
    q = StructuredQuery(raw="rooftop", seating_required=["rooftop"])
    f = build_base_filter(q)
    assert "attributes.seating_type" in json.dumps(f)
