"""Tool executor functions for the agentic assistant.

PURPOSE:
    Each executor implements the business logic for a tool defined in tools.py.
    Executors are async functions that receive (args, user_id, session) and
    return a ToolResult.

ARCHITECTURE:
    - Each executor is a standalone async function
    - EXECUTORS dict maps tool names to executor functions
    - Executors receive parsed arguments, user context, and a DB session
    - Executors return ToolResult with success/data/summary/error

CUSTOMIZATION POINTS:
    - Replace the example executors with your domain-specific implementations
    - Each executor should validate its inputs and handle errors gracefully
    - Use the session parameter for database access
    - Return clear, human-readable summaries for chat display
    - Data should be JSON-serializable for SSE streaming

EXAMPLE DIRECTIONS:
    - Customer support: Query ticket DB, process refunds, escalate issues
    - Code assistant: Read files from disk, execute tests, parse output
    - Data analyst: Execute SQL, compute statistics, generate chart data
    - Sales assistant: Query CRM, update pipeline stages, compose emails

SECURITY NOTES:
    - Always validate and sanitize inputs from LLM-generated arguments
    - Use parameterized queries for database access
    - Escape special characters in user-provided search terms
    - Never expose raw database errors to the LLM or user
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Callable, Awaitable

import structlog

from src.assistant.tools import ToolResult

log = structlog.get_logger()

# Type alias for executor functions
ExecutorFn = Callable[[dict, uuid.UUID, Any], Awaitable[ToolResult]]


def _escape_like(value: str) -> str:
    """Escape special LIKE/ILIKE pattern characters (%, _) in user input.

    SECURITY: Without escaping, LLM-generated arguments could use '%'
    to match all records or '_' as a wildcard to probe data.
    """
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# ---------------------------------------------------------------------------
# Example Executors -- CUSTOMIZE: Replace with your domain implementations
# ---------------------------------------------------------------------------

async def exec_search_records(
    args: dict, user_id: uuid.UUID, session: Any
) -> ToolResult:
    """Search records by query, category, and status.

    CUSTOMIZE: Replace with your actual database query logic.
    This example returns mock data to demonstrate the pattern.
    """
    query = args.get("query", "")
    category = args.get("category", "")
    status = args.get("status", "active")
    limit = min(args.get("limit", 10), 50)  # Cap at 50 for safety

    try:
        # CUSTOMIZE: Replace with your actual search logic
        # Example with SQLAlchemy:
        #   stmt = select(Record).where(
        #       Record.user_id == user_id,
        #       Record.status == status,
        #   )
        #   if query:
        #       safe_query = _escape_like(query)
        #       stmt = stmt.where(Record.title.ilike(f"%{safe_query}%"))
        #   if category:
        #       stmt = stmt.where(Record.category == category)
        #   stmt = stmt.order_by(Record.created_at.desc()).limit(limit)
        #   result = await session.execute(stmt)
        #   records = [row_to_dict(r) for r in result.scalars().all()]

        # Mock response for template demonstration
        records: list[dict] = [
            {
                "id": "rec_001",
                "title": f"Example record matching '{query}'",
                "category": category or "general",
                "status": status,
                "relevance_score": 0.95,
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
        ]

        return ToolResult(
            success=True,
            data=records,
            summary=f"Found {len(records)} record(s) matching '{query}'",
        )
    except Exception as e:
        log.error("search_records_error", error=str(e))
        return ToolResult(
            success=False,
            data=[],
            summary="Failed to search records",
            error=str(e),
        )


async def exec_get_record(
    args: dict, user_id: uuid.UUID, session: Any
) -> ToolResult:
    """Get a specific record by ID.

    CUSTOMIZE: Replace with your actual record lookup logic.
    """
    record_id = args.get("record_id", "")

    if not record_id:
        return ToolResult(
            success=False,
            data=None,
            summary="Record ID is required",
            error="Missing record_id",
        )

    try:
        # CUSTOMIZE: Replace with your actual lookup logic
        # Example:
        #   record = await session.get(Record, record_id)
        #   if not record or record.user_id != user_id:
        #       return ToolResult(success=False, ...)

        record = {
            "id": record_id,
            "title": "Example Record",
            "content": "This is an example record demonstrating the pattern.",
            "category": "general",
            "status": "active",
            "created_at": datetime.now(timezone.utc).isoformat(),
        }

        return ToolResult(
            success=True,
            data=record,
            summary=f"Retrieved record: {record['title']}",
        )
    except Exception as e:
        log.error("get_record_error", error=str(e), record_id=record_id)
        return ToolResult(
            success=False,
            data=None,
            summary=f"Failed to get record {record_id}",
            error=str(e),
        )


async def exec_get_analytics(
    args: dict, user_id: uuid.UUID, session: Any
) -> ToolResult:
    """Get analytics for a given metric and time period.

    CUSTOMIZE: Replace with your actual analytics queries.
    """
    metric = args.get("metric", "")
    period = args.get("period", "last_30_days")
    group_by = args.get("group_by", "")

    try:
        # CUSTOMIZE: Replace with your actual analytics logic
        analytics = {
            "metric": metric,
            "period": period,
            "value": 0.75,
            "trend": "improving",
            "data_points": 150,
        }

        if group_by:
            analytics["breakdown"] = {
                "group_a": 0.82,
                "group_b": 0.68,
                "group_c": 0.71,
            }

        return ToolResult(
            success=True,
            data=analytics,
            summary=f"{metric} for {period}: {analytics['value']:.0%} ({analytics['trend']})",
        )
    except Exception as e:
        log.error("analytics_error", error=str(e))
        return ToolResult(
            success=False,
            data=None,
            summary=f"Failed to get {metric} analytics",
            error=str(e),
        )


async def exec_list_recent_activity(
    args: dict, user_id: uuid.UUID, session: Any
) -> ToolResult:
    """List recent activity events.

    CUSTOMIZE: Replace with your actual activity feed query.
    """
    limit = min(args.get("limit", 10), 50)
    activity_type = args.get("activity_type", "")

    try:
        # CUSTOMIZE: Replace with your actual activity query
        activities: list[dict] = [
            {
                "type": activity_type or "action",
                "description": "Example activity",
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "status": "completed",
            }
        ]

        return ToolResult(
            success=True,
            data=activities,
            summary=f"Found {len(activities)} recent activit{'y' if len(activities) == 1 else 'ies'}",
        )
    except Exception as e:
        log.error("activity_error", error=str(e))
        return ToolResult(
            success=False,
            data=[],
            summary="Failed to list recent activity",
            error=str(e),
        )


async def exec_compare_entities(
    args: dict, user_id: uuid.UUID, session: Any
) -> ToolResult:
    """Compare multiple entities on specified dimensions.

    CUSTOMIZE: Replace with your actual comparison logic.
    """
    entity_ids = args.get("entity_ids", [])
    dimensions = args.get("dimensions", [])

    if len(entity_ids) < 2:
        return ToolResult(
            success=False,
            data=None,
            summary="Need at least 2 entities to compare",
            error="Insufficient entity_ids",
        )

    try:
        # CUSTOMIZE: Replace with your actual comparison logic
        comparison = {
            "entities": entity_ids,
            "dimensions": dimensions or ["quality", "relevance", "timeliness"],
            "results": {eid: {"score": 0.8} for eid in entity_ids},
        }

        return ToolResult(
            success=True,
            data=comparison,
            summary=f"Compared {len(entity_ids)} entities across {len(comparison['dimensions'])} dimensions",
        )
    except Exception as e:
        log.error("compare_error", error=str(e))
        return ToolResult(
            success=False,
            data=None,
            summary="Failed to compare entities",
            error=str(e),
        )


async def exec_create_record(
    args: dict, user_id: uuid.UUID, session: Any
) -> ToolResult:
    """Create a new record.

    CUSTOMIZE: Replace with your actual record creation logic.
    This is a permission-gated tool (requires user confirmation).
    """
    title = args.get("title", "")
    content = args.get("content", "")
    category = args.get("category", "general")
    tags = args.get("tags", [])

    if not title or not content:
        return ToolResult(
            success=False,
            data=None,
            summary="Title and content are required",
            error="Missing required fields",
        )

    try:
        # CUSTOMIZE: Replace with your actual creation logic
        # Example:
        #   record = Record(
        #       user_id=user_id, title=title, content=content,
        #       category=category, tags=tags,
        #   )
        #   session.add(record)
        #   await session.flush()

        new_record = {
            "id": str(uuid.uuid4()),
            "title": title,
            "category": category,
            "status": "active",
            "created_at": datetime.now(timezone.utc).isoformat(),
        }

        return ToolResult(
            success=True,
            data=new_record,
            summary=f"Created record: '{title}' (ID: {new_record['id'][:8]}...)",
        )
    except Exception as e:
        log.error("create_record_error", error=str(e))
        return ToolResult(
            success=False,
            data=None,
            summary=f"Failed to create record '{title}'",
            error=str(e),
        )


async def exec_update_record(
    args: dict, user_id: uuid.UUID, session: Any
) -> ToolResult:
    """Update an existing record.

    CUSTOMIZE: Replace with your actual update logic.
    """
    record_id = args.get("record_id", "")
    updates = args.get("updates", {})

    if not record_id or not updates:
        return ToolResult(
            success=False,
            data=None,
            summary="Record ID and updates are required",
            error="Missing required fields",
        )

    try:
        # CUSTOMIZE: Replace with your actual update logic
        fields_updated = list(updates.keys())

        return ToolResult(
            success=True,
            data={"id": record_id, "updated_fields": fields_updated},
            summary=f"Updated record {record_id[:8]}...: {', '.join(fields_updated)}",
        )
    except Exception as e:
        log.error("update_record_error", error=str(e))
        return ToolResult(
            success=False,
            data=None,
            summary=f"Failed to update record {record_id}",
            error=str(e),
        )


async def exec_send_notification(
    args: dict, user_id: uuid.UUID, session: Any
) -> ToolResult:
    """Send a notification.

    CUSTOMIZE: Replace with your actual notification sending logic.
    """
    recipient = args.get("recipient", "")
    subject = args.get("subject", "")
    body = args.get("body", "")
    channel = args.get("channel", "in_app")

    try:
        # CUSTOMIZE: Replace with your notification service call
        return ToolResult(
            success=True,
            data={"recipient": recipient, "channel": channel, "status": "sent"},
            summary=f"Sent {channel} notification to {recipient}: '{subject}'",
        )
    except Exception as e:
        log.error("notification_error", error=str(e))
        return ToolResult(
            success=False,
            data=None,
            summary=f"Failed to send notification to {recipient}",
            error=str(e),
        )


async def exec_generate_report(
    args: dict, user_id: uuid.UUID, session: Any
) -> ToolResult:
    """Generate a formatted report.

    CUSTOMIZE: Replace with your actual report generation logic.
    """
    report_type = args.get("report_type", "summary")
    date_range = args.get("date_range", "last_30_days")

    try:
        # CUSTOMIZE: Replace with your actual report generation
        report = {
            "type": report_type,
            "period": date_range,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "sections": [
                {"title": "Overview", "content": "Report data would go here."},
            ],
        }

        return ToolResult(
            success=True,
            data=report,
            summary=f"Generated {report_type} report for {date_range}",
        )
    except Exception as e:
        log.error("report_error", error=str(e))
        return ToolResult(
            success=False,
            data=None,
            summary=f"Failed to generate {report_type} report",
            error=str(e),
        )


async def exec_execute_action(
    args: dict, user_id: uuid.UUID, session: Any
) -> ToolResult:
    """Execute a named action.

    CUSTOMIZE: Replace with your action dispatcher that routes to
    domain-specific action handlers.
    """
    action_name = args.get("action_name", "")
    parameters = args.get("parameters", {})

    try:
        # CUSTOMIZE: Implement your action dispatch logic
        # Example:
        #   handler = ACTION_HANDLERS.get(action_name)
        #   if not handler:
        #       return ToolResult(success=False, ...)
        #   result = await handler(parameters, user_id, session)

        return ToolResult(
            success=True,
            data={"action": action_name, "status": "completed", "parameters": parameters},
            summary=f"Executed action '{action_name}' successfully",
        )
    except Exception as e:
        log.error("action_error", error=str(e), action=action_name)
        return ToolResult(
            success=False,
            data=None,
            summary=f"Failed to execute action '{action_name}'",
            error=str(e),
        )


# ---------------------------------------------------------------------------
# Executor Registry -- maps tool names to executor functions
# ---------------------------------------------------------------------------
# CUSTOMIZE: Add entries for each tool defined in tools.py

EXECUTORS: dict[str, ExecutorFn] = {
    "search_records": exec_search_records,
    "get_record": exec_get_record,
    "get_analytics": exec_get_analytics,
    "list_recent_activity": exec_list_recent_activity,
    "compare_entities": exec_compare_entities,
    "create_record": exec_create_record,
    "update_record": exec_update_record,
    "send_notification": exec_send_notification,
    "generate_report": exec_generate_report,
    "execute_action": exec_execute_action,
}
