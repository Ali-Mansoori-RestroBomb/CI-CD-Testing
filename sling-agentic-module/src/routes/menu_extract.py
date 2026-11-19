"""POST /brain/menu/extract — photo → menu extraction for one file (spec #56 §6).

Internal: Node's brainClient calls it over loopback like every /brain route.
Builds a FRESH LLMRouter per request. The lazy singleton in routes/marketing.py
has a per-instance budget that is effectively per-process; reusing it would
make extraction stop working after a few hundred stores until a restart.
"""

from __future__ import annotations

import base64
import binascii
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from src.llm import LLMRouter
from src.orchestrator.menu_extract import extract_menu_file

router = APIRouter()

# 12 MB raw (GeminiProvider._MAX_INLINE_BYTES) is ~16 MB base64; small slack.
MAX_B64_CHARS = 17 * 1024 * 1024


class MenuExtractRequest(BaseModel):
    restaurant_id: str = Field(..., min_length=1, max_length=64)
    file_index: int = Field(..., ge=0, le=9)
    mime_type: Literal["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"]
    filename: str | None = Field(None, max_length=255)
    data_b64: str = Field(..., min_length=1, max_length=MAX_B64_CHARS)
    hints: dict | None = None


@router.post("/brain/menu/extract")
async def menu_extract(req: MenuExtractRequest) -> dict:
    try:
        data = base64.b64decode(req.data_b64, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(status_code=400, detail="data_b64 is not valid base64")

    llm = LLMRouter()
    try:
        return await extract_menu_file(
            data=data, mime_type=req.mime_type, filename=req.filename,
            hints=req.hints, router=llm,
        )
    finally:
        await llm.close()
