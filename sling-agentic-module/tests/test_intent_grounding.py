import asyncio
from src.services.finder import intent_grounding


class FakeColl:
    async def aggregate(self, pipeline):
        # emulate $unwind cuisines + $group count + $sort + $limit
        rows = [
            {"_id": "Health food restaurant", "n": 120},
            {"_id": "Cafe", "n": 900},
            {"_id": "Cake shop", "n": 80},
            {"_id": "ATM", "n": 50},                # non-food → filtered (matches "atm")
            {"_id": "Bank branch", "n": 5},         # non-food → filtered (matches "bank")
            {"_id": "Salad shop", "n": 30},
        ]
        for r in rows:
            yield r


class FakeDB:
    finderrestaurants = FakeColl()


def test_food_categories_filters_non_food_and_lowercases():
    cats = asyncio.run(intent_grounding.food_categories(FakeDB(), limit=10))
    assert "health food restaurant" in cats
    assert "cafe" in cats
    assert "salad shop" in cats
    assert "atm" not in cats and "bank branch" not in cats   # non-food filtered


def test_food_categories_respects_limit():
    cats = asyncio.run(intent_grounding.food_categories(FakeDB(), limit=2))
    assert len(cats) <= 2


def test_is_food_category():
    assert intent_grounding._is_food_category("Health food restaurant") is True
    assert intent_grounding._is_food_category("ATM") is False
