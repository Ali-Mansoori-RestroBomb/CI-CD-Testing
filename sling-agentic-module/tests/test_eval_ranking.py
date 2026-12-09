from scripts.eval_ranking import load_catalog, run, CASES
from src.services.finder.scoring import score_candidates as v1


def test_fixture_loads_three_docs():
    assert len(load_catalog()) == 3


def test_v1_FAILS_the_biryani_case():
    # Baseline: today's additive scorer hands biryani to the high-volume bar.
    results = run(v1)
    biryani = next(r for r in results if r["label"].startswith("biryani"))
    assert biryani["pass"] is False  # documents the bug we are fixing
