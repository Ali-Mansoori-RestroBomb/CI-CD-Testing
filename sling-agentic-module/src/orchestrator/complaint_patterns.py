"""Complaint pattern analysis — recurring themes and AI recommendations."""

from __future__ import annotations

import json
import re
from collections import Counter
from datetime import datetime, timedelta, timezone

import structlog
from anthropic import AsyncAnthropic
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings

log = structlog.get_logger()


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(rid: str):
    try:
        return ObjectId(rid) if len(rid) == 24 else rid
    except Exception:
        return rid


async def get_complaint_patterns(restaurant_id: str) -> dict:
    """Analyze complaint patterns and generate actionable recommendations."""
    db = _get_db()
    if db is None:
        return {
            "patterns": [],
            "recommendations": [],
            "total_complaints": 0,
            "summary": "Database unavailable",
        }

    rid = _parse_rid(restaurant_id)
    complaints_col = db["complaints"]
    since = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=30)

    complaints = await complaints_col.find(
        {"restaurantId": rid, "createdAt": {"$gte": since}},
        {"category": 1, "message": 1, "status": 1, "createdAt": 1, "severity": 1},
    ).sort("createdAt", -1).to_list(length=200)

    if not complaints:
        return {
            "patterns": [],
            "recommendations": [],
            "total_complaints": 0,
            "summary": "No complaints in the last 30 days",
        }

    # Category breakdown
    categories = Counter(c.get("category", "other") for c in complaints)
    severity_counts = Counter(c.get("severity", "medium") for c in complaints)
    status_counts = Counter(c.get("status", "open") for c in complaints)

    patterns = [
        {"category": cat, "count": count, "percentage": round(count / len(complaints) * 100, 1)}
        for cat, count in categories.most_common(10)
    ]

    # LLM analysis for recommendations
    recommendations = []
    if settings.anthropic_api_key:
        try:
            client = AsyncAnthropic(api_key=settings.anthropic_api_key)
            sample_msgs = [c.get("message", "")[:100] for c in complaints[:15] if c.get("message")]
            prompt = (
                f"Restaurant complaint analysis (last 30 days):\n"
                f"Total: {len(complaints)}\n"
                f"Categories: {dict(categories.most_common(5))}\n"
                f"Severity: {dict(severity_counts)}\n"
                f"Sample complaints: {sample_msgs[:8]}\n\n"
                f"Identify 2-4 recurring themes and actionable fixes. Return JSON: "
                f'[{{"theme": "...", "frequency": "high|medium|low", '
                f'"root_cause": "...", "action": "..."}}]'
            )
            resp = await client.messages.create(
                model=settings.primary_model,
                max_tokens=400,
                messages=[{"role": "user", "content": prompt}],
            )
            text = resp.content[0].text
            match = re.search(r"\[.*\]", text, re.DOTALL)
            if match:
                recommendations = json.loads(match.group(0))
        except Exception as e:
            log.warning("complaint_patterns_llm_failed", error=str(e)[:80])

    return {
        "patterns": patterns,
        "recommendations": recommendations,
        "total_complaints": len(complaints),
        "severity_breakdown": dict(severity_counts),
        "status_breakdown": dict(status_counts),
        "period_days": 30,
        "summary": f"{len(complaints)} complaints analyzed, {len(patterns)} categories found",
    }
