"""Event-driven supervisor — queues items for agent review.

Listens to your application's event bus and creates review-queue entries
when events indicate that automated outputs need human or agent review.

What this file does:
    - Provides callback functions for your event system that create
      review-queue entries when quality thresholds are not met.
    - Demonstrates the pattern for event-driven agent supervision.

Customization:
    - Replace the event types, models, and database imports with your own.
    - Wire the callbacks into your event bus at application startup.
    - Adjust the review-trigger conditions for your domain.

Example:
    For a content-generation system:
        async def on_content_generated(event):
            if event.confidence < 0.7:
                # Queue for agent review
                ...
"""

from __future__ import annotations

import uuid

import structlog

log = structlog.get_logger()


async def on_item_flagged(event) -> None:
    """Event callback — queue flagged items for agent review.

    >>> CUSTOMIZE: Replace with your event types and models. <<<

    This is a template showing the pattern.  In a real system, you would:
    1. Check the event type and data.
    2. Create a review-queue entry in your database.
    3. The agent can then process the queue via the task worker.
    """
    # Example pattern:
    #
    # from src.config.database import async_session
    # from src.models.review_queue import ReviewQueue
    #
    # if event.event_type != "ITEM_FLAGGED":
    #     return
    #
    # data = event.data
    # item_id = data.get("item_id")
    # if not item_id:
    #     return
    #
    # try:
    #     async with async_session() as db:
    #         entry = ReviewQueue(
    #             item_id=uuid.UUID(item_id),
    #             user_id=uuid.UUID(data.get("user_id", "")),
    #             status="pending",
    #             trigger="flagged",
    #             confidence=data.get("confidence"),
    #         )
    #         db.add(entry)
    #         await db.commit()
    #         log.info("supervisor_queued_review", item_id=item_id)
    # except Exception as e:
    #     log.error("supervisor_queue_error", error=str(e))

    log.info(
        "supervisor_event_received",
        event_type=getattr(event, "event_type", "unknown"),
    )


async def on_low_confidence_output(event) -> None:
    """Event callback — queue low-confidence outputs for review.

    Triggers when an automated process completes with confidence below
    a threshold, allowing the agent to review questionable outputs.
    """
    # Example pattern:
    #
    # data = event.data
    # confidence = data.get("confidence", 1.0)
    # min_confidence = data.get("min_field_confidence")
    #
    # needs_review = (
    #     confidence < MEDIUM_CONFIDENCE_THRESHOLD
    #     or (min_confidence is not None and min_confidence < 0.5)
    # )
    #
    # if not needs_review:
    #     return
    #
    # ... create review queue entry ...

    log.info(
        "supervisor_low_confidence_event",
        event_type=getattr(event, "event_type", "unknown"),
    )
