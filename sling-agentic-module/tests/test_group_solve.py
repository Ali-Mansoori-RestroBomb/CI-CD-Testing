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


import pytest
from src.services.finder import group_solve as gsv


class _FakeDB:
    def __init__(self, docs): self._docs = docs
    @property
    def finderrestaurants(self): return self


@pytest.mark.asyncio
async def test_solve_returns_shortlist_and_avoids_allergens(monkeypatch):
    docs = []
    for i in range(12):
        docs.append({"finderSlug": f"s{i}", "name": f"R{i}", "area": "Bandra West",
                     "priceBand": "mid", "cuisines": ["Restaurant"], "geo": {},
                     "attributes": {"dietary_nuance": ["vegan_options", "jain_available"],
                                    "allergen_signals": (["nuts"] if i < 3 else []),
                                    "enrichment": {"confidence": 0.7}},
                     "sources": {"google": {"rating": 4.5 - i*0.05, "reviewCount": 200}}})
    async def fake_find(db, filt, limit=100): return [d for d in docs if _passes(filt, d)]
    monkeypatch.setattr(gsv, "_find_with_filter", fake_find)
    merged = {"area": "Bandra West", "occasion": "friends",
              "dietary_strict": ["vegan_options", "jain_available"], "avoid_allergens": ["nuts"],
              "budget_max_per_head_inr": 1200, "mood_weights": {}}
    res = await gsv.solve_group(_FakeDB(docs), merged)
    assert res["blocker"] is None
    assert len(res["pickSlugs"]) <= 9 and len(res["pickSlugs"]) >= 3
    assert all(s not in ("s0", "s1", "s2") for s in res["pickSlugs"])


def _passes(filt, d):
    need = (filt.get("attributes.dietary_nuance") or {}).get("$all", [])
    have = d["attributes"]["dietary_nuance"]
    return all(n in have for n in need)


@pytest.mark.asyncio
async def test_solve_blocker_when_zero(monkeypatch):
    async def fake_find(db, filt, limit=100): return []
    monkeypatch.setattr(gsv, "_find_with_filter", fake_find)
    merged = {"area": "A", "occasion": None, "dietary_strict": ["jain_available"],
              "avoid_allergens": ["nuts"], "budget_max_per_head_inr": 500, "mood_weights": {}}
    res = await gsv.solve_group(_FakeDB([]), merged)
    assert res["pickSlugs"] == [] and res["blocker"] is not None
    assert res["blocker"]["relaxable"] in ("avoid_allergens", "dietary_strict", "budget")
