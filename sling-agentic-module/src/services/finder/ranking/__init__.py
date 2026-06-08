"""Finder ranking v2 — relevance-first scoring core.
score = match_strength(doc,q) [0,1] × quality_modifier(doc) [0.6,1.4] + situational(doc,q,loc).
Pure functions; reuse the helpers in services/finder/scoring.py."""
from src.services.finder.ranking.score_v2 import score_one_v2, score_candidates_v2  # noqa: E402,F401
