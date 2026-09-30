"""Live go/no-go for photo → menu extraction (spec #56 §11). Spends money.

Skipped unless RUN_GEMINI_LIVE=1. Fixtures + hand counts live in
tests/fixtures/menus/ (see README there); each entry is (file, mime, expected_items).
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from src.llm import LLMRouter
from src.orchestrator.menu_extract import extract_menu_file

pytestmark = pytest.mark.skipif(os.getenv("RUN_GEMINI_LIVE") != "1", reason="live Gemini call; set RUN_GEMINI_LIVE=1")

FIXTURES = Path(__file__).parent / "fixtures" / "menus"
CASES = json.loads((FIXTURES / "cases.json").read_text()) if (FIXTURES / "cases.json").exists() else []


@pytest.mark.parametrize("case", CASES, ids=[c["file"] for c in CASES])
async def test_live_extraction_within_tolerance(case):
    router = LLMRouter()
    try:
        out = await extract_menu_file(
            data=(FIXTURES / case["file"]).read_bytes(), mime_type=case["mime"],
            filename=case["file"], hints={"currency": "INR"}, router=router,
        )
    finally:
        await router.close()
    assert out["ok"], out
    got = len(out["items"])
    assert abs(got - case["expected_items"]) <= max(1, round(case["expected_items"] * 0.10)), got
    assert out["usage"]["cost_usd"] < 0.01
