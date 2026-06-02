from src.services.finder.group_solve import merge_constraints
from src.models.finder_group import GroupMember


def _m(**kw): return GroupMember(deviceId=kw.pop("d"), username=kw.pop("u", "x"), **kw).model_dump()


def test_dietary_union_allergen_avoid_budget_min():
    members = [
        _m(d="1", u="A", dietary=["jain_available"], budgetMax=1500),
        _m(d="2", u="B", dietary=["vegan_options"], allergens=["nuts"], budgetMax=1200),
        _m(d="3", u="C", budgetMax=2000),
    ]
    merged = merge_constraints(members, area="Bandra West", occasion="friends")
    assert set(merged["dietary_strict"]) == {"jain_available", "vegan_options"}
    assert merged["avoid_allergens"] == ["nuts"]
    assert merged["budget_max_per_head_inr"] == 1200
    assert merged["area"] == "Bandra West"


def test_soft_mood_collected_for_consensus():
    members = [_m(d="1", u="A", mood=["comfort_food"]), _m(d="2", u="B", mood=["comfort_food", "casual_hang"])]
    merged = merge_constraints(members, area="A", occasion=None)
    assert merged["mood_weights"]["comfort_food"] == 2
    assert merged["mood_weights"]["casual_hang"] == 1
