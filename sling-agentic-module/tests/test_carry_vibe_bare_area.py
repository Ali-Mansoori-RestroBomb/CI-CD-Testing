"""Bare-area SWAP keeps the prior vibe: typing just a new area name carries the
previous turn's 'what' (mood/cuisine/budget) onto the new area, but a fresh vibe
tile never inherits the prior area (the safe direction guard)."""
from src.models.finder import StructuredQuery
from src.services.finder.concierge import _carry_vibe_on_bare_area, _is_bare_what


def test_bare_area_inherits_prior_vibe():
    prev = StructuredQuery(raw="cozy date in bandra", area="bandra west",
                           mood=["romantic"], occasion="date", budget_max_per_head_inr=1500)
    # fresh "andheri" — area recovered, no 'what'
    intent = StructuredQuery(raw="andheri", area="andheri")
    out = _carry_vibe_on_bare_area(intent, fresh=intent, prev=prev, continued=False)
    assert out.area == "andheri"            # WHERE swapped
    assert out.mood == ["romantic"]          # WHAT inherited
    assert out.occasion == "date"
    assert out.budget_max_per_head_inr == 1500


def test_fresh_vibe_does_not_inherit_prior_area():
    # the leak case in reverse: a fresh vibe with its own 'what' must stay put —
    # the carry only fires when THIS turn is bare-what.
    prev = StructuredQuery(raw="cozy date in bandra", area="bandra west", mood=["romantic"])
    intent = StructuredQuery(raw="cheap good food under 500",
                             budget_max_per_head_inr=500)  # has a 'what', no area
    out = _carry_vibe_on_bare_area(intent, fresh=intent, prev=prev, continued=False)
    assert out.area is None                  # area NEVER travels forward
    assert not out.mood                      # prior vibe NOT pulled in


def test_no_carry_on_continuation():
    prev = StructuredQuery(raw="cozy date in bandra", area="bandra west", mood=["romantic"])
    intent = StructuredQuery(raw="a different one", area="andheri")
    out = _carry_vibe_on_bare_area(intent, fresh=intent, prev=prev, continued=True)
    assert not out.mood                      # refine path handles its own merge


def test_no_carry_without_prior_vibe():
    prev = StructuredQuery(raw="bandra", area="bandra west")   # prev itself bare
    intent = StructuredQuery(raw="andheri", area="andheri")
    out = _carry_vibe_on_bare_area(intent, fresh=intent, prev=prev, continued=False)
    assert _is_bare_what(out)                # nothing to carry → still bare
