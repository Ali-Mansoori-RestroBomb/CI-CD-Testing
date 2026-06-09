from src.services.finder.query_understanding import understand


def test_chocolate_is_a_food_intent():
    q = understand("best chocolate dessert place", no_llm=True)
    # must NOT be vague: a dessert/chocolate ask has to carry a structured food signal
    assert bool(q.signature_dish_tokens or q.cuisine_tokens or q.specialty_cuisine_token), \
        f"chocolate/dessert parsed as vague: dishes={q.signature_dish_tokens} cuisines={q.cuisine_tokens} spec={q.specialty_cuisine_token}"


def test_brownie_is_a_food_intent():
    q = understand("where can I get a good brownie", no_llm=True)
    assert bool(q.signature_dish_tokens or q.cuisine_tokens or q.specialty_cuisine_token)
