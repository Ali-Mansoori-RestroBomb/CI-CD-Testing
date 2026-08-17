"""Marketing Kit LLM completions — POST /brain/marketing/complete.

The Node Marketing Kit routes ALL its copywriting (review variants, shayari,
reply drafts, broadcast/invite text, content calendars) through this endpoint
so generation runs on the brain's provider chain (OpenAI-compatible primary
per env config) with the router's cost tracking, rate limiting and circuit
breakers — instead of a direct Anthropic call from Node.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from src.llm import LLMRouter

router = APIRouter()

_llm_router: LLMRouter | None = None


def _get_router() -> LLMRouter:
    global _llm_router
    if _llm_router is None:
        _llm_router = LLMRouter()
    return _llm_router


class MarketingCompleteRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=8000)
    max_tokens: int = Field(300, ge=16, le=4000)
    task_type: str = Field("marketing_copy", max_length=60)


class MarketingCompleteResponse(BaseModel):
    text: str
    provider: str | None = None
    model: str | None = None


@router.post("/brain/marketing/complete", response_model=MarketingCompleteResponse)
async def marketing_complete(req: MarketingCompleteRequest) -> MarketingCompleteResponse:
    try:
        response = await _get_router().generate(
            req.task_type,
            "You write short marketing copy for Indian restaurants. Follow the user's instructions exactly.",
            req.prompt,
            max_tokens=req.max_tokens,
            temperature=0.8,
        )
        return MarketingCompleteResponse(
            text=(response.text or "").strip(),
            provider=getattr(response, "provider", None),
            model=getattr(response, "model", None),
        )
    except Exception as exc:  # noqa: BLE001 — surface as 503 so Node can fall back
        raise HTTPException(status_code=503, detail=f"llm_unavailable: {str(exc)[:120]}") from exc
