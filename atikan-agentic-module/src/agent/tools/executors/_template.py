"""Template for creating new tool executor modules.

Copy this file and rename it to match your domain (e.g., ``orders.py``,
``tickets.py``, ``content.py``).  Then follow the steps below.

What this file does:
    Shows the complete pattern for creating a new tool executor module,
    including the executor function signature, ToolResult usage, error
    handling, and registration in the tool registry.

Steps to create a new executor module:
1. Copy this file to ``executors/your_domain.py``.
2. Implement your executor functions following the pattern below.
3. Register them in ``registry.py``:
   a. Add a ToolDef to TOOL_DEFS with name, description, JSON schema, permission.
   b. Add the executor function to EXECUTORS dict.
4. The tool will automatically be available to the agent.

Executor signature:
    async def exec_your_tool(
        args: dict,           # Validated arguments from the LLM
        user_id: uuid.UUID,   # Current user (for tenant scoping)
        db: AsyncSession,     # Database session (or None if not needed)
    ) -> ToolResult:
        ...

Permission levels:
    - "auto": Read-only tools that execute immediately (no user approval).
    - "confirm": Write tools that require user approval via interrupt().
"""

from __future__ import annotations

import uuid

import structlog
from sqlalchemy.ext.asyncio import AsyncSession

from src.agent.tools.registry import ToolResult

log = structlog.get_logger()


# ── Example: Read-Only Tool (permission="auto") ───────────────────


async def exec_example_search(
    args: dict, user_id: uuid.UUID, db: AsyncSession | None = None,
) -> ToolResult:
    """Search for entities matching a query.

    This is an auto-approved (read-only) tool.  It executes immediately
    without asking the user for confirmation.
    """
    query = args.get("query", "")
    limit = min(args.get("limit", 20), 50)

    # ── Validate arguments ──
    if not query:
        return ToolResult(
            success=False,
            data=None,
            summary="",
            error="query is required",
        )

    # ── Query your database ──
    # Replace with your actual queries:
    #
    # from sqlalchemy import select
    # from src.models.your_model import YourModel
    #
    # stmt = (
    #     select(YourModel)
    #     .where(YourModel.user_id == user_id)  # Tenant scoping!
    #     .where(YourModel.name.ilike(f"%{query}%"))
    #     .limit(limit)
    # )
    # result = await db.execute(stmt)
    # items = result.scalars().all()

    items = []  # Placeholder

    # ── Format results ──
    data = [
        {
            "id": "placeholder-id",
            "name": "Example Item",
            "status": "active",
        }
    ]

    return ToolResult(
        success=True,
        data=data,
        summary=f"Found {len(data)} items matching '{query}'",
    )


# ── Example: Write Tool (permission="confirm") ───────────────────


async def exec_example_update(
    args: dict, user_id: uuid.UUID, db: AsyncSession | None = None,
) -> ToolResult:
    """Update an entity's field value.

    This is a confirm-permission tool.  The graph will pause via
    ``interrupt()`` and wait for the user to approve or deny the action
    before this executor is called.
    """
    entity_id = args.get("entity_id", "")
    field_name = args.get("field_name", "")
    new_value = args.get("new_value", "")

    # ── Validate arguments ──
    if not entity_id:
        return ToolResult(
            success=False, data=None, summary="",
            error="entity_id is required",
        )
    if not field_name:
        return ToolResult(
            success=False, data=None, summary="",
            error="field_name is required",
        )

    # ── Validate UUID ──
    try:
        entity_uuid = uuid.UUID(entity_id)
    except ValueError:
        return ToolResult(
            success=False, data=None, summary="",
            error="Invalid entity_id format",
        )

    # ── Verify ownership (tenant boundary) ──
    # Always scope queries to user_id to prevent cross-tenant access:
    #
    # from sqlalchemy import select
    # from src.models.your_model import YourModel
    #
    # entity = (await db.execute(
    #     select(YourModel).where(
    #         YourModel.id == entity_uuid,
    #         YourModel.user_id == user_id,  # Tenant scoping!
    #     )
    # )).scalar_one_or_none()
    #
    # if not entity:
    #     return ToolResult(
    #         success=False, data=None, summary="",
    #         error="Entity not found",
    #     )

    # ── Perform the update ──
    # setattr(entity, field_name, new_value)
    # await db.commit()

    log.info(
        "entity_updated",
        entity_id=entity_id,
        field=field_name,
        user_id=str(user_id),
    )

    return ToolResult(
        success=True,
        data={
            "entity_id": entity_id,
            "field_name": field_name,
            "new_value": new_value,
        },
        summary=f"Updated {field_name} on entity {entity_id}",
    )


# ── Registration ─────────────────────────────────────────────────
#
# To register these executors, add them to registry.py:
#
# 1. Add ToolDef entries:
#
#     ToolDef(
#         name="example_search",
#         description="Search for entities by query.",
#         parameters={
#             "properties": {
#                 "query": {"type": "string", "description": "Search text"},
#                 "limit": {"type": "integer", "description": "Max results"},
#             },
#             "required": ["query"],
#         },
#         permission="auto",
#     ),
#     ToolDef(
#         name="example_update",
#         description="Update an entity field (requires approval).",
#         parameters={
#             "properties": {
#                 "entity_id": {"type": "string", "description": "Entity UUID"},
#                 "field_name": {"type": "string", "description": "Field to update"},
#                 "new_value": {"type": "string", "description": "New value"},
#             },
#             "required": ["entity_id", "field_name"],
#         },
#         permission="confirm",
#     ),
#
# 2. Add executor functions:
#
#     from src.agent.tools.executors._template import (
#         exec_example_search,
#         exec_example_update,
#     )
#
#     EXECUTORS["example_search"] = exec_example_search
#     EXECUTORS["example_update"] = exec_example_update
