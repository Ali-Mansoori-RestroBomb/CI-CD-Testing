# sling-agentic-module/src/routes/connect_ingest.py
from __future__ import annotations
import hmac
import os
import re

import structlog
from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel

from src.orchestrator.training_aggregator import aggregate_and_persist
from src.services.boundary import map_mongo_orders_to_canonical

router = APIRouter(prefix="/internal/connect", tags=["connect-internal"])
log = structlog.get_logger()

_PG_PLACEHOLDER = re.compile(r"\$\d+")


class AggregateRequest(BaseModel):
    importId: str


class _SupabaseExecAdapter:
    """Adapts src.services.supabase_client.get_connection() to the
    execute()/executemany() interface aggregate_and_persist expects.

    The aggregator emits asyncpg-style ``$1`` placeholders; psycopg uses ``%s``.
    We translate ``$N`` -> ``%s`` before executing.
    """

    def __init__(self, conn):
        self._conn = conn

    @staticmethod
    def _translate(query: str) -> str:
        return _PG_PLACEHOLDER.sub("%s", query)

    async def execute(self, query: str, *params) -> None:
        async with self._conn.cursor() as cur:
            await cur.execute(self._translate(query), list(params))

    async def executemany(self, query: str, rows) -> None:
        async with self._conn.cursor() as cur:
            await cur.executemany(self._translate(query), [tuple(r) for r in rows])


def _check_auth(request: Request, x_brain_internal_key: str | None) -> None:
    expected = os.getenv("BRAIN_INTERNAL_KEY")
    # Constant-time key comparison; reject when env unset or header missing.
    if not expected or not x_brain_internal_key or not hmac.compare_digest(x_brain_internal_key, expected):
        raise HTTPException(status_code=403, detail="internal_auth_failed")
    allowed_ips = set(filter(None, os.getenv("CONNECT_GATEWAY_ALLOWED_IPS", "127.0.0.1,::1").split(",")))
    # Fail-closed: reject when we cannot determine the client (request.client is None).
    if not request.client or request.client.host not in allowed_ips:
        raise HTTPException(status_code=403, detail="ip_not_allowed")


@router.post("/aggregate")
async def aggregate(req: AggregateRequest, request: Request, x_brain_internal_key: str | None = Header(default=None)):
    _check_auth(request, x_brain_internal_key)

    from src.config.database import get_mongo_client
    from src.services.supabase_client import get_connection

    mongo = get_mongo_client()
    if mongo is None:
        # Mongo handle not initialised (e.g. app started without MONGODB_URI).
        # Do not fake a run: report clearly that the pipeline could not execute.
        log.warning("connect.aggregate_mongo_unavailable", importId=req.importId)
        return {
            "wired": False,
            "reason": "mongo_client_unavailable",
            "importId": req.importId,
            "writtenAggregates": 0,
            "droppedBySuppression": 0,
            "inputOrderCount": 0,
        }

    db = mongo.get_default_database()
    cursor = db["orders"].find(
        {"dataOrigin.importId": req.importId, "internal.isInternal": {"$ne": True}},
        # Project only the fields the safe mapper reads. Belt-and-braces: even if
        # we projected everything, the mapper copies only safe fields and the
        # CanonicalOrder model would reject extras.
        {
            "restaurantId": 1,
            "placedAt": 1,
            "createdAt": 1,
            "orderType": 1,
            "source": 1,
            "dataOrigin": 1,
            "items.menuItemId": 1,
            "items.price": 1,
            "items.quantity": 1,
            "items.category": 1,
        },
    )
    docs = await cursor.to_list(length=None)
    orders = map_mongo_orders_to_canonical(docs)

    async with get_connection() as conn:
        if conn is None:
            log.warning("connect.aggregate_supabase_unavailable", importId=req.importId)
            return {
                "wired": False,
                "reason": "supabase_unavailable",
                "importId": req.importId,
                "writtenAggregates": 0,
                "droppedBySuppression": 0,
                "inputOrderCount": len(orders),
            }
        summary = await aggregate_and_persist(
            orders, _SupabaseExecAdapter(conn), import_id=req.importId
        )

    summary["wired"] = True
    return summary
