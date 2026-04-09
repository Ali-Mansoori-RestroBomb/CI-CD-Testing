"""AI review response generator — draft professional responses to customer reviews."""

from __future__ import annotations

import structlog
from anthropic import AsyncAnthropic

from src.config.settings import settings

log = structlog.get_logger()


async def generate_review_response(
    restaurant_id: str,
    review_text: str,
    rating: int = 3,
    customer_name: str | None = None,
) -> dict:
    """Generate a professional response to a customer review."""
    if not settings.anthropic_api_key:
        return _fallback_response(rating, customer_name)

    tone = "grateful and warm" if rating >= 4 else "empathetic and solution-oriented" if rating <= 2 else "professional and appreciative"
    name_part = f" (customer name: {customer_name})" if customer_name else ""

    prompt = (
        f"Write a professional restaurant owner response to this {rating}-star review{name_part}.\n"
        f'Review: "{review_text}"\n\n'
        f"Tone: {tone}. Keep it under 60 words. Be genuine, not generic. "
        f"If negative, acknowledge the issue and mention you'll improve. "
        f"Do NOT start with 'Dear' or 'Thank you for your review'."
    )

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client.messages.create(
            model=settings.primary_model,
            max_tokens=200,
            messages=[{"role": "user", "content": prompt}],
        )
        text = resp.content[0].text.strip()

        # Strip surrounding quotes if LLM wraps the response
        if text.startswith('"') and text.endswith('"'):
            text = text[1:-1]

        return {
            "response": text,
            "tone": tone,
            "model": settings.primary_model,
            "editable": True,
        }
    except Exception as e:
        log.warning("review_response_llm_failed", error=str(e)[:80])
        return _fallback_response(rating, customer_name)


def _fallback_response(rating: int, customer_name: str | None) -> dict:
    name = customer_name or "there"
    if rating >= 4:
        text = f"Hi {name}! So glad you enjoyed your visit. We look forward to serving you again soon."
    elif rating <= 2:
        text = f"Hi {name}, we're sorry your experience didn't meet expectations. We're taking steps to improve and hope to make it right next time."
    else:
        text = f"Hi {name}, thanks for your feedback. We're always working to get better and appreciate you letting us know."
    return {"response": text, "tone": "fallback", "model": None, "editable": True}
