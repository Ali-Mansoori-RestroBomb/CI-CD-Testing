"""Agent initialization and shutdown.

Creates a psycopg3 connection pool for LangGraph checkpointing and a
memory store for cross-thread long-term memory.  Both use psycopg3
(separate from the app's SQLAlchemy pool).

What this file does:
    - ``init_agent()`` — initializes the connection pool, checkpointer,
      memory store, and compiles the LangGraph graph.
    - ``shutdown_agent()`` — cleans up resources on application shutdown.
    - ``get_agent_graph()`` — returns the compiled graph for use by
      other modules.

Customization:
    - Adjust pool sizes based on your concurrency requirements.
    - Replace ``AsyncPostgresSaver`` / ``AsyncPostgresStore`` with
      alternative backends (Redis, SQLite, in-memory) if not using
      PostgreSQL.
    - Add additional initialization steps (e.g., loading tool definitions,
      warming caches).

Example:
    # In your FastAPI lifespan:
    agent_state = await init_agent(conninfo=DATABASE_URL)
    yield
    await shutdown_agent(agent_state)
"""

from __future__ import annotations

import structlog
from psycopg_pool import AsyncConnectionPool
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
from langgraph.store.postgres.aio import AsyncPostgresStore

from src.agent.graph import build_supervisor_graph
from src.config.settings import settings

log = structlog.get_logger()

# Module-level reference to the compiled graph
_compiled_graph = None


def get_agent_graph():
    """Get the compiled agent graph (set after init_agent)."""
    return _compiled_graph


async def init_agent(conninfo: str | None = None) -> dict:
    """Initialize LangGraph agent infrastructure.

    Returns dict with:
    - pool: psycopg3 AsyncConnectionPool
    - checkpointer: AsyncPostgresSaver (per-thread state)
    - store: AsyncPostgresStore (cross-thread memory)
    - graph: compiled LangGraph graph (ready to .astream())
    """
    # Convert SQLAlchemy-style URL to psycopg format if needed
    db_url = conninfo or settings.database_url
    psycopg_url = db_url.replace("postgresql+asyncpg://", "postgresql://")

    # Separate pool for LangGraph (psycopg3)
    pool = AsyncConnectionPool(
        conninfo=psycopg_url,
        min_size=2,
        max_size=8,
        kwargs={"autocommit": True},
    )
    await pool.open()
    log.info("langgraph_pool_opened", min_size=2, max_size=8)

    # Checkpointer — per-thread conversation state
    checkpointer = AsyncPostgresSaver(pool)
    await checkpointer.setup()
    log.info("langgraph_checkpointer_ready")

    # Memory store — cross-thread long-term memory
    store = AsyncPostgresStore(pool)
    await store.setup()
    log.info("langgraph_store_ready")

    # Build + compile graph
    graph_builder = build_supervisor_graph()
    compiled = graph_builder.compile(
        checkpointer=checkpointer,
        store=store,
    )
    log.info("langgraph_graph_compiled", has_store=True)

    global _compiled_graph
    _compiled_graph = compiled

    return {
        "pool": pool,
        "checkpointer": checkpointer,
        "store": store,
        "graph": compiled,
    }


async def shutdown_agent(agent_state: dict) -> None:
    """Cleanup LangGraph resources on app shutdown."""
    # Flush tracing events before closing connections
    try:
        from src.agent.tracing import flush as tracing_flush
        tracing_flush()
        log.info("tracing_flushed")
    except Exception as e:
        log.warning("tracing_flush_error", error=str(e))

    pool = agent_state.get("pool")
    if pool is not None:
        await pool.close()
        log.info("langgraph_pool_closed")
