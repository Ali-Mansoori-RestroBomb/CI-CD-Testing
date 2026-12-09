"""Per-session cost tracking — accumulates LLM costs via the hook system.

Each ask session gets a ``SessionCost`` instance that records every LLM call
(via the ``_cost_handler`` in hooks.py).  At session end, the accumulated cost
is persisted to MongoDB ``brain_sessions`` and surfaced as an SSE "cost" event.

Usage::

    from src.services.cost_tracker import get_or_create_session, close_session

    session = get_or_create_session(session_id, restaurant_id)
    session.record_call(provider="anthropic", model="claude-haiku-4-5-20251001",
                        tokens_in=500, tokens_out=200)
    payload = session.to_sse_payload()
    close_session(session_id)
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field

import structlog

from src.llm.base import compute_cost

log = structlog.get_logger()

# In-memory registry of active sessions — bounded by TTL cleanup
_sessions: dict[str, "SessionCost"] = {}

# Max sessions held in memory before oldest are evicted
_MAX_SESSIONS = 500


@dataclass
class SessionCost:
    """Accumulates cost for a single ask session."""

    session_id: str
    restaurant_id: str
    cost_usd: float = 0.0
    input_tokens: int = 0
    output_tokens: int = 0
    model_calls: int = 0
    models_used: dict[str, int] = field(default_factory=dict)
    created_at: float = field(default_factory=time.time)

    def record_call(
        self,
        provider: str = "anthropic",
        model: str = "",
        tokens_in: int = 0,
        tokens_out: int = 0,
    ) -> None:
        """Record a single LLM call's token usage and cost."""
        self.input_tokens += tokens_in
        self.output_tokens += tokens_out
        self.model_calls += 1
        self.cost_usd += compute_cost(provider, model, tokens_in, tokens_out)
        self.models_used[model] = self.models_used.get(model, 0) + 1

    def to_sse_payload(self) -> dict:
        """Format for the SSE "cost" event sent to the client."""
        return {
            "session_id": self.session_id,
            "cost_usd": round(self.cost_usd, 6),
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "total_tokens": self.input_tokens + self.output_tokens,
            "model_calls": self.model_calls,
            "models_used": self.models_used,
        }

    async def persist(self) -> None:
        """Write session cost to MongoDB brain_sessions collection."""
        try:
            from src.config.database import get_db

            db = get_db()
            if db is None:
                return
            await db.brain_sessions.update_one(
                {"session_id": self.session_id},
                {
                    "$set": {
                        "restaurant_id": self.restaurant_id,
                        "cost_usd": round(self.cost_usd, 6),
                        "input_tokens": self.input_tokens,
                        "output_tokens": self.output_tokens,
                        "model_calls": self.model_calls,
                        "models_used": self.models_used,
                        "updated_at": time.time(),
                    },
                    "$setOnInsert": {"created_at": self.created_at},
                },
                upsert=True,
            )
        except Exception as e:
            log.warning("session_cost_persist_failed", session_id=self.session_id, error=str(e))


def get_or_create_session(session_id: str, restaurant_id: str) -> SessionCost:
    """Get existing session or create a new one."""
    if session_id in _sessions:
        return _sessions[session_id]

    # Evict oldest sessions if at capacity
    if len(_sessions) >= _MAX_SESSIONS:
        oldest_key = min(_sessions, key=lambda k: _sessions[k].created_at)
        del _sessions[oldest_key]

    session = SessionCost(session_id=session_id, restaurant_id=restaurant_id)
    _sessions[session_id] = session
    return session


async def close_session(session_id: str) -> SessionCost | None:
    """Persist and remove a session from the in-memory registry."""
    session = _sessions.pop(session_id, None)
    if session:
        await session.persist()
    return session
