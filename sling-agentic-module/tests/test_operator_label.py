from src.agent.sling_agent import _action_label

def test_labels_for_operator_actions():
    assert _action_label("tool_add_ingredient_stock",
        {"ingredient_name": "Onion", "quantity": 20, "unit": "kg"}) == "Add 20 kg Onion to stock"
    assert _action_label("tool_log_ingredient_waste",
        {"ingredient_name": "Paneer", "quantity": 1.5, "unit": "kg"}) == "Log 1.5 kg Paneer as waste"
    assert _action_label("tool_create_offer",
        {"label": "Happy Hour", "offer_type": "percentage", "value": 20}) == "Create offer 'Happy Hour' — 20% off"
    assert _action_label("tool_create_offer",
        {"label": "Flat 50", "offer_type": "fixed", "value": 50}) == "Create offer 'Flat 50' — ₹50 off"

def test_labels_for_existing_writes_and_fallback():
    assert _action_label("tool_update_item_price", {"new_price": 120}) == "Change price to ₹120"
    assert _action_label("tool_update_item_availability", {"available": False}) == "Mark item unavailable"
    assert _action_label("tool_create_announcement", {}) == "Send announcement"
    assert _action_label("tool_something_new", {}) == "something new"  # graceful fallback


def test_label_for_create_ingredient():
    assert _action_label("tool_create_ingredient", {"name": "Onion", "unit": "kg"}) == "Create ingredient Onion in kg"
    assert _action_label("tool_create_ingredient", {"name": "Onion", "unit": "kg", "initial_stock": 10}) == "Create ingredient Onion in kg (+10 kg)"
