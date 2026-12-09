"""The judge's model call. One small completion via the shared llm_client
seam (sync -> asyncio.to_thread; judge_rerank applies the deadline on top).
Model from env JUDGE_MODEL (defaults to the finder's small default model)."""
from __future__ import annotations

import asyncio
import json
import os
import re

_SYSTEM = (
    "You are a re-ranking judge for a Mumbai restaurant finder. You receive a "
    "diner intent and N candidates (each with an integer id) with derived "
    "evidence (tags, score, distance km, rating, review count, price tier). "
    "Reorder them best-first for THIS intent. You MUST use every id exactly "
    "once and MUST NOT add any. Reply ONLY with JSON: "
    "{\"order\": [ids best-first], \"hero\": id, "
    "\"reasons\": {id: one-line reason}} with reasons for the top 3 only."
)

_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.MULTILINE)


def _parse_verdict(text: str) -> dict | None:
    """Strict-ish parse: strip code fences, then json.loads. Prose -> None."""
    if not text:
        return None
    cleaned = _FENCE_RE.sub("", text.strip()).strip()
    try:
        v = json.loads(cleaned)
    except (ValueError, TypeError):
        return None
    return v if isinstance(v, dict) else None


async def call_judge_llm(digest: dict) -> dict | None:
    """digest -> verdict dict | None. Blocking provider call off the loop;
    judge_rerank wraps this in the 600ms deadline."""
    from src.services.finder.llm_client import complete

    model = os.environ.get("JUDGE_MODEL") or None  # None -> llm_client default
    user = json.dumps(digest, default=str)

    def _call() -> str:
        return complete(_SYSTEM, user, max_tokens=400, model=model)

    text = await asyncio.to_thread(_call)
    return _parse_verdict(text)
