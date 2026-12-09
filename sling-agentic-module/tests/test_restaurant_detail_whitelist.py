from src.services.finder.restaurant_detail import public_detail


def _full_doc():
    return {
        "_id": "abc", "finderSlug": "r1", "name": "R One", "area": "Bandra West",
        "city": "mumbai", "status": "active", "priceBand": "mid", "perHeadInr": 800,
        "cuisines": ["North Indian"], "geo": {"type": "Point", "coordinates": [72.8, 19.0]},
        "createdAt": "x", "updatedAt": "y",
        "attributes": {
            "signature_dishes": ["dal makhani"], "ambience": ["cozy"],
            "genuine_love": 0.8, "gem_signal": 0.5, "serves_as": ["full_meal"],
            "bar": True, "live_music": False, "outdoor": True,
            "noise_level": "moderate", "group_friendly": True,
            "enrichment": {"confidence": 0.7, "schema_version": "v6", "enriched_at": "z"},
        },
        "sources": {"google": {"placeId": "ChIJsecret", "website": "http://x", "rating": 4.3,
                               "reviewCount": 200, "phone": "022", "openHours": {"Mon": ["9-5"]},
                               "photoUrls": ["http://p1"], "reviews": [{"text": "secret review"}]}},
        "reviewHistogram": {"5": 100},
    }


def test_whitelist_keeps_only_public_fields():
    out = public_detail(_full_doc())
    # present (public)
    for k in ("slug", "name", "area", "cuisines", "priceBand", "rating", "reviewCount",
              "signatureDishes", "photoUrl", "bookingUrls"):
        assert k in out, f"missing key: {k}"
    assert out["name"] == "R One"
    assert out["rating"] == 4.3 and out["reviewCount"] == 200
    assert out["signatureDishes"] == ["dal makhani"]

def test_whitelist_strips_internals():
    out = public_detail(_full_doc())
    blob = str(out)
    # internals MUST be gone
    assert "sources" not in out
    assert "attributes" not in out or "enrichment" not in str(out.get("attributes"))
    assert "ChIJsecret" not in blob          # placeId not leaked in the body
    assert "secret review" not in blob        # raw reviews not dumped
    assert "schema_version" not in blob       # enrichment internals not leaked
    assert "_id" not in out and "geo" not in out
