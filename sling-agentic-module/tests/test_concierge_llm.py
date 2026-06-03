from src.services.finder.concierge_llm import pick_model, _provider_of

def test_provider_detection():
    assert _provider_of("claude-haiku-4-5-20251001") == "anthropic"
    assert _provider_of("gpt-4o-mini") == "openai"
    assert _provider_of("llama-3.3-70b-versatile") == "openai"  # groq via openai-compat

def test_pick_model_escalates_on_hard_turn():
    cheap, smart = "gpt-4o-mini", "claude-haiku-4-5-20251001"
    assert pick_model("biryani in bandra", cheap, smart) == cheap
    hard = "find a rooftop bar in bandra with jain food under 800 for 8 people that's open now and good for parents"
    assert pick_model(hard, cheap, smart) == smart


def test_pick_model_routes_vague_clarifying_turns_to_smart():
    cheap, smart = "gpt-4o-mini", "claude-haiku-4-5-20251001"
    # Vague / short asks that need a clarifying chip-question → smart (it
    # reliably emits propose_replies chips).
    assert pick_model("what should i eat", cheap, smart) == smart
    assert pick_model("something cheesy", cheap, smart) == smart
    assert pick_model("i'm hungry", cheap, smart) == smart
    assert pick_model("suggest something", cheap, smart) == smart


def test_pick_model_keeps_specific_dish_plus_area_cheap():
    cheap, smart = "gpt-4o-mini", "claude-haiku-4-5-20251001"
    # A concrete dish + area is already searchable — stays cheap even though
    # it's short.
    assert pick_model("biryani in bandra", cheap, smart) == cheap
    assert pick_model("pizza in andheri", cheap, smart) == cheap
    # A craving with a clear area cue is searchable too.
    assert pick_model("something cheesy near me", cheap, smart) == cheap
