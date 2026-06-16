"""Plan 6 Layer 3 — deterministic concierge turn planner. Decides the MODE
(CHAT / CLARIFY / ANSWER) from the accumulated intent + generates engine chips,
so the chat narrows reliably to a great pick. CHAT falls through to the LLM for
chit-chat; CLARIFY/ANSWER are engine-driven. Pure (no I/O)."""
from __future__ import annotations

import re

from src.models.finder import StructuredQuery
from src.services.finder.ranking.vibe import is_experiential

CLARIFY_CAP = 2

_SMALLTALK_RE = re.compile(
    r"^\s*(hi+|hey+|hello|yo|namaste|hola|sup|thanks?|thank you|thx|ty|ok(ay)?|cool|nice|"
    r"good (morning|afternoon|evening)|who are you|what can you do|help|how are you|"
    r"wassup|what's up|whats up)\b[\s!.?]*$",
    re.IGNORECASE,
)
_MORE_RE = re.compile(r"\b(more|show more|see more|more options?|others?|what else|next few)\b", re.IGNORECASE)
_DIFFERENT_RE = re.compile(r"\b(different|another|some other|switch it|not (this|that)|else)\b", re.IGNORECASE)
# A question ABOUT the restaurant already on screen ("what's good here / best dish
# / must-try / what to order / their specialty"). When the card is up, these
# should answer about THAT place, not start a new search.
_PICK_Q_RE = re.compile(
    r"\b(best dish|what'?s good|whats good|must.?try|what to (order|eat|get|try)|"
    r"what should i (order|eat|get|try|have)|signature|special(i?ty|ity)|famous for|"
    r"recommend (a |any )?(dish|something)|good here|what'?s special|their best|top dish|"
    r"popular dish|what do they (have|serve|make)|is it good|how'?s the (food|place)|"
    r"worth it|what'?s the (best|must)|menu|veg options?|good for (kids|family|date)|"
    r"why (this|it|here)|why recommend(ed)?|why (did you )?(pick|suggest|choose)( (this|it))?|"
    r"what makes (it|this) (special|good)|tell me more)\b",
    re.IGNORECASE,
)


def is_pick_question(message: str) -> bool:
    """True when the message reads like a question about the on-screen pick
    (answer from its details) rather than a new search."""
    return bool(_PICK_Q_RE.search(message or ""))

AREA_CHIPS = [
    {"label": "near me", "value": "near me"},
    {"label": "Bandra", "value": "Bandra"},
    {"label": "Andheri", "value": "Andheri"},
    {"label": "Lower Parel", "value": "Lower Parel"},
    {"label": "Colaba", "value": "Colaba"},
]
VIBE_CHIPS = [
    {"label": "date night", "value": "date night"},
    {"label": "with friends", "value": "with friends"},
    {"label": "family", "value": "family dinner"},
    {"label": "quick bite", "value": "quick bite"},
    {"label": "drinks", "value": "drinks"},
]
BUDGET_CHIPS = [
    {"label": "₹ under 500", "value": "under 500"},
    {"label": "₹₹ 500–1500", "value": "around 1000"},
    {"label": "fine dining", "value": "fine dining"},
]
STARTER_CHIPS = [
    {"label": "what's good near me", "value": "good food near me"},
    {"label": "date night", "value": "date night"},
    {"label": "surprise me", "value": "surprise me"},
]


def is_smalltalk(message: str) -> bool:
    return bool(_SMALLTALK_RE.match(message or ""))


def is_more(message: str) -> bool:
    return bool(_MORE_RE.search(message or "")) and not is_different(message)


def is_different(message: str) -> bool:
    return bool(_DIFFERENT_RE.search(message or ""))


def _has_location(q: StructuredQuery, has_coords: bool) -> bool:
    return bool(getattr(q, "area", None)) or has_coords


def _has_food(q: StructuredQuery) -> bool:
    return bool(getattr(q, "signature_dish_tokens", None) or getattr(q, "cuisine_tokens", None)
                or getattr(q, "specialty_cuisine_token", None))


def _has_intent(q: StructuredQuery) -> bool:
    return _has_food(q) or is_experiential(q)


def decide_turn(intent: StructuredQuery, *, message: str, has_coords: bool,
                clarify_count: int, last_asked: str | None = None,
                is_refine: bool = False) -> dict:
    """Return the turn plan: {mode, ask?, question?, chips}. Pure.

    `last_asked` = the axis we asked on the PREVIOUS turn. We NEVER re-ask the
    same axis: if we already asked the vibe and the diner answered (even with
    something the parser doesn't recognise, like 'quick bite'), we ANSWER and
    let their words drive the search — never loop the same question."""
    loc = _has_location(intent, has_coords)
    intent_known = _has_intent(intent)

    if is_smalltalk(message) and not loc and not intent_known:
        return {"mode": "CHAT", "ask": None, "question": None, "chips": list(STARTER_CHIPS)}

    capped = clarify_count >= CLARIFY_CAP

    if not loc and not capped and last_asked != "area":
        return {"mode": "CLARIFY", "ask": "area",
                "question": "Sure — which part of town are you thinking?",
                "chips": list(AREA_CHIPS)}
    # A refinement of an existing search ("cheaper", "cozier", "more") always
    # has a prior result + a direction — never bounce the diner back to "what's
    # the vibe?". Only the AREA clarify (above) can still fire (we truly can't
    # search without a location).
    if loc and not intent_known and not capped and last_asked != "vibe" and not is_refine:
        return {"mode": "CLARIFY", "ask": "vibe",
                "question": "Nice. What's the vibe — or what are you craving?",
                "chips": list(VIBE_CHIPS)}

    return {"mode": "ANSWER", "ask": None, "question": None, "chips": []}
