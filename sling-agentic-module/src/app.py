"""RestroBomb Brain — FastAPI application entry point.

Runs at 127.0.0.1:8080 (internal only). Node.js proxies all brain requests.
"""

from __future__ import annotations

import structlog
from contextlib import asynccontextmanager
from fastapi import FastAPI

log = structlog.get_logger()

_agent_state = None
_mongo_client = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup: init LangGraph + MongoDB. Shutdown: cleanup."""
    global _agent_state, _mongo_client

    from src.config.settings import settings

    if settings.database_url:
        try:
            from src.agent.setup import init_agent, shutdown_agent

            _agent_state = await init_agent()
            log.info("brain_agent_ready")
        except Exception as e:
            log.error("brain_agent_init_failed", error=str(e))
            raise
    else:
        log.warning("brain_agent_skipped", reason="DATABASE_URL not set")

    try:
        from src.config.database import init_mongodb

        _mongo_client = await init_mongodb()
        log.info("brain_mongodb_ready")
    except Exception as e:
        log.warning("brain_mongodb_init_failed", error=str(e), note="MongoDB optional for health")

    yield

    if _agent_state:
        try:
            from src.agent.setup import shutdown_agent

            await shutdown_agent(_agent_state)
            log.info("brain_agent_shutdown")
        except Exception as e:
            log.warning("brain_agent_shutdown_error", error=str(e))

    if _mongo_client:
        try:
            _mongo_client.close()
            log.info("brain_mongodb_closed")
        except Exception as e:
            log.warning("brain_mongodb_close_error", error=str(e))


app = FastAPI(
    title="RestroBomb Brain",
    description="Sling AI brain service — chat, mood, pulse, restaurant intelligence",
    version="0.1.0",
    lifespan=lifespan,
)

from src.routes.mood import router as mood_router
from src.routes.chat import router as chat_router
from src.routes.customer import router as customer_router
from src.routes.pulse import router as pulse_router
from src.routes.search import router as search_router

app.include_router(mood_router, tags=["brain"])
app.include_router(chat_router, tags=["brain"])
app.include_router(customer_router, tags=["brain"])
app.include_router(pulse_router, tags=["brain"])
app.include_router(search_router, tags=["brain"])


@app.get("/brain/health")
async def health():
    """Health check for Node.js and load balancers."""
    return {"status": "ok", "service": "sling-brain"}
