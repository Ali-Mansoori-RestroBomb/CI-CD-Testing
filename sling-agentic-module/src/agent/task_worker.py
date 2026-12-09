"""Background worker — processes queued agent tasks.

Runs as an asyncio task during application lifespan.  Polls a task queue
table for pending tasks and processes them using the agent graph or
domain-specific handlers.

What this file does:
    - ``AgentTaskWorker`` — async background worker with polling loop.
    - Claims tasks with ``SELECT ... FOR UPDATE SKIP LOCKED`` for safe
      concurrent processing.
    - Dispatches tasks to handler functions based on task type.

Customization:
    - Add your task types to the ``handlers`` dict in ``_execute_task()``.
    - Implement handler methods for each task type.
    - Replace the database model imports with your own task queue model.
    - Adjust ``poll_interval`` and ``batch_size`` for your throughput needs.

Example:
    For a content-moderation system:
        handlers = {
            "content_review": self._handle_content_review,
            "bulk_approve": self._handle_bulk_approve,
            "generate_report": self._handle_generate_report,
        }
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone

import structlog

log = structlog.get_logger()


class AgentTaskWorker:
    """Async background worker for the agent task queue.

    Claims pending tasks with SELECT ... FOR UPDATE SKIP LOCKED to safely
    support concurrent workers without double-processing.
    """

    def __init__(self, poll_interval: float = 5.0):
        self.poll_interval = poll_interval
        self._running = False
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        """Start the background worker loop."""
        self._running = True
        self._task = asyncio.create_task(self._run_loop())
        log.info("agent_task_worker_started", poll_interval=self.poll_interval)

    async def stop(self) -> None:
        """Stop the background worker gracefully."""
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
        log.info("agent_task_worker_stopped")

    async def _run_loop(self) -> None:
        """Main polling loop — processes batches, sleeps when idle."""
        while self._running:
            try:
                processed = await self._process_batch()
                if processed == 0:
                    await asyncio.sleep(self.poll_interval)
            except asyncio.CancelledError:
                break
            except Exception as e:
                log.error("task_worker_loop_error", error=str(e))
                await asyncio.sleep(self.poll_interval * 2)

    async def _process_batch(self, batch_size: int = 5) -> int:
        """Claim and process a batch of pending tasks.

        >>> CUSTOMIZE: Replace database imports and model references. <<<

        Uses FOR UPDATE SKIP LOCKED for safe concurrent access.
        Returns count of tasks processed.
        """
        # Placeholder — replace with your database and model imports:
        #
        # from src.config.database import async_session
        # from src.models.agent_task import AgentTask
        # from sqlalchemy import select, update
        #
        # async with async_session() as db:
        #     stmt = (
        #         select(AgentTask)
        #         .where(AgentTask.status == "pending")
        #         .order_by(AgentTask.created_at)
        #         .limit(batch_size)
        #         .with_for_update(skip_locked=True)
        #     )
        #     result = await db.execute(stmt)
        #     tasks = result.scalars().all()
        #
        #     if not tasks:
        #         return 0
        #
        #     # Mark as processing
        #     task_ids = [t.id for t in tasks]
        #     await db.execute(
        #         update(AgentTask)
        #         .where(AgentTask.id.in_(task_ids))
        #         .values(status="processing", started_at=datetime.now(timezone.utc))
        #     )
        #     await db.commit()
        #
        # # Process each task
        # processed = 0
        # for task in tasks:
        #     try:
        #         result = await self._execute_task(task)
        #         # Mark completed
        #         ...
        #         processed += 1
        #     except Exception as e:
        #         # Mark failed
        #         ...
        #
        # return processed

        return 0  # No-op until customized

    async def _execute_task(self, task) -> dict:
        """Dispatch a single task to the appropriate handler.

        >>> CUSTOMIZE: Add your task types and handlers. <<<
        """
        payload = getattr(task, "payload", {}) or {}

        handlers = {
            "quality_review": self._handle_quality_review,
            "data_override": self._handle_data_override,
            "batch_approve": self._handle_batch_approve,
        }

        handler = handlers.get(getattr(task, "task_type", ""))
        if not handler:
            return {"error": f"Unknown task type: {getattr(task, 'task_type', '')}"}

        return await handler(task, payload)

    async def _handle_quality_review(self, task, payload: dict) -> dict:
        """Run agent supervision on an item's outputs.

        Invokes the LangGraph agent with supervision intent to review
        automated outputs before they are committed.
        """
        from src.agent.setup import get_agent_graph

        graph = get_agent_graph()
        if not graph:
            return {"error": "Agent graph not initialized"}

        supervision_context = {
            "item_id": payload.get("item_id"),
            "item_name": payload.get("item_name"),
            "category": payload.get("category"),
            "field_resolutions": payload.get("field_resolutions", []),
            "overall_confidence": payload.get("overall_confidence"),
            "min_field_confidence": payload.get("min_field_confidence"),
            "unresolved_fields": payload.get("unresolved_fields", 0),
        }

        result = await graph.ainvoke(
            {
                "messages": [],
                "user_id": str(getattr(task, "user_id", "")),
                "intent": "pipeline_supervision",
                "supervision_context": supervision_context,
            },
            config={
                "configurable": {
                    "thread_id": getattr(task, "thread_id", "worker"),
                }
            },
        )

        return result.get("supervision_result", {})

    async def _handle_data_override(self, task, payload: dict) -> dict:
        """Process a data override request.

        The actual override may have been applied when queued.  This task
        records the processing for audit trail purposes.
        """
        return {
            "status": "processed",
            "field": payload.get("field_name"),
            "new_value": payload.get("new_value"),
        }

    async def _handle_batch_approve(self, task, payload: dict) -> dict:
        """Process a batch approval request."""
        item_ids = payload.get("item_ids", [])
        return {
            "status": "processed",
            "count": len(item_ids),
            "item_ids": item_ids,
        }
