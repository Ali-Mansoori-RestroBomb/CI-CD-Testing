"""Finder ranking v2 — relevance-first scoring core.
score = match_strength(doc,q) [0,1] × quality_modifier(doc) [0.6,1.4] + situational(doc,q,loc).
Pure functions; reuse the helpers in services/finder/scoring.py."""
