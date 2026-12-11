from src.services.finder.name_clean import clean_display_name

def test_strips_promo_tails():
    assert clean_display_name("DP's Fast Food Center Matunga | BUY 1 GET 1 FREE Offers") == "DP's Fast Food Center Matunga"
    assert clean_display_name("Wok Hei - Chembur | BUY 1 GET 1 FREE OFEERS") == "Wok Hei - Chembur"
    assert "9167774307" not in clean_display_name("The Lighthouse / U-Tan Sea Resort at 9167774307")
    assert clean_display_name("The Panipuri Hub - Order Online Pani Puri") == "The Panipuri Hub"

def test_keeps_legit_names():
    assert clean_display_name("Free India Restaurant") == "Free India Restaurant"
    assert clean_display_name("Cafe Madras - Matunga") == "Cafe Madras - Matunga"
    assert "Sugar free" in clean_display_name("Sweegan - Vegan, Sugar free, Gluten Free")
    assert clean_display_name("Lucky Restaurant") == "Lucky Restaurant"

def test_empty_safe():
    assert clean_display_name("") == ""
    assert clean_display_name(None) is None
