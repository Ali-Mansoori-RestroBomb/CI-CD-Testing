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


def _grounding_addendum(grounding: list[str]) -> str:
    if not grounding:
        return ""
    cats = ", ".join(grounding)
    return (
        "\n\nWhen the diner implies a kind of food (e.g. 'salads and bowls', "
        "'something light', 'post-gym food'), set `cuisine` to the matching "
        "category names. Prefer these real catalog categories when they fit "
        f"(you MAY also use standard cuisine names not listed): {cats}."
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
    llm = ChatOpenAI(model=_MODEL, api_key=key, max_tokens=600, timeout=20, max_retries=1)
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
        text = _llm_json(_SYS + _grounding_addendum(grounding), raw)
        data = _extract_json(text)
        return _coerce_shape(data) if data is not None else None
    except Exception as e:  # noqa: BLE001 — fall back to rules
        log.warning("resolve_intent failed (falling back to rules): %s", e)
        return None
