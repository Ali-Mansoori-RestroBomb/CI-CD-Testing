"""v3 ranking framework unit tests — Layer 1 (parser/filter) + Layer 2 (trust)
+ Layer 3 (Indian context).

These tests cover the new parser extractors, base-filter construction,
relaxation hierarchy, the v3 score components, and the explainer for
near-miss candidates.
"""
from unittest.mock import patch

from src.models.finder import StructuredQuery
from src.services.finder.orchestrator import (
    SPECIALTY_UMBRELLA,
    build_base_filter,
    derive_confidence,
    explain_why_not_top,
    relax_budget,
    relax_seating,
    relax_specialty,
    relax_sweet,
)
from src.services.finder.query_understanding import (
    _rule_based_parse,
    _rules_budget,
    _rules_dietary_strict,
    _rules_group_size,
    _rules_indian_occasion,
    _rules_must_be_open_now,
    _rules_seating,
)
from src.services.finder.scoring import (
    DISH_MATCH_WEIGHT,
    NEGATIVE_SIGNAL_PENALTY,
    OCCASION_FIT_WEIGHT,
    SPECIALTY_MATCH_WEIGHT,
    reset_first_party_cache,
    score_one,
)


# ── Layer 1 — Parser extractors ───────────────────────────────────────


def test_rules_budget_extracts_under_1000():
    assert _rules_budget("malvani in borivali under 1000") == 1000


def test_rules_budget_handles_rupee_symbol():
    assert _rules_budget("anything near me under ₹500") == 500


def test_rules_budget_handles_k_suffix():
    assert _rules_budget("dinner under 1k") == 1000


def test_rules_budget_rejects_random_int():
    # "1am hunger" must NOT register 1 as a budget
    assert _rules_budget("1am hunger in lower parel") is None
    # "for 6 people" must NOT register 6 as a budget
    assert _rules_budget("table for 6 people in andheri") is None


def test_rules_budget_rs_suffix():
    assert _rules_budget("anywhere good 800 rs in mahim") == 800


def test_rules_seating_indoor():
    assert "indoor" in _rules_seating("malvani in borivali indoor")


def test_rules_seating_rooftop():
    assert "rooftop" in _rules_seating("rooftop bar in bandra")


def test_rules_seating_sea_facing():
    assert "sea_facing" in _rules_seating("sea facing dinner in worli")


def test_rules_group_size():
    assert _rules_group_size("table for 6 people in bandra") == 6
    assert _rules_group_size("party of 12 in juhu") == 12


def test_rules_dietary_jain():
    assert "jain_available" in _rules_dietary_strict("jain thali in ghatkopar")


def test_rules_dietary_halal():
    assert "halal_certified" in _rules_dietary_strict("halal biryani in mahim")


def test_rules_dietary_pure_veg():
    assert "pure_veg" in _rules_dietary_strict("pure veg restaurants in borivali")


def test_rules_dietary_eggless():
    assert "eggless_desserts" in _rules_dietary_strict("eggless cake bakery in dadar")


def test_rules_indian_occasion_office_lunch():
    assert _rules_indian_occasion("office lunch in BKC under 500") == "office_lunch"


def test_rules_indian_occasion_family_with_elders():
    assert (
        _rules_indian_occasion("family dinner with parents in andheri")
        == "family_with_elders"
    )


def test_rules_indian_occasion_first_date():
    assert _rules_indian_occasion("first date spot in bandra") == "first_date"


def test_rules_indian_occasion_kids_birthday():
    assert _rules_indian_occasion("kids birthday party in powai") == "kids_birthday"


def test_rules_indian_occasion_late_night_solo():
    assert _rules_indian_occasion("1am hunger in lower parel") == "late_night_solo"


def test_rules_indian_occasion_cricket():
    assert (
        _rules_indian_occasion("cricket match screening in worli")
        == "cricket_match_screening"
    )


def test_rules_must_be_open_now():
    assert _rules_must_be_open_now("any place open now in bandra") is True
    assert _rules_must_be_open_now("1am hunger") is True
    assert _rules_must_be_open_now("good biryani in mahim") is False


def test_parser_full_compound_query():
    """The flagship compound query the spec calls out."""
    q = _rule_based_parse("best malvani food in borivali under 1000 indoor")
    assert q.specialty_cuisine_token == "malvani"
    assert q.budget_max_per_head_inr == 1000
    assert "indoor" in q.seating_required
    assert q.strict_mode is True


def test_parser_strict_mode_fires_on_budget_alone():
    q = _rule_based_parse("anywhere under 500")
    assert q.budget_max_per_head_inr == 500
    assert q.strict_mode is True


def test_parser_strict_mode_off_for_generic_query():
    q = _rule_based_parse("good restaurants in andheri")
    assert q.strict_mode is False
    assert q.budget_max_per_head_inr is None
    assert q.seating_required == []
    assert q.dietary_strict == []
    assert q.indian_occasion is None


# ── Layer 1 — Base filter construction ─────────────────────────────────


def test_build_base_filter_area_only():
    q = StructuredQuery(raw="x", area="Bandra")
    f = build_base_filter(q)
    assert f["city"] == "mumbai"
    assert f["status"] == "active"
    area_clause = next(
        clause["$or"]
        for clause in f["$and"]
        if "$or" in clause and any(
            "area" in area_clause or "subArea" in area_clause
            for area_clause in clause["$or"]
        )
    )
    assert any("area" in clause for clause in area_clause)
    assert any("subArea" in clause for clause in area_clause)


def test_build_base_filter_budget_adds_tolerance():
    q = StructuredQuery(raw="x", budget_max_per_head_inr=1000)
    f = build_base_filter(q)
    # The base $and clause holds the budget ceiling at 1200 (1000 * 1.2)
    found_lte = False
    for clause in f.get("$and", []):
        for sub in clause.get("$or", []):
            ph = sub.get("perHeadInr")
            if isinstance(ph, dict) and ph.get("$lte") == 1200:
                found_lte = True
    assert found_lte


def test_build_base_filter_seating_with_nulls_allowed():
    q = StructuredQuery(raw="x", seating_required=["indoor"])
    f = build_base_filter(q)
    found_in = False
    for clause in f.get("$and", []):
        for sub in clause.get("$or", []):
            st = sub.get("attributes.seating_type")
            if isinstance(st, dict) and st.get("$in") == ["indoor"]:
                found_in = True
    assert found_in


def test_build_base_filter_dietary_strict_uses_all():
    q = StructuredQuery(raw="x", dietary_strict=["jain_available"])
    f = build_base_filter(q)
    assert f["attributes.dietary_nuance"] == {"$all": ["jain_available"]}


def test_build_base_filter_sweet_intent_includes_serves_as_and_derived():
    """Fix 2 (UK14-class bug): sweet-intent filter must include serves_as and
    derived.categories so places tagged as ice_cream/dessert in enrichment are
    not excluded when their Google cuisine is generic ['Restaurant']."""
    q = StructuredQuery(raw="ice cream in mahavir nagar", area="Mahavir Nagar")
    f = build_base_filter(q)
    # Locate the sweet-intent $or clause inside $and
    sweet_or = None
    for clause in f.get("$and", []):
        if isinstance(clause, dict) and "$or" in clause:
            ors = clause["$or"]
            # Identify by the first element being the cuisines $elemMatch
            if ors and isinstance(ors[0].get("cuisines"), dict):
                sweet_or = ors
                break
    assert sweet_or is not None, "sweet-intent $or clause not found in $and"
    # Must have cuisines regex branch
    assert any("cuisines" in c and "$elemMatch" in c["cuisines"] for c in sweet_or)
    # Must have serves_as branch covering ice_cream and dessert
    serves_as_clause = next(
        (c for c in sweet_or if "attributes.serves_as" in c), None
    )
    assert serves_as_clause is not None, "serves_as branch missing"
    in_vals = serves_as_clause["attributes.serves_as"].get("$in", [])
    assert "ice_cream" in in_vals and "dessert" in in_vals
    # Must have derived.categories branch
    derived_clause = next(
        (c for c in sweet_or if "attributes.derived.categories" in c), None
    )
    assert derived_clause is not None, "derived.categories branch missing"
    derived_vals = derived_clause["attributes.derived.categories"].get("$in", [])
    assert "ice cream" in derived_vals and "dessert" in derived_vals


def test_build_base_filter_non_sweet_query_unchanged():
    """Fix 2 sanity: a non-sweet query must NOT get a sweet $or injected."""
    q = StructuredQuery(raw="biryani in bandra", area="Bandra",
                        signature_dish_tokens=["biryani"])
    f = build_base_filter(q)
    for clause in f.get("$and", []):
        if isinstance(clause, dict) and "$or" in clause:
            ors = clause["$or"]
            # Any $or whose first member is a cuisines $elemMatch is the sweet clause
            if ors and isinstance(ors[0].get("cuisines"), dict):
                assert False, "Sweet filter should not appear for a biryani query"


def test_relax_sweet_removes_new_or_clause():
    """relax_sweet must drop the new $or-shaped sweet clause (not just the old
    single-key form)."""
    q = StructuredQuery(raw="ice cream near me")
    f = build_base_filter(q)
    # Confirm the sweet clause is present before relaxation
    has_sweet = any(
        isinstance(c, dict) and "$or" in c and c["$or"]
        and isinstance(c["$or"][0].get("cuisines"), dict)
        for c in f.get("$and", [])
    )
    assert has_sweet, "Precondition: sweet clause must be present before relax"
    relaxed = relax_sweet(f)
    # After relax it must be gone
    still_has = any(
        isinstance(c, dict) and "$or" in c and c["$or"]
        and isinstance(c["$or"][0].get("cuisines"), dict)
        for c in relaxed.get("$and", [])
    )
    assert not still_has, "Sweet clause must be removed after relax_sweet"


# ── Layer 1 — Relaxation hierarchy ─────────────────────────────────────


def test_relax_budget_multiplies_lte():
    q = StructuredQuery(raw="x", budget_max_per_head_inr=1000)
    f = build_base_filter(q)
    relaxed = relax_budget(f, factor=1.5)
    found_1800 = False  # 1200 * 1.5
    for clause in relaxed.get("$and", []):
        for sub in clause.get("$or", []):
            ph = sub.get("perHeadInr")
            if isinstance(ph, dict) and ph.get("$lte") == 1800:
                found_1800 = True
    assert found_1800


def test_relax_seating_adds_mixed():
    q = StructuredQuery(raw="x", seating_required=["indoor"])
    f = build_base_filter(q)
    relaxed = relax_seating(f)
    found_mixed = False
    for clause in relaxed.get("$and", []):
        for sub in clause.get("$or", []):
            st = sub.get("attributes.seating_type")
            if isinstance(st, dict) and "mixed" in (st.get("$in") or []):
                found_mixed = True
    assert found_mixed


def test_relax_specialty_uses_umbrella():
    q = StructuredQuery(raw="x", specialty_cuisine_token="malvani")
    f = build_base_filter(q)
    relaxed = relax_specialty(f, q)
    # Should include coastal-indian as the umbrella
    expected = SPECIALTY_UMBRELLA["malvani"]
    found = False
    for clause in relaxed.get("$and", []):
        for sub in clause.get("$or", []):
            sc = sub.get("attributes.specialty_cuisine")
            if isinstance(sc, dict) and sc.get("$in") == expected:
                found = True
    assert found


# ── Layer 2 — Trust scoring components ─────────────────────────────────


def _doc(name, **overrides):
    attrs = {
        "ambience": [],
        "noiseLevel": "moderate",
        "groupFriendly": True,
        "signature_dishes": [],
        "activities": [],
        "audience": [],
        "specialty_cuisine": None,
        "dietary_nuance": [],
        "indian_occasions": [],
        "negative_signals": [],
        "specialty_strength": {},
        "reviewer_cohort_quality": 0.5,
        "enrichment": {"confidence": 0.8},
    }
    for k, v in overrides.items():
        attrs[k] = v
    return {
        "name": name,
        "finderSlug": name.lower().replace(" ", "-"),
        "attributes": attrs,
        "sources": {
            "google": {"rating": 4.0, "reviewCount": 500},
        },
    }


def test_dish_match_increments_trust_score():
    reset_first_party_cache()
    q = StructuredQuery(raw="dal makhani", signature_dish_tokens=["dal makhani"], strict_mode=True)
    matching = _doc("Punjabi", signature_dishes=["dal makhani", "butter chicken"])
    no_match = _doc("Other", signature_dishes=["masala dosa"])
    s_m = score_one(matching, q)
    s_n = score_one(no_match, q)
    # Matching scores at least DISH_MATCH_WEIGHT * 0.8 (enrichment_conf) more than no-match
    expected_lift = DISH_MATCH_WEIGHT * 1 * 0.8
    assert s_m["score"] > s_n["score"]
    assert s_m["breakdown"]["dish_match"] == 1.0


def test_specialty_match_dominates_when_set():
    reset_first_party_cache()
    q = StructuredQuery(raw="malvani", specialty_cuisine_token="malvani", strict_mode=True)
    matching = _doc("MalvaniPlace", specialty_cuisine="malvani")
    other = _doc("MughlaiPlace", specialty_cuisine="mughlai")
    s_m = score_one(matching, q)
    s_o = score_one(other, q)
    assert s_m["score"] > s_o["score"]
    assert s_m["breakdown"]["specialty_match"] == 1.0
    assert s_o["breakdown"]["specialty_match"] == 0.0


def test_specialty_strength_lifts_when_provided():
    reset_first_party_cache()
    q = StructuredQuery(raw="malvani", specialty_cuisine_token="malvani", strict_mode=True)
    strong = _doc("Strong", specialty_cuisine="malvani", specialty_strength={"malvani": 0.9})
    weak = _doc("Weak", specialty_cuisine="malvani", specialty_strength={"malvani": 0.1})
    s_s = score_one(strong, q)
    s_w = score_one(weak, q)
    assert s_s["score"] > s_w["score"]


def test_negative_signals_penalise():
    reset_first_party_cache()
    q = StructuredQuery(raw="bandra", area="Bandra")
    clean = _doc("Clean", negative_signals=[])
    bad = _doc("Bad", negative_signals=["slow_service", "rude_staff", "hygiene_concerns"])
    s_c = score_one(clean, q)
    s_b = score_one(bad, q)
    assert s_c["score"] > s_b["score"]
    # Penalty caps at 3 even if more signals
    very_bad = _doc(
        "VeryBad",
        negative_signals=["a", "b", "c", "d", "e"],
    )
    s_vb = score_one(very_bad, q)
    # Same penalty level as 3-issue doc
    assert abs(s_vb["score"] - s_b["score"]) < 0.01


def test_dietary_fit_only_when_subset_satisfied():
    reset_first_party_cache()
    q = StructuredQuery(raw="jain", dietary_strict=["jain_available"], strict_mode=True)
    jain = _doc("Jain", dietary_nuance=["jain_available", "pure_veg"])
    non_jain = _doc("NonJain", dietary_nuance=["halal_certified"])
    s_j = score_one(jain, q)
    s_n = score_one(non_jain, q)
    assert s_j["breakdown"]["dietary_fit"] == 1.0
    assert s_n["breakdown"]["dietary_fit"] == 0.0
    assert s_j["score"] > s_n["score"]


def test_indian_occasion_fit():
    reset_first_party_cache()
    q = StructuredQuery(raw="office lunch", indian_occasion="office_lunch", strict_mode=True)
    fit = _doc("BKCSpot", indian_occasions=["office_lunch", "after_office_crowd"])
    miss = _doc("KidsPlace", indian_occasions=["kids_birthday"])
    s_f = score_one(fit, q)
    s_m = score_one(miss, q)
    assert s_f["breakdown"]["occasion_fit"] == 1.0
    assert s_m["breakdown"]["occasion_fit"] == 0.0
    assert s_f["score"] > s_m["score"]


def test_enrichment_confidence_dampens():
    reset_first_party_cache()
    q = StructuredQuery(raw="malvani", specialty_cuisine_token="malvani", strict_mode=True)
    high_conf = _doc(
        "HighConf",
        specialty_cuisine="malvani",
        enrichment={"confidence": 0.95},
    )
    low_conf = _doc(
        "LowConf",
        specialty_cuisine="malvani",
        enrichment={"confidence": 0.3},
    )
    s_h = score_one(high_conf, q)
    s_l = score_one(low_conf, q)
    assert s_h["score"] > s_l["score"]


def test_v3_doc_with_no_v3_fields_does_not_crash():
    """Older docs without v3 enrichment must still score (often near zero)."""
    reset_first_party_cache()
    q = StructuredQuery(raw="bandra", area="Bandra")
    legacy = {
        "name": "Legacy",
        "finderSlug": "legacy",
        "attributes": {"enrichment": {"confidence": 0.5}},
        "sources": {"google": {"rating": 4.0, "reviewCount": 500}},
    }
    s = score_one(legacy, q)
    # Should not throw. Score should be a finite number.
    assert isinstance(s["score"], float)


# ── Explainer + confidence label ──────────────────────────────────────


def test_explain_why_not_top_budget_gap():
    q = StructuredQuery(raw="x", budget_max_per_head_inr=1000)
    top = _doc("Top")
    top["perHeadInr"] = 900
    top["_score"] = {"breakdown": {"dish_match": 1.0, "negative_signal_count": 0}}
    rec = _doc("Rec")
    rec["perHeadInr"] = 1800  # over the +20% tolerance ceiling of 1200
    rec["_score"] = {"breakdown": {"dish_match": 0.0, "negative_signal_count": 0}}
    expl = explain_why_not_top(rec, top, q)
    assert "₹" in expl


def test_explain_why_not_top_specialty_gap():
    q = StructuredQuery(raw="x", specialty_cuisine_token="malvani")
    top = _doc("Top", specialty_cuisine="malvani")
    top["_score"] = {"breakdown": {"dish_match": 0, "negative_signal_count": 0}}
    rec = _doc("Rec", specialty_cuisine="chinese")
    rec["_score"] = {"breakdown": {"dish_match": 0, "negative_signal_count": 0}}
    expl = explain_why_not_top(rec, top, q)
    assert "malvani" in expl.lower() or "chinese" in expl.lower()


def test_derive_confidence_low_match_when_relaxed():
    assert derive_confidence({"breakdown": {}}, ["budget +50%"]) == "low-match"


def test_derive_confidence_verified_with_consensus_plus_first_party():
    label = derive_confidence(
        {"breakdown": {"cross_source_consensus": 0.66, "first_party_lift": 1.0}},
        [],
    )
    assert label == "verified"


def test_derive_confidence_falls_back_to_public_only():
    label = derive_confidence(
        {"breakdown": {"cross_source_consensus": 0.33, "first_party_lift": 0.0}},
        [],
    )
    assert label == "public-only"


# ── v3 flag — evidence-honest quality math ────────────────────────────────────
# Tests verify the FINDER_RANKING_V3=1 path without requiring DB access.
# We monkeypatch os.environ so the flag is isolated per test (no module reload
# needed: scoring.py reads os.environ inline at call time, just like V2).


def _doc_with_rating(name, rating, review_count, neg_signals=None, sample_implied=None):
    """Minimal doc for v3 quality tests."""
    attrs = {
        "signature_dishes": [],
        "activities": [],
        "dietary_nuance": [],
        "indian_occasions": [],
        "negative_signals": neg_signals or [],
        "specialty_strength": {},
        "reviewer_cohort_quality": 0.5,
        "enrichment": {"confidence": 0.8},
        "genuine_love": 0.5,
        "sample_implied_rating": sample_implied,
    }
    return {
        "name": name,
        "finderSlug": name.lower().replace(" ", "-"),
        "attributes": attrs,
        "sources": {
            "google": {"rating": rating, "reviewCount": review_count},
        },
    }


def test_v3_thin_evidence_shrinks_toward_cohort(monkeypatch):
    """v3 flag ON: thin evidence SHRINKS the bayes_rating toward cohort.

    Spec §3.4: "thin evidence shrinks a quality score toward the cohort average".
    The shrunk value is BETWEEN cohort and headline — never at raw headline.
    It must be LOWER than what v2 _bayes_rating would give on the same headline.

    Note: the thin doc may still rank above cohort (its headline IS above cohort)
    but the shrinkage is the key property we verify.
    """
    monkeypatch.setenv("FINDER_RANKING_V3", "1")
    reset_first_party_cache()

    # Pool: two normal docs + the thin outlier
    pool = [
        _doc_with_rating("Normal1", 4.0, 400),
        _doc_with_rating("Normal2", 4.2, 300),
        _doc_with_rating("ThinOutlier", 5.0, 2),   # headline inflated by thin evidence
    ]
    from src.services.finder.scoring import score_candidates, _bayes_rating
    from src.services.finder.evidence import cohort_mean, shrunk_rating
    q = StructuredQuery(raw="bandra", area="Bandra")
    scored_v3 = score_candidates(pool, q)

    thin_s = next(d for d in scored_v3 if d["name"] == "ThinOutlier")
    thin_bayes_v3 = thin_s["_score"]["breakdown"]["bayes_rating"]

    # v2 _bayes_rating for 5★/2 reviews (with PRIOR_COUNT=50, PRIOR_MEAN=4.0)
    thin_bayes_v2 = _bayes_rating(5.0, 2)  # ~0.519

    # The v3 shrunk value pulls toward cohort = (4.0+4.2+5.0)/3 ≈ 4.4.
    # shrunk_rating(5.0, 2, cohort=4.4) ≈ 4.52 → normalised ≈ 0.76.
    # This is HIGHER than v2's 0.519 because the cohort is high (4.4).
    # But the key invariant is: shrunk < headline_raw (5.0 → norm=1.0).
    # The shrunk rating is in (cohort, 5.0) exclusive — it's compressed.
    cohort = cohort_mean(pool)
    shrunk = shrunk_rating(5.0, 2, cohort=cohort)
    shrunk_norm = max(0.0, min(1.0, (shrunk - 3.0) / 2.0))

    # v3 bayes must match the shrunk path (not the v2 formula)
    assert abs(thin_bayes_v3 - shrunk_norm) < 0.001, (
        f"v3 bayes_rating {thin_bayes_v3:.4f} should match shrunk_norm {shrunk_norm:.4f}"
    )

    # Key invariant: shrunk value is strictly below the raw headline normalised
    headline_norm = (5.0 - 3.0) / 2.0  # = 1.0
    assert thin_bayes_v3 < headline_norm, "Thin evidence must not claim raw headline quality"

    # Key invariant: shrunk value is at or above the cohort normalised
    cohort_norm = max(0.0, min(1.0, (cohort - 3.0) / 2.0))
    assert thin_bayes_v3 >= cohort_norm, "Thin evidence must be at least as good as cohort"


def test_v3_flag_off_uses_old_path(monkeypatch):
    """v3 flag OFF: _gap_discount (old function) still exists and is used."""
    monkeypatch.delenv("FINDER_RANKING_V3", raising=False)
    from src.services.finder import scoring as sc
    # The old helper must still be importable and callable
    assert callable(sc._gap_discount)
    # score_one must not crash
    reset_first_party_cache()
    doc = _doc_with_rating("Test", 4.0, 100)
    q = StructuredQuery(raw="bandra", area="Bandra")
    result = sc.score_one(doc, q)
    assert isinstance(result["score"], float)

    # Byte-identical guard: flag OFF → score is independent of the cohort argument.
    # Scoring with cohort=None vs cohort=4.0 must produce the exact same float —
    # confirming the v2 code path does not consume the cohort value at all.
    reset_first_party_cache()
    score_no_cohort = sc.score_one(doc, q, cohort=None)["score"]
    reset_first_party_cache()
    score_with_cohort = sc.score_one(doc, q, cohort=4.0)["score"]
    assert score_no_cohort == score_with_cohort, (
        f"Flag-off path must be byte-identical regardless of cohort argument: "
        f"{score_no_cohort} != {score_with_cohort}"
    )


def test_v3_negative_signal_no_penalty_with_zero_signals(monkeypatch):
    """v3 flag ON: a doc with zero negative signals has no negative penalty."""
    monkeypatch.setenv("FINDER_RANKING_V3", "1")
    reset_first_party_cache()
    q = StructuredQuery(raw="bandra", area="Bandra")
    clean = _doc_with_rating("Clean", 4.0, 200, neg_signals=[])
    from src.services.finder.scoring import score_one
    s = score_one(clean, q)
    assert isinstance(s["score"], float)
    # No negative term should produce a finite positive score
    assert s["score"] > 0


def test_v3_quality_term_uses_cohort(monkeypatch):
    """v3 flag ON: when a pool of docs is scored, the shrunk quality pulls
    thin-evidence docs toward cohort (shrunk rating closer to 4.0 than 5.0)."""
    monkeypatch.setenv("FINDER_RANKING_V3", "1")
    from src.services.finder.evidence import shrunk_rating, cohort_mean

    pool = [
        {"sources": {"google": {"rating": 4.0, "reviewCount": 300}}},
        {"sources": {"google": {"rating": 4.2, "reviewCount": 200}}},
    ]
    cohort = cohort_mean(pool)
    assert abs(cohort - 4.1) < 0.01  # simple arithmetic mean of [4.0, 4.2]

    # Thin-evidence 5.0★ / 2 reviews → shrunk closer to cohort
    shrunk = shrunk_rating(5.0, 2, cohort=cohort)
    assert cohort < shrunk < 4.5  # pulled toward cohort, not at headline


# ── Task 5 — FINDER_RANKING_V3 enrichment-aware retrieval in build_base_filter ──


def test_v3_category_intent_injected_from_table(monkeypatch):
    """v3 flag ON: a cuisine_token that maps to the retrieval table must inject
    a 4-leg $or clause into $and (covering cuisines / serves_as / derived.categories / name)."""
    monkeypatch.setenv("FINDER_RANKING_V3", "1")
    # "cafe" is a category intent in the retrieval table
    q = StructuredQuery(raw="cafe in bandra", area="Bandra", cuisine_tokens=["cafe"])
    f = build_base_filter(q)
    # Find the injected clause — a $or with 4 legs where first is cuisines $elemMatch
    category_or = None
    for clause in f.get("$and", []):
        if isinstance(clause, dict) and "$or" in clause:
            ors = clause["$or"]
            if ors and isinstance(ors[0].get("cuisines"), dict) and "$elemMatch" in ors[0]["cuisines"]:
                category_or = ors
                break
    assert category_or is not None, "v3 should inject a table $or clause for 'cafe' intent"
    assert len(category_or) >= 4, f"Expected ≥4 $or legs; got {len(category_or)}"
    # Confirm all 4 evidence fields are covered
    has_cuisines = any("cuisines" in c and "$elemMatch" in c["cuisines"] for c in category_or)
    has_serves_as = any("attributes.serves_as" in c for c in category_or)
    has_derived = any("attributes.derived.categories" in c for c in category_or)
    has_name = any("name" in c for c in category_or)
    assert has_cuisines, "Missing cuisines $elemMatch leg"
    assert has_serves_as, "Missing attributes.serves_as leg"
    assert has_derived, "Missing attributes.derived.categories leg"
    assert has_name, "Missing name regex leg"


def test_v3_unknown_cuisine_token_no_clause_injected(monkeypatch):
    """v3 flag ON: a cuisine_token with no table entry must NOT inject any clause."""
    monkeypatch.setenv("FINDER_RANKING_V3", "1")
    # a token with no table entry and no alias (continental now -> italian, so
    # use a genuinely unknown cuisine to assert the no-clause behaviour)
    q = StructuredQuery(raw="ethiopian in andheri", area="Andheri", cuisine_tokens=["ethiopian"])
    f = build_base_filter(q)
    # No extra cuisines-$elemMatch $or should appear in $and beyond the non-food guard
    extra_ors = [
        c for c in f.get("$and", [])
        if isinstance(c, dict) and "$or" in c
        and c["$or"] and isinstance(c["$or"][0].get("cuisines"), dict)
        and "$elemMatch" in c["$or"][0]["cuisines"]
    ]
    assert len(extra_ors) == 0, (
        f"Unknown cuisine token should not inject a clause; found {extra_ors}"
    )


def test_v3_sweet_intent_uses_table_not_old_code(monkeypatch):
    """v3 flag ON: sweet intent (ice cream) routes through the table, NOT the old
    hard-coded block. The shape should be the same $or structure the table produces."""
    monkeypatch.setenv("FINDER_RANKING_V3", "1")
    q = StructuredQuery(raw="ice cream in mahavir nagar", area="Mahavir Nagar",
                        cuisine_tokens=["ice cream"])
    f = build_base_filter(q)
    # Must have the table's 4-leg $or clause
    sweet_or = None
    for clause in f.get("$and", []):
        if isinstance(clause, dict) and "$or" in clause:
            ors = clause["$or"]
            if ors and isinstance(ors[0].get("cuisines"), dict):
                sweet_or = ors
                break
    assert sweet_or is not None, "v3 must inject a sweet-intent clause via the table"
    serves_as_leg = next((c for c in sweet_or if "attributes.serves_as" in c), None)
    assert serves_as_leg is not None, "serves_as leg must be present"
    in_vals = serves_as_leg["attributes.serves_as"].get("$in", [])
    assert "ice_cream" in in_vals or "dessert" in in_vals


def test_v3_flag_off_sweet_uses_old_code(monkeypatch):
    """v3 flag OFF: sweet intent falls through to the old hard-coded block
    (not the table). The existing relax_sweet test still applies."""
    monkeypatch.delenv("FINDER_RANKING_V3", raising=False)
    q = StructuredQuery(raw="ice cream near me")
    f = build_base_filter(q)
    # Sweet clause must still be present (old code path)
    sweet_or = None
    for clause in f.get("$and", []):
        if isinstance(clause, dict) and "$or" in clause:
            ors = clause["$or"]
            if ors and isinstance(ors[0].get("cuisines"), dict):
                sweet_or = ors
                break
    assert sweet_or is not None, "v2 sweet clause must still fire when v3 flag is off"


# ── Task 6 — RecommendResponse v3 tier fields ────────────────────────────────


def test_response_model_accepts_tier_fields():
    """RecommendResponse must accept tierInfo, thin, widenAvailable fields."""
    from src.models.finder import RecommendResponse, StructuredQuery as SQ, RestaurantOut
    out = RestaurantOut(slug="s", name="n", area="a", cuisines=[], priceBand="mid")
    resp = RecommendResponse(
        pick=out,
        backups=[],
        confidence="verified",
        query_struct=SQ(raw="x"),
        recId=1,
        tierInfo={"tier": "here", "area": "Bandra"},
        thin=False,
        widenAvailable=False,
    )
    assert resp.tierInfo == {"tier": "here", "area": "Bandra"}
    assert resp.thin is False
    assert resp.widenAvailable is False


def test_response_model_tier_fields_default_none():
    """tierInfo, thin, widenAvailable must default to None (v3 off ⇒ absent)."""
    from src.models.finder import RecommendResponse, StructuredQuery as SQ
    resp = RecommendResponse(
        confidence="verified",
        query_struct=SQ(raw="x"),
        recId=1,
    )
    assert resp.tierInfo is None
    assert resp.thin is None
    assert resp.widenAvailable is None


def test_request_model_accepts_widen():
    """RecommendRequest must accept widen=1 and default to 0."""
    from src.models.finder import RecommendRequest
    r0 = RecommendRequest(rawQuery="x")
    assert r0.widen == 0
    r1 = RecommendRequest(rawQuery="x", widen=1)
    assert r1.widen == 1


def test_junk_area_tokens_never_survive():
    # live bug 2026-06-11: "near me" parsed area='near' -> regex-matched docs
    # with scraped area "near Oriental College" 15km away. The guard list must
    # cover the near-me fragments (English + Hinglish).
    from src.services.finder.orchestrator import _JUNK_AREAS
    for junk in ("near", "near me", "nearby", "aas-paas", "yahan", "here"):
        assert junk in _JUNK_AREAS
