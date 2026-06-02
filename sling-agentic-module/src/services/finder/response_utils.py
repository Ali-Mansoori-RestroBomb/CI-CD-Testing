"""Shared serialisation helpers for Finder HTTP responses.

Centralised here so both the /recommend route and the concierge card SSE
emit exactly the same public shape — no query_struct leak, no near_miss
score exposure.
"""


def public_recommend_dict(resp) -> dict:
    """Serialise a RecommendResponse to a public-safe dict.

    Strips the one truly internal field (query_struct — the raw parsed query
    that contains LLM-extracted tokens the client has no use for) while
    KEEPING the user-facing transparency fields:
      • relaxed   — which constraints were loosened (transparency banner)
      • near_miss — honourable mentions (alternate cards)

    Within near_miss, the raw ranking `score` float is stripped so clients
    never see internal scoring values.  All other near_miss fields (slug,
    name, area, would_match_if) are user-facing and kept.
    """
    d = resp.model_dump(exclude={"query_struct"})
    # Strip raw score from each near_miss entry (internal ranking float).
    if d.get("near_miss"):
        for entry in d["near_miss"]:
            entry.pop("score", None)
    return d
