from src.ingest.google_scrape import _price_band


def test_midpoint_mapping():
    assert _price_band("₹400–1,200") == "mid"      # midpoint 800 -> mid (was 'value' under old lower-bound logic)
    assert _price_band("₹2,000–4,000") == "premium"  # midpoint 3000 -> premium
    assert _price_band("₹200–400") == "value"        # midpoint 300 -> value
    assert _price_band("₹1,000") == "mid"            # single value 1000 -> mid


def test_defaults_and_garbage():
    assert _price_band(None) == "mid"
    assert _price_band("") == "mid"
    assert _price_band("no digits here") == "mid"


def test_old_lower_bound_behaviour_gone():
    # Under the OLD logic '₹400–1,200' used low=400 -> 'value'. Midpoint(800) -> 'mid'.
    assert _price_band("₹400–1,200") != "value"
