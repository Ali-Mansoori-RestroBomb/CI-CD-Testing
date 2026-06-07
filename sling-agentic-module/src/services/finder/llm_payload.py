"""DPDP data minimization — what reaches the LLM provider is the user's SEARCH
TEXT ONLY, never identity (deviceId/sessionId) or precise location (lat/lng).
The geo lookup happens server-side in our own engine, not at the LLM.

DPDP-2 compliance: India's Digital Personal Data Protection Act 2023 requires
data minimization — only the minimum necessary personal data should be
processed. Precise GPS coordinates and device identity are not required by the
LLM to formulate a natural-language response; they are only needed by the
server-side search engine (find_restaurants / recommend()). This module is the
single choke-point that enforces that boundary.
"""

_ALLOWED = {"text"}


def strip_pii_for_llm(payload):
    """Return {'text': <search text>} — drop everything else (deviceId, lat, lng,
    sessionId, any identity). Accepts a str or a dict.

    Examples:
        strip_pii_for_llm("pizza near me")
        # -> {"text": "pizza near me"}

        strip_pii_for_llm({"text": "romantic dinner", "deviceId": "d1",
                            "lat": 19.06, "lng": 72.83, "sessionId": "s1"})
        # -> {"text": "romantic dinner"}
    """
    if isinstance(payload, str):
        return {"text": payload}
    if not isinstance(payload, dict):
        return {"text": ""}
    return {"text": str(payload.get("text") or "")}
