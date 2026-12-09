"""Plan 5 — experiential (vibe/occasion) fit for the v2 ranker. Pure functions.
Ports the proven (but never-weighted) v1 OCCASION_WEIGHTS / occasion_fit /
vibe-mismatch logic and adds mood / activity / indian-occasion / audience axes.
A query's vibe_fit is the average of the axes the user actually expressed."""
from __future__ import annotations

from src.models.finder import StructuredQuery

OCCASION_WEIGHTS = {
    "date":        {"ambience": 0.50, "music": 0.05, "bar": 0.10, "outdoor": 0.15, "quiet": 0.20, "group": 0.00},
    "drinks":      {"ambience": 0.15, "music": 0.20, "bar": 0.40, "outdoor": 0.10, "quiet": 0.00, "group": 0.15},
    "friends":     {"ambience": 0.25, "music": 0.20, "bar": 0.15, "outdoor": 0.10, "quiet": 0.00, "group": 0.30},
    "family":      {"ambience": 0.30, "music": 0.00, "bar": 0.00, "outdoor": 0.10, "quiet": 0.20, "group": 0.40},
    "solo":        {"ambience": 0.40, "music": 0.00, "bar": 0.05, "outdoor": 0.15, "quiet": 0.30, "group": 0.10},
    "celebration": {"ambience": 0.35, "music": 0.15, "bar": 0.15, "outdoor": 0.10, "quiet": 0.00, "group": 0.25},
}
NICE_AMBIENCE = {"cozy", "aesthetic", "romantic", "classy", "chill", "intimate", "elegant"}
_INTIMATE_OCCASIONS = {"date", "solo"}
_LOUD_AMBIENCE = {"lively", "loud", "buzzing", "party", "energetic", "high-energy"}
_MOOD_SYNONYMS = {
    "romantic": {"romantic", "cozy", "intimate", "classy", "candlelit"},
    "cozy": {"cozy", "chill", "quiet", "calm", "relaxed", "intimate"},
    "chill": {"chill", "cozy", "relaxed", "calm", "casual", "laid-back"},
    "quiet": {"quiet", "calm", "peaceful", "intimate", "cozy"},
    "lively": {"lively", "buzzing", "energetic", "vibrant", "fun", "happening"},
    "fun": {"fun", "lively", "buzzing", "quirky", "vibrant"},
    "classy": {"classy", "upscale", "elegant", "fine", "sophisticated"},
    "aesthetic": {"aesthetic", "instagrammable", "pretty", "scenic", "stylish"},
}


def _attr(a: dict, *keys):
    for k in keys:
        if k in a and a[k] is not None:
            return a[k]
    return None


def _lset(v) -> set:
    return {str(x).lower() for x in (v or [])}


def is_experiential(q: StructuredQuery) -> bool:
    return bool(
        getattr(q, "occasion", None) or getattr(q, "mood", None)
        or getattr(q, "activity_tokens", None) or getattr(q, "indian_occasion", None)
        or getattr(q, "audience_tokens", None)
    )


def _occasion_axis(a: dict, occasion: str) -> float:
    w = OCCASION_WEIGHTS.get(occasion) or OCCASION_WEIGHTS["friends"]
    amb = _lset(_attr(a, "ambience"))
    amb_s = 1.0 if amb & NICE_AMBIENCE else 0.5
    music_s = 1.0 if (_attr(a, "dj") or _attr(a, "live_music", "liveMusic")) else 0.3
    bar_s = 1.0 if _attr(a, "bar") else 0.2
    out_s = 1.0 if _attr(a, "outdoor") else 0.5
    noise = str(_attr(a, "noise_level", "noiseLevel") or "").lower()
    quiet_s = 1.0 if noise == "quiet" else (0.5 if noise == "moderate" else 0.2)
    group_s = 1.0 if _attr(a, "group_friendly", "groupFriendly") else 0.3
    return (w["ambience"] * amb_s + w["music"] * music_s + w["bar"] * bar_s
            + w["outdoor"] * out_s + w["quiet"] * quiet_s + w["group"] * group_s)


def _mood_axis(a: dict, moods: list) -> float:
    want: set = set()
    for m in moods:
        ml = str(m).lower()
        want |= _MOOD_SYNONYMS.get(ml, {ml})
    have = _lset(_attr(a, "ambience")) | _lset(_attr(a, "good_for_mood"))
    return 1.0 if (want & have) else 0.3


def _activity_axis(a: dict, tokens: list) -> float:
    have = _lset(_attr(a, "activities"))
    want = {str(t).lower() for t in tokens}
    return 1.0 if (want & have) else 0.2


def _audience_axis(a: dict, tokens: list) -> float:
    want = {str(t).lower() for t in tokens}
    amb = _lset(_attr(a, "ambience"))
    group = bool(_attr(a, "group_friendly", "groupFriendly"))
    parts = []
    if {"families", "large_groups"} & want:
        parts.append(1.0 if group else 0.3)
    if {"couples"} & want:
        parts.append(1.0 if amb & {"romantic", "intimate", "cozy"} else 0.4)
    if {"young_professionals", "after_office_crowd", "networking_crowd"} & want:
        parts.append(1.0 if amb & {"classy", "lively", "upscale"} else 0.5)
    return sum(parts) / len(parts) if parts else 0.5


def _indian_occasion_axis(a: dict, io: str) -> float:
    return 1.0 if io.lower() in _lset(_attr(a, "indian_occasions")) else 0.3


def _vibe_mismatch(a: dict, q: StructuredQuery) -> bool:
    moods = {str(m).lower() for m in (getattr(q, "mood", None) or [])}
    if getattr(q, "occasion", None) not in _INTIMATE_OCCASIONS and not (moods & {"romantic", "quiet", "cozy"}):
        return False
    noise = str(_attr(a, "noise_level", "noiseLevel") or "").lower()
    amb = _lset(_attr(a, "ambience"))
    return bool(
        noise in {"loud", "lively", "high"}
        or _attr(a, "dj") or _attr(a, "live_music", "liveMusic")
        or (amb & _LOUD_AMBIENCE)
    )


def vibe_fit(doc: dict, q: StructuredQuery) -> float:
    if not is_experiential(q):
        return 0.0
    a = doc.get("attributes") or {}
    axes: list = []
    if getattr(q, "occasion", None):
        axes.append(_occasion_axis(a, q.occasion))
    if getattr(q, "mood", None):
        axes.append(_mood_axis(a, q.mood))
    if getattr(q, "activity_tokens", None):
        axes.append(_activity_axis(a, q.activity_tokens))
    if getattr(q, "indian_occasion", None):
        axes.append(_indian_occasion_axis(a, q.indian_occasion))
    if getattr(q, "audience_tokens", None):
        axes.append(_audience_axis(a, q.audience_tokens))
    if not axes:
        return 0.0
    fit = sum(axes) / len(axes)
    if _vibe_mismatch(a, q):
        fit *= 0.4
    return max(0.0, min(1.0, fit))
