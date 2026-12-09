"""Menu Chat route — POST /brain/chat (JSON response for Node.js/PWA compatibility)."""

from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, model_validator

from src.orchestrator.chat import menu_chat
from src.services.audit_log import log_brain_action
from src.tools.restaurant_tools import get_restaurant_info

router = APIRouter()


class ChatRequest(BaseModel):
    restaurant_id: str = Field(..., description="Restaurant ID (MongoDB ObjectId string)")
    message: str = Field(..., description="Customer message")
    customer_phone_hash: str | None = Field(None, description="Optional for memory (Growth+)")
    cart: list[dict] = Field(default_factory=list, description="Cart items [{ name or itemName }]")
    dietary: list[str] = Field(default_factory=list, description="Dietary: veg, jain, vegan")
    mood: str | None = Field(None, description="Mood context (e.g. from mood selector)")
    session_id: str | None = Field(None, description="Session ID for memory/conversation")
    language: str | None = Field(None, description="Preferred language hint")

    @model_validator(mode="before")
    @classmethod
    def coerce_cart_and_dietary(cls, data: Any):
        if isinstance(data, dict):
            cart = data.get("cart")
            if cart is None:
                names = data.get("cartItemNames") or data.get("cartItemIds") or []
                if isinstance(names, list):
                    cart = [{"name": n} if isinstance(n, str) else {"itemName": str(n)} for n in names]
                else:
                    cart = []
            data = {**data, "cart": cart or []}
            dietary = data.get("dietary")
            pref = data.get("dietaryPreference") or data.get("dietary_preference")
            if not dietary and pref:
                data = {**data, "dietary": [pref] if isinstance(pref, str) else [pref] if isinstance(pref, list) else []}
            mood = data.get("mood") or data.get("moodContext") or data.get("mood_context")
            if mood and "mood" not in data:
                data = {**data, "mood": mood}
        return data


class ChatResponse(BaseModel):
    reply: str
    suggestedItemIds: list[str] = Field(default_factory=list)
    intent: str | None = None


@router.post("/brain/chat", response_model=ChatResponse)
async def chat(req: ChatRequest) -> ChatResponse:
    """Menu chat — single-turn, returns reply + suggested item IDs. Plan-gating in Node."""
    start = time.perf_counter()
    restaurant_name = ""
    cuisine = None
    style = None
    try:
        info = await get_restaurant_info(req.restaurant_id)
        if info:
            restaurant_name = info.get("name", "")
            style = info.get("style")

        result = await menu_chat(
            restaurant_id=req.restaurant_id,
            message=req.message[:500].strip(),
            restaurant_name=restaurant_name,
            cuisine=cuisine,
            style=style,
            cart=req.cart or None,
            dietary=req.dietary or None,
            mood=req.mood,
            language=req.language,
        )
        latency_ms = int((time.perf_counter() - start) * 1000)

        await log_brain_action(
            req.restaurant_id,
            "chat",
            pipeline="orchestrator",
            latency_ms=latency_ms,
            deterministic=False,
            metadata={"message_len": len(req.message), "suggestions": len(result.get("suggestedItemIds", []))},
        )

        return ChatResponse(
            reply=result["reply"],
            suggestedItemIds=result.get("suggestedItemIds", []),
            intent=result.get("intent"),
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
