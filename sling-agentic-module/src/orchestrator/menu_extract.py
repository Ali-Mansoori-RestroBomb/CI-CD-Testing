"""Photo → menu extraction for ONE uploaded file (spec §6).

Calls LLMRouter with task "vision_extraction" (Gemini, no fallback), parses the
structured output, and hands it to the deterministic post-processor. Never
raises for an expected failure: every one becomes {"ok": False, "error_code"},
because Node's brainClient turns any non-2xx into null and would lose the code.
"""

from __future__ import annotations

import json

import structlog
from google.genai import errors as genai_errors

from src.agent.circuit_breaker import CircuitOpenError
from src.llm.base import Attachment, AttachmentTooLargeError, ResponseIncompleteError
from src.orchestrator.menu_extract_post import normalise_page

log = structlog.get_logger()

# ~100 items ≈ 8k output tokens (slice spec §4); headroom for dense pages.
MAX_OUTPUT_TOKENS = 16000

_BILLING_WORDS = ("credit", "prepay", "billing")

SYSTEM_PROMPT = """You transcribe restaurant menus from photos or PDFs into structured data.

Rules:
- Transcribe only what is printed. Never invent an item, a category or a price.
- If a price cannot be read, set "price" to null and copy whatever is printed into "price_text".
- Always copy the printed price text exactly into "price_text" (e.g. "280/-", "Rs.90").
- Read multi-column layouts column by column. A category header governs the items beneath it in its own column.
- Size or portion columns (Half/Full, S/M/L, Regular/Large) are "variants" of one item, not separate items.
- "is_veg": true for a green dot/square veg mark, false for a red/brown non-veg mark, null when there is no mark.
- "confidence": 0 to 1, how sure you are that the item's name and price are read correctly.
- Ignore taxes and service-charge notes, phone numbers, addresses, offers and decorative text.
- Fill "page_quality" first. Set "legible" to false when the menu text cannot be read reliably
  (blur, glare, cropped, too small, handwritten), and list the reasons in "issues".
- Every "ref" is a short unique id you choose. Items point to categories with "category_ref";
  variants point to items with "item_ref".
"""

MENU_SCHEMA: dict = {
    "type": "object",
    "properties": {
        "page_quality": {
            "type": "object",
            "properties": {
                "legible": {"type": "boolean"},
                "issues": {
                    "type": "array",
                    "items": {"type": "string", "enum": [
                        "low_resolution", "blur", "glare", "cropped", "multi_column",
                        "handwritten", "decorative_font", "non_latin_script", "not_a_menu",
                    ]},
                },
            },
            "required": ["legible", "issues"],
        },
        "categories": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "ref": {"type": "string"},
                    "name": {"type": "string"},
                    "source_page": {"type": "integer"},
                },
                "required": ["ref", "name"],
            },
        },
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "ref": {"type": "string"},
                    "category_ref": {"type": "string"},
                    "name": {"type": "string"},
                    "description": {"type": "string", "nullable": True},
                    "price": {"type": "number", "nullable": True},
                    "price_text": {"type": "string", "nullable": True},
                    "is_veg": {"type": "boolean", "nullable": True},
                    "confidence": {"type": "number"},
                    "source_page": {"type": "integer"},
                },
                "required": ["ref", "category_ref", "name", "price", "confidence"],
            },
        },
        "variants": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "item_ref": {"type": "string"},
                    "label": {"type": "string"},
                    "price": {"type": "number", "nullable": True},
                },
                "required": ["item_ref", "label", "price"],
            },
        },
    },
    "required": ["page_quality", "categories", "items", "variants"],
}


def classify_error(exc: BaseException) -> str:
    if isinstance(exc, AttachmentTooLargeError):
        return "too_large"
    if isinstance(exc, ResponseIncompleteError):
        return "incomplete"
    if isinstance(exc, CircuitOpenError):
        return "provider_unavailable"
    if isinstance(exc, genai_errors.APIError):
        code = getattr(exc, "code", None)
        if code == 429:
            text = str(exc).lower()
            return "provider_unavailable" if any(w in text for w in _BILLING_WORDS) else "rate_limited"
        if code in (401, 402, 403):
            return "provider_unavailable"
        return "provider_error"
    message = str(exc)
    if message.startswith("Session cost budget exceeded"):
        return "budget"
    if message.startswith("No LLM provider available") or "cannot accept attachments" in message:
        return "provider_unavailable"
    return "provider_error"


def build_user_msg(hints: dict | None) -> str:
    hints = hints or {}
    currency = str(hints.get("currency") or "INR")[:8]
    return f"Extract every menu item from the attached file. Prices are in {currency}."


async def extract_menu_file(*, data: bytes, mime_type: str, filename: str | None,
                            hints: dict | None, router) -> dict:
    try:
        resp = await router.generate(
            "vision_extraction",
            SYSTEM_PROMPT,
            build_user_msg(hints),
            max_tokens=MAX_OUTPUT_TOKENS,
            temperature=0.0,
            attachments=[Attachment(data=data, mime_type=mime_type, filename=filename)],
            response_schema=MENU_SCHEMA,
        )
    except Exception as exc:  # noqa: BLE001 — every failure becomes a code
        code = classify_error(exc)
        log.warning("menu_extract_failed", error_code=code, error=str(exc)[:300], filename=filename)
        return {"ok": False, "error_code": code, "message": str(exc)[:300]}

    usage = {
        "model": resp.model, "provider": resp.provider,
        "tokens_in": resp.tokens_in, "tokens_out": resp.tokens_out, "cost_usd": resp.cost_usd,
    }
    try:
        raw = json.loads(resp.text)
    except ValueError:
        raw = None
    if not isinstance(raw, dict):
        return {"ok": False, "error_code": "bad_output",
                "message": "Model output was not a JSON object", "usage": usage}

    # A malformed entry (e.g. an item that is not an object) must not escape as a 500:
    # Node would record brain_unreachable and the spend already made would go uncounted.
    try:
        page = normalise_page(raw)
    except Exception as exc:  # noqa: BLE001 — any shape error is bad_output
        log.warning("menu_extract_bad_shape", error=str(exc)[:300], filename=filename)
        return {"ok": False, "error_code": "bad_output",
                "message": "Model output did not match the menu schema", "usage": usage}
    if not page["page_quality"]["legible"]:
        return {"ok": False, "error_code": "unreadable", "message": "Page could not be read",
                "issues": page["page_quality"]["issues"], "usage": usage}
    return {"ok": True, **page, "usage": usage}
