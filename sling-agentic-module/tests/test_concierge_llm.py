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
