"""Session management — list, resume, delete brain ask sessions.

GET  /brain/sessions/{restaurant_id}  — list recent sessions
DELETE /brain/sessions/{session_id}   — delete a session checkpoint
"""

from __future__ import annotations

from typing import Any

import structlog
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

router = APIRouter()
log = structlog.get_logger()


class SessionListResponse(BaseModel):
    sessions: list[dict[str, Any]]


@router.get("/brain/sessions/{restaurant_id}")
async def list_sessions(restaurant_id: str, limit: int = 20) -> SessionListResponse:
    """List recent brain sessions for a restaurant."""
    try:
        from src.config.database import get_db

        db = get_db()
        if db is None:
            return SessionListResponse(sessions=[])

        cursor = db.brain_sessions.find(
            {"restaurant_id": restaurant_id},
            {"_id": 0, "session_id": 1, "cost_usd": 1, "model_calls": 1,
             "input_tokens": 1, "output_tokens": 1, "created_at": 1, "updated_at": 1},
        ).sort("updated_at", -1).limit(min(limit, 50))

        sessions = await cursor.to_list(length=min(limit, 50))
        return SessionListResponse(sessions=sessions)
    except Exception as e:
        log.error("list_sessions_error", error=str(e), restaurant_id=restaurant_id)
        raise HTTPException(status_code=500, detail="Failed to list sessions") from e


@router.delete("/brain/sessions/{session_id}")
async def delete_session(session_id: str, restaurant_id: str) -> dict[str, Any]:
    """Delete a session and its checkpoint.

    Requires restaurant_id as query param for cross-tenant validation.
    """
    try:
        from src.config.database import get_db

        db = get_db()
        if db is None:
            raise HTTPException(status_code=503, detail="Database unavailable")

        # Cross-tenant guard
        session = await db.brain_sessions.find_one({"session_id": session_id})
        if session and session.get("restaurant_id") != restaurant_id:
            raise HTTPException(status_code=403, detail="Session belongs to another restaurant")

        # Delete from MongoDB
        result = await db.brain_sessions.delete_one({"session_id": session_id})

        # Delete LangGraph checkpoint if available
        try:
            from src.agent.setup import get_agent_graph

            graph = get_agent_graph()
            if graph and hasattr(graph, "checkpointer"):
                # LangGraph checkpoint deletion — thread_id is the session_id
                # Note: AsyncPostgresSaver doesn't expose delete directly,
                # so we remove via the pool
                pool = getattr(graph.checkpointer, "pool", None) or getattr(graph.checkpointer, "_pool", None)
                if pool:
                    async with pool.connection() as conn:
                        await conn.execute(
                            "DELETE FROM checkpoints WHERE thread_id = %s",
                            (session_id,),
                        )
                        await conn.execute(
                            "DELETE FROM checkpoint_writes WHERE thread_id = %s",
                            (session_id,),
                        )
        except Exception as e:
            log.warning("checkpoint_delete_failed", session_id=session_id, error=str(e))

        return {
            "deleted": result.deleted_count > 0,
            "session_id": session_id,
        }
    except HTTPException:
        raise
    except Exception as e:
        log.error("delete_session_error", error=str(e), session_id=session_id)
        raise HTTPException(status_code=500, detail="Failed to delete session") from e
