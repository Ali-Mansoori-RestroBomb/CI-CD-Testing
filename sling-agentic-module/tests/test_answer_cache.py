import time
from src.agent import answer_cache as ac

def test_hit_miss_and_normalization():
    ac._CACHE.clear()
    assert ac.get_cached("r1", "aaj ka sales?") is None
    ac.set_cached("r1", "aaj ka sales?", {"text": "₹720"})
    assert ac.get_cached("r1", "  Aaj ka Sales ") == {"text": "₹720"}   # case/space/punct normalized
    assert ac.get_cached("r2", "aaj ka sales?") is None                 # per-restaurant

def test_ttl_expiry():
    ac._CACHE.clear()
    ac.set_cached("r1", "q", {"text": "x"}, ttl=0.01)
    time.sleep(0.02)
    assert ac.get_cached("r1", "q") is None

def test_invalidate_restaurant():
    ac._CACHE.clear()
    ac.set_cached("r1", "q1", {"text": "a"}); ac.set_cached("r1", "q2", {"text": "b"}); ac.set_cached("r2", "q1", {"text": "c"})
    ac.invalidate_restaurant("r1")
    assert ac.get_cached("r1", "q1") is None and ac.get_cached("r1", "q2") is None
    assert ac.get_cached("r2", "q1") == {"text": "c"}


def test_semantic_match_by_cosine():
    ac._CACHE.clear()
    ac.set_cached("r1", "aaj ka sales", {"text": "₹720"}, embedding=[1.0, 0.0, 0.0])
    assert ac.get_semantic("r1", [0.99, 0.02, 0.0]) == {"text": "₹720"}  # near → hit
    assert ac.get_semantic("r1", [0.0, 1.0, 0.0]) is None                # far → miss
    assert ac.get_semantic("r2", [1.0, 0.0, 0.0]) is None                # other restaurant → miss
    assert ac.get_semantic("r1", None) is None                          # no embedder → miss
