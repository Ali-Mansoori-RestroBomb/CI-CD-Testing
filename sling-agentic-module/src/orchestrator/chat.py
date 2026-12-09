"""Menu Chat — restaurant-aware conversational AI for menu recommendations."""

from __future__ import annotations

import re
import structlog
from anthropic import AsyncAnthropic

from src.config.settings import settings
from src.prompts.chat_persona import build_persona_prefix
from src.tools.menu_tools import query_menu_items

log = structlog.get_logger()


def _build_menu_lines(items: list[dict], dietary: list[str] | None = None) -> str:
    """Compact menu format: id|name|category|diet|spice|description."""
    pool = items
    if dietary:
        if "jain" in [d.lower() for d in dietary]:
            pool = [i for i in pool if i.get("isJain")]
        elif "vegan" in [d.lower() for d in dietary]:
            pool = [i for i in pool if i.get("isVegan")]
        elif "veg" in [d.lower() for d in dietary]:
            pool = [i for i in pool if i.get("isVeg")]
    lines = []
    for i in pool:
        diet = "J" if i.get("isJain") else "Vn" if i.get("isVegan") else "V" if i.get("isVeg") else "N"
        spice = f"|{i.get('spiceLevel', 'none')}" if i.get("spiceLevel") and i.get("spiceLevel") != "none" else ""
        desc = f"|{(i.get('description') or '')[:60]}" if i.get("description") else ""
        item_id = i.get("_id") or i.get("id", "")
        if isinstance(item_id, dict) and "$oid" in item_id:
            item_id = item_id["$oid"]
        lines.append(f"{item_id}|{i.get('name', '')}|{i.get('category', '')}|{diet}{spice}{desc}")
    return "\n".join(lines)


def _parse_suggested_ids(text: str, valid_ids: set[str]) -> list[str]:
    """Extract SUGGESTED_IDS: id1,id2,id3 from reply."""
    match = re.search(r"SUGGESTED_IDS:\s*([^\n]+)", text, re.IGNORECASE)
    if not match:
        return []
    ids_str = match.group(1).strip()
    result = []
    for sid in ids_str.split(","):
        cleaned = sid.strip()
        if cleaned in valid_ids:
            result.append(cleaned)
    return result


def _parse_intent_place_order(text: str) -> tuple[str, bool]:
    """Remove INTENT: place_order from reply and return (cleaned_text, had_intent)."""
    match = re.search(r"\n?INTENT:\s*place_order\s*$", text, re.IGNORECASE | re.MULTILINE)
    if match:
        return re.sub(r"\n?INTENT:\s*place_order\s*$", "", text, flags=re.IGNORECASE | re.MULTILINE).strip(), True
    return text.strip(), False


async def menu_chat(
    restaurant_id: str,
    message: str,
    *,
    restaurant_name: str = "",
    cuisine: str | None = None,
    style: str | None = None,
    cart: list[dict] | None = None,
    dietary: list[str] | None = None,
    mood: str | None = None,
    language: str | None = None,
) -> dict:
    """
    Single-turn menu chat. Returns { reply, suggestedItemIds, intent? }.
    Uses Anthropic Haiku for interactive, low-latency responses.
    """
    items = await query_menu_items(
        restaurant_id,
        dietary=dietary,
        available_only=True,
        limit=80,
        sort_by_rating=True,
    )
    if not items:
        return {"reply": "This menu has no items right now.", "suggestedItemIds": []}

    menu_lines = _build_menu_lines(items, dietary)
    valid_ids = {str(i.get("_id") or i.get("id", "")) for i in items}

    cart_ctx = ""
    if cart and len(cart) > 0:
        names = [c.get("name", c.get("itemName", "")) for c in cart if c]
        cart_ctx = f" The customer currently has in cart: {', '.join(names)}. Suggest complementary items (e.g. beverages, sides, desserts)."
    mood_ctx = ""
    if mood and mood.strip():
        mood_ctx = f" The customer's mood: {mood}. Suggest dishes that fit."
    dietary_ctx = ""
    if dietary:
        if "jain" in [d.lower() for d in dietary]:
            dietary_ctx = " JAIN only (no onion, garlic, root vegetables)."
        elif "vegan" in [d.lower() for d in dietary]:
            dietary_ctx = " VEGAN only (no dairy, eggs, honey)."
        elif "veg" in [d.lower() for d in dietary]:
            dietary_ctx = " VEGETARIAN only."

    lang_rule = "Reply in the EXACT same language as the customer. If Hindi/Hinglish, reply in Hindi/Hinglish. If English, reply in English."
    place_order_rule = ' If the customer wants to place order (e.g. "place order", "send the order"), confirm and add one line: INTENT: place_order at the end.'
    suggest_rule = " If recommending dishes, end with: SUGGESTED_IDS: id1,id2,id3 (exact _id values from menu)."
    persona = build_persona_prefix(restaurant_name=restaurant_name, cuisine=cuisine, style=style)

    system = f"""{persona} You can ONLY suggest dishes from the menu below. Be brief and friendly. {lang_rule}{dietary_ctx}{cart_ctx}{mood_ctx}
{suggest_rule}{place_order_rule}

Menu format: id|name|category|diet(V=veg,N=non-veg,J=jain,Vn=vegan)|spice|description
{menu_lines}"""

    if not settings.anthropic_api_key:
        return {"reply": "Here are some popular items.", "suggestedItemIds": [str(items[i].get("_id") or items[i].get("id")) for i in range(min(3, len(items)))]}

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        response = await client.messages.create(
            model=settings.primary_model,
            max_tokens=512,
            system=system,
            messages=[{"role": "user", "content": message}],
        )
        text = ""
        for block in response.content:
            if hasattr(block, "text"):
                text += block.text

        reply, has_place_order = _parse_intent_place_order(text)
        suggested_ids = _parse_suggested_ids(reply, valid_ids)
        reply = re.sub(r"\n?SUGGESTED_IDS:[^\n]+", "", reply, flags=re.IGNORECASE).strip()

        result = {"reply": reply, "suggestedItemIds": suggested_ids}
        if has_place_order:
            result["intent"] = "place_order"
        return result
    except Exception as e:
        log.warning("menu_chat_anthropic_error", error=str(e))
        return {
            "reply": "Here are some popular items.",
            "suggestedItemIds": [str(items[i].get("_id") or items[i].get("id")) for i in range(min(3, len(items)))],
        }
