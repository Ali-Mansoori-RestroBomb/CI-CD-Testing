"""LLM intent resolver — understands ANY phrasing and maps it to the cuisine
category/intent it connects to, returning the SAME parse-JSON schema the rules
path merges. Replaces the rules term-parser as the LLM-parse path;
falls back to rules on any failure (returns None).
"""
import json
import logging
import re

from src.services.finder.query_understanding import _SYS  # reuse the existing schema spec

log = logging.getLogger(__name__)

_MODEL = "gpt-4o-mini"

# Dietary is a HARD filter (a veg diner must never be shown non-veg), so it must
# reflect ONLY an explicit ask — never an inference. gpt-4o-mini otherwise infers
# "veg" from "salad"/"healthy", which wrongly filters out real results.
_EXTRA_RULES = (
    "\n\nSet `dietary` ONLY when the diner EXPLICITLY names a diet (vegetarian, "
    "veg, pure veg, vegan, jain, non-veg, eggless, halal). NEVER infer a diet from "
    "'healthy', 'salad', 'bowl', 'light', or from any cuisine — if no diet is "
    "stated, `dietary` must be empty."
)


def _grounding_addendum(grounding: list[str]) -> str:
    if not grounding:
        return ""
    cats = ", ".join(grounding)
    return (
        "\n\nSet `cuisine` to the food category the diner's message maps to, chosen "
        "from this catalog list. Pick the MOST SPECIFIC matching category — do NOT "
        "default to generic 'restaurant' or 'cafe' when a specific food category "
        "fits. Reason about what the food IS: e.g. salads/bowls/poke/'healthy'/'diet'/"
        "'post-gym'/'something light' are health food; wings/ribs are bbq; you "
        "generalise the same way for any phrasing. You MAY also use a standard "
        f"cuisine name not in the list if nothing fits. Catalog categories: {cats}."
    )


def _llm_json(system: str, user: str) -> str:
    """One gpt-4o-mini call. Returns the model's text. Reads the key from settings
    (pydantic-settings, NOT os.environ) — same gotcha as concierge_llm.py."""
    import os
    from langchain_openai import ChatOpenAI
    from langchain_core.messages import SystemMessage, HumanMessage
    from src.config.settings import settings
    key = (getattr(settings, "openai_api_key", None)
           or getattr(settings, "openai_compat_api_key", None)
           or os.environ.get("OPENAI_API_KEY"))
    llm = ChatOpenAI(model=_MODEL, api_key=key, temperature=0,
                     max_tokens=600, timeout=20, max_retries=1)
    resp = llm.invoke([SystemMessage(content=system), HumanMessage(content=user)])
    return resp.content if isinstance(resp.content, str) else str(resp.content)


def _extract_json(text: str) -> dict | None:
    text = (text or "").strip()
    # strip an optional ```lang ... ``` fence, any language tag length
    text = re.sub(r"^```[a-zA-Z]*\n?", "", text)
    text = re.sub(r"\n?```$", "", text).strip()
    try:
        data = json.loads(text)
    except Exception:  # noqa: BLE001
        return None
    return data if isinstance(data, dict) else None


# Fields the parse schema treats as lists. gpt-4o-mini sometimes returns a bare
# scalar here (e.g. `"cuisine": "healthy food restaurant"`), which the downstream
# merge — written for the Haiku schema that always emits lists — chokes on. Coerce
# scalars to single-item lists so the resolver's output shape always matches.
_LIST_FIELDS = (
    "cuisine", "signature_dish_tokens", "activity_tokens",
    "audience_tokens", "mood", "dietary",
)


def _coerce_shape(data: dict) -> dict:
    for f in _LIST_FIELDS:
        v = data.get(f)
        if v is None or isinstance(v, list):
            continue
        if isinstance(v, str):
            data[f] = [v] if v.strip() else []
        else:
            data[f] = [v]
    return data


def resolve_intent(raw: str, grounding: list[str]) -> dict | None:
    """Return a parse-JSON dict (same keys as the rules LLM parse) or None on any
    failure. Never raises into the caller."""
    try:
        text = _llm_json(_SYS + _grounding_addendum(grounding) + _EXTRA_RULES, raw)
        data = _extract_json(text)
        return _coerce_shape(data) if data is not None else None
    except Exception as e:  # noqa: BLE001 — fall back to rules
        log.warning("resolve_intent failed (falling back to rules): %s", e)
        return None
