"""RestroBomb Brain — FastAPI application entry point.

Runs at 127.0.0.1:8080 (internal only). Node.js proxies all brain requests.
"""

from __future__ import annotations

import os
import sys
# Clean this comment
import structlog
from contextlib import asynccontextmanager
from fastapi import FastAPI

# Load this module's .env INTO os.environ. The brain reads several values via
# os.environ at request time (FINDER_ADMIN_TOKEN, SUPABASE_*, VAPID_*); without
# this, those only existed if the launcher happened to export them, so editing
# .env + restart silently did nothing. override=False → a real/systemd env var
# still wins (rollback-safe). Skipped under pytest so the suite's env stays
# controlled. pydantic-settings still reads .env independently for `settings`.
if "pytest" not in sys.modules:
    from pathlib import Path
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parents[1] / ".env", override=False)
    # Finder v2 launch — default ranking-v2 + conversational-concierge ON (no
    # users yet, ship everything live). setdefault means a real env var
    # (FINDER_RANKING_V2=0) can still turn either back OFF for rollback.
    os.environ.setdefault("FINDER_RANKING_V2", "1")
    os.environ.setdefault("FINDER_CONCIERGE_V2", "1")

log = structlog.get_logger()

_agent_state = None
_mongo_client = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup: init LangGraph + MongoDB. Shutdown: cleanup."""
    global _agent_state, _mongo_client

    from src.config.settings import settings

    from src.observability import init_sentry
    init_sentry()

    if settings.database_url:
        try:
            from src.agent.setup import init_agent, shutdown_agent

            _agent_state = await init_agent()
            log.info("brain_agent_ready")

            from src.services.hooks import init_hooks
            init_hooks()
        except Exception as e:
            log.error("brain_agent_init_failed", error=str(e))
            raise
    else:
        log.warning("brain_agent_skipped", reason="DATABASE_URL not set")

    try:
        from src.config.database import init_mongodb

        _mongo_client = await init_mongodb()
        log.info("brain_mongodb_ready")

        # Finder analytics collections (events/reclog/feedback/users) live in
        # Mongo — ensure their indexes (TTL, deviceId, time) at startup.
        try:
            from src.services.finder import analytics_store

            await analytics_store.ensure_indexes()
            log.info("finder_analytics_indexes_ready")
        except Exception as e:
            log.warning("finder_analytics_indexes_failed", error=str(e))
    except Exception as e:
        log.warning("brain_mongodb_init_failed", error=str(e), note="MongoDB optional for health")

    # When running multiple uvicorn workers (horizontal scale for launch), each
    # worker runs this lifespan — so gate the nightly cron to ONE process via
    # ENABLE_CRON to avoid N× duplicate scheduled jobs. Set ENABLE_CRON=false on
    # all but one worker/replica (or run a single dedicated cron process).
    if os.environ.get("ENABLE_CRON", "true").lower() != "false":
        try:
            from src.services.par_cron import start_par_cron

            start_par_cron()
        except Exception as e:
            log.warning("brain_par_cron_init_failed", error=str(e))
    else:
        log.info("brain_par_cron_skipped", reason="ENABLE_CRON=false")

    yield

    try:
        from src.services.par_cron import stop_par_cron

        stop_par_cron()
    except Exception as e:
        log.warning("brain_par_cron_stop_error", error=str(e))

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
from src.routes.marketing import router as marketing_router
from src.routes.chat import router as chat_router
from src.routes.customer import router as customer_router
from src.routes.pulse import router as pulse_router
from src.routes.search import router as search_router
from src.routes.ask import router as ask_router
from src.routes.menu_doctor import router as menu_doctor_router
from src.routes.dead_hour import router as dead_hour_router
from src.routes.inventory import router as inventory_router
from src.routes.churn import router as churn_router
from src.routes.offer_engine import router as offer_engine_router
from src.routes.prep import router as prep_router
from src.routes.kitchen import router as kitchen_router
from src.routes.staff import router as staff_router
from src.routes.complaints import router as complaints_router
from src.routes.forecast import router as forecast_router
from src.routes.pricing import router as pricing_router
from src.routes.nudge import router as nudge_router
from src.routes.review import router as review_router
from src.routes.stats import router as stats_router
from src.routes.sessions import router as sessions_router
from src.routes.expected_stock import router as expected_stock_router
from src.routes.advisor import router as advisor_router
from src.routes.awareness import router as awareness_router
from src.routes.floor import router as floor_router
from src.routes import connect_ingest
from src.routes.finder import router as finder_router
from src.routes.menu_extract import router as menu_extract_router

app.include_router(mood_router, tags=["brain"])
app.include_router(marketing_router, tags=["brain"])
app.include_router(chat_router, tags=["brain"])
app.include_router(customer_router, tags=["brain"])
app.include_router(pulse_router, tags=["brain"])
app.include_router(search_router, tags=["brain"])
app.include_router(ask_router, tags=["brain"])
app.include_router(menu_doctor_router, tags=["brain"])
app.include_router(dead_hour_router, tags=["brain"])
app.include_router(inventory_router, tags=["brain"])
app.include_router(churn_router, tags=["brain"])
app.include_router(offer_engine_router, tags=["brain"])
app.include_router(prep_router, tags=["brain"])
app.include_router(kitchen_router, tags=["brain"])
app.include_router(staff_router, tags=["brain"])
app.include_router(complaints_router, tags=["brain"])
app.include_router(forecast_router, tags=["brain"])
app.include_router(pricing_router, tags=["brain"])
app.include_router(nudge_router, tags=["brain"])
app.include_router(review_router, tags=["brain"])
app.include_router(stats_router, tags=["brain"])
app.include_router(sessions_router, tags=["brain"])
app.include_router(expected_stock_router, tags=["brain"])
app.include_router(advisor_router, tags=["brain"])
app.include_router(awareness_router, tags=["brain"])
app.include_router(floor_router, tags=["brain"])
app.include_router(connect_ingest.router)
app.include_router(finder_router)
app.include_router(menu_extract_router, tags=["brain"])

_ask_registered = sorted(
    {getattr(r, "path", "") for r in app.routes if getattr(r, "path", "") in ("/brain/ask", "/brain/ask/confirm")}
)
log.info("brain_ask_routes_registered", paths=_ask_registered)
_menu_doctor_registered = sorted(
    {
        getattr(r, "path", "")
        for r in app.routes
        if getattr(r, "path", "").startswith("/brain/menu-doctor")
    }
)
log.info("brain_menu_doctor_routes_registered", paths=_menu_doctor_registered)
_dead_hour_registered = sorted(
    {getattr(r, "path", "") for r in app.routes if getattr(r, "path", "") == "/brain/dead-hour/check"}
)
log.info("brain_dead_hour_routes_registered", paths=_dead_hour_registered)
_inventory_registered = sorted(
    {getattr(r, "path", "") for r in app.routes if getattr(r, "path", "").startswith("/brain/inventory/")}
)
log.info("brain_inventory_routes_registered", paths=_inventory_registered)
_churn_registered = sorted(
    {getattr(r, "path", "") for r in app.routes if getattr(r, "path", "").startswith("/brain/churn")}
)
log.info("brain_churn_routes_registered", paths=_churn_registered)
_offers_registered = sorted(
    {getattr(r, "path", "") for r in app.routes if getattr(r, "path", "").startswith("/brain/offers/")}
)
log.info("brain_offers_routes_registered", paths=_offers_registered)


@app.get("/brain/health")
async def health():
    """Health check for Node.js and load balancers.

    Each check runs with a 5s timeout via asyncio.gather so one
    hanging service cannot block the rest.
    """
    import asyncio

    async def _check_mongo() -> tuple[str, str]:
        if not _mongo_client:
            return "mongodb", "not_configured"
        try:
            await asyncio.wait_for(_mongo_client.admin.command("ping"), timeout=5)
            return "mongodb", "connected"
        except Exception:
            return "mongodb", "disconnected"

    async def _check_supabase() -> tuple[str, str]:
        try:
            from src.services.supabase_client import check_pool_status

            status = await asyncio.wait_for(check_pool_status(), timeout=5)
            return "supabase", status
        except asyncio.TimeoutError:
            return "supabase", "timeout"
        except Exception as e:
            return "supabase", f"error: {str(e)[:80]}"

    result: dict = {"status": "ok", "service": "sling-brain"}

    checks = await asyncio.gather(
        _check_mongo(), _check_supabase(), return_exceptions=True
    )
    for item in checks:
        if isinstance(item, Exception):
            continue
        key, val = item
        result[key] = val

    from src.config.settings import settings

    result["llm_provider"] = "anthropic" if settings.anthropic_api_key else "none"
    result["primary_model"] = settings.primary_model
    result["database_url_set"] = bool(settings.database_url)

    return result
