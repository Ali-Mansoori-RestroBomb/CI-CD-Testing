from src.services.finder.concierge import _is_off_category


class _Intent:
    signature_dish_tokens = ["salads", "bowls"]
    cuisine_tokens = ["health food"]
    specialty_cuisine_token = None


def test_off_category_true_for_cake_when_asked_salad():
    pick = {"name": "LOC-Lots of Cakes", "cuisines": ["Cake shop"], "signatureDishes": ["cake"]}
    assert _is_off_category(_Intent(), pick) is True


def test_off_category_false_when_pick_matches():
    pick = {"name": "NUTRIHEALTH", "cuisines": ["Health food restaurant"], "signatureDishes": ["salads"]}
    assert _is_off_category(_Intent(), pick) is False


def test_off_category_false_when_no_food_asked():
    class Bare:
        signature_dish_tokens = []; cuisine_tokens = []; specialty_cuisine_token = None
    assert _is_off_category(Bare(), {"name": "Anywhere", "cuisines": ["Cafe"]}) is False
