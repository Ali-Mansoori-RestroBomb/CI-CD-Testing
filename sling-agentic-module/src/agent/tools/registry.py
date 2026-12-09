"""Tool registry — builds LangChain-compatible tools from executor functions.

Wraps executor functions as LangChain ``StructuredTool`` instances with
auto-generated Pydantic argument schemas, rate limiting, input sanitization,
and permission enforcement.

What this file does:
    - ``get_all_tools()`` — builds and returns all registered tools.
    - ``get_tool_permission()`` — returns "auto" or "confirm" for a tool.
    - ``get_auto_tools()`` / ``get_confirm_tools()`` — filtered tool lists.

Customization:
    - Replace ``TOOL_DEFS`` and ``EXECUTORS`` imports with your own tool
      definitions and executor registries.
    - Adjust ``TOOL_RATE_LIMITS`` for your throughput requirements.
    - Add new executor modules under ``executors/``.

Example:
    To register a new tool:
    1. Define a ToolDef with name, description, parameters JSON schema,
       and permission level.
    2. Create an async executor function with signature:
       async def my_executor(args: dict, user_id: UUID, db: AsyncSession) -> ToolResult
    3. Add both to the TOOL_DEFS and EXECUTORS registries.
"""

from __future__ import annotations

import json
import uuid
from typing import Any, Optional
from dataclasses import dataclass

import structlog
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field, create_model

log = structlog.get_logger()


# ── Tool Definition Schema ─────────────────────────────────────────

@dataclass
class ToolDef:
    """Definition of a tool available to the agent."""
    name: str
    description: str
    parameters: dict  # JSON Schema for the tool's arguments
    permission: str = "auto"  # "auto" (read-only) or "confirm" (needs approval)


@dataclass
class ToolResult:
    """Standard result from a tool executor."""
    success: bool
    summary: str
    data: Any = None
    error: str | None = None


# ── Tool Definitions ──────────────────────────────────────────────
# >>> CUSTOMIZE: Replace these example tools with your domain tools. <<<

TOOL_DEFS: list[ToolDef] = [
    ToolDef(
        name="search_items",
        description="Search for items by query string, status, or category.",
        parameters={
            "properties": {
                "query": {"type": "string", "description": "Search query text"},
                "status": {"type": "string", "description": "Filter by status"},
                "limit": {"type": "integer", "description": "Max results to return"},
            },
            "required": ["query"],
        },
        permission="auto",
    ),
    ToolDef(
        name="get_item_detail",
        description="Get full details for a specific item by ID.",
        parameters={
            "properties": {
                "item_id": {"type": "string", "description": "The item UUID"},
            },
            "required": ["item_id"],
        },
        permission="auto",
    ),
    ToolDef(
        name="get_statistics",
        description="Get aggregate statistics and metrics.",
        parameters={
            "properties": {
                "metric_type": {"type": "string", "description": "Type of metric"},
                "time_range": {"type": "string", "description": "Time range (e.g., '7d', '30d')"},
            },
        },
        permission="auto",
    ),
    ToolDef(
        name="execute_write_action",
        description="Execute a write action on an entity (requires approval).",
        parameters={
            "properties": {
                "entity_id": {"type": "string", "description": "Target entity UUID"},
                "action": {"type": "string", "description": "Action to perform"},
                "value": {"type": "string", "description": "New value or payload"},
            },
            "required": ["entity_id", "action"],
        },
        permission="confirm",
    ),
    ToolDef(
        name="approve_action",
        description="Approve a pending action (requires approval).",
        parameters={
            "properties": {
                "action_id": {"type": "string", "description": "Action UUID to approve"},
                "notes": {"type": "string", "description": "Optional approval notes"},
            },
            "required": ["action_id"],
        },
        permission="confirm",
    ),
]


# ── Executor Registry ─────────────────────────────────────────────
# >>> CUSTOMIZE: Map tool names to their executor functions. <<<
# Executor signature: async def executor(args: dict, user_id: UUID, db: AsyncSession) -> ToolResult

EXECUTORS: dict[str, Any] = {}

# To register executors, import and add them:
#
# from src.agent.tools.executors.system import (
#     exec_search_items,
#     exec_get_item_detail,
#     exec_get_statistics,
#     exec_execute_write_action,
#     exec_approve_action,
# )
#
# EXECUTORS = {
#     "search_items": exec_search_items,
#     "get_item_detail": exec_get_item_detail,
#     "get_statistics": exec_get_statistics,
#     "execute_write_action": exec_execute_write_action,
#     "approve_action": exec_approve_action,
# }


# ── Permission Lookup ──────────────────────────────────────────────

_PERMISSIONS: dict[str, str] = {t.name: t.permission for t in TOOL_DEFS}


# ── Tool Rate Limits (per user, per hour) ──────────────────────────
# >>> CUSTOMIZE: Set rate limits for your domain tools. <<<

TOOL_RATE_LIMITS: dict[str, int] = {
    "execute_write_action": 50,
    "approve_action": 100,
}

_TIER_DEFAULTS: dict[str, int] = {"auto": 100, "confirm": 20}


def _get_tool_limit(tool_name: str) -> int:
    """Get rate limit for a tool (per user, per hour)."""
    if tool_name in TOOL_RATE_LIMITS:
        return TOOL_RATE_LIMITS[tool_name]
    permission = _PERMISSIONS.get(tool_name, "confirm")
    return _TIER_DEFAULTS.get(permission, 20)


def get_tool_permission(name: str) -> str:
    """Get permission level for a tool: 'auto' or 'confirm'."""
    return _PERMISSIONS.get(name, "confirm")


# ── JSON Schema → Pydantic Model Conversion ───────────────────────

_JSON_TYPE_MAP = {
    "string": (Optional[str], None),
    "integer": (Optional[int], None),
    "number": (Optional[float], None),
    "boolean": (Optional[bool], None),
}


def _schema_to_pydantic(tool_name: str, schema: dict) -> type[BaseModel]:
    """Convert a JSON Schema 'properties' dict into a Pydantic model."""
    props = schema.get("properties", {})
    required = set(schema.get("required", []))
    fields: dict[str, Any] = {}

    for name, prop in props.items():
        json_type = prop.get("type", "string")
        description = prop.get("description", "")
        default = prop.get("default", None)

        py_type, _ = _JSON_TYPE_MAP.get(json_type, (Optional[str], None))

        if name in required:
            if json_type == "string":
                fields[name] = (str, Field(description=description))
            elif json_type == "integer":
                fields[name] = (int, Field(description=description))
            else:
                fields[name] = (py_type, Field(description=description))
        else:
            fields[name] = (py_type, Field(default=default, description=description))

    model_name = f"{tool_name}_args"
    return create_model(model_name, **fields)


# ── Executor Wrapper ───────────────────────────────────────────────

_SENSITIVE_TOOLS = frozenset({
    "execute_write_action", "approve_action",
})


def _make_tool_fn(tool_name: str, user_id: str):
    """Create an async function wrapping an executor."""
    executor = EXECUTORS[tool_name]

    async def _execute(**kwargs) -> str:
        from src.agent.guardrails import sanitize_tool_string_arg, validate_uuid_arg

        # Filter out None values (optional params not provided)
        args = {k: v for k, v in kwargs.items() if v is not None}

        # SECURITY: Sanitize all string arguments
        sanitized_args: dict = {}
        for k, v in args.items():
            if isinstance(v, str):
                if k.endswith("_id") or k == "id":
                    validated = validate_uuid_arg(v, field_name=k)
                    if validated is None and v:
                        return json.dumps({
                            "error": f"Invalid UUID format for {k}",
                            "success": False,
                        })
                    sanitized_args[k] = validated or v
                else:
                    sanitized_args[k] = sanitize_tool_string_arg(
                        v, max_length=5000, field_name=k,
                    )
            else:
                sanitized_args[k] = v
        args = sanitized_args

        if tool_name in _SENSITIVE_TOOLS:
            log.info(
                "sensitive_tool_invoked",
                tool=tool_name,
                user_id=user_id,
                args_keys=list(args.keys()),
            )

        # >>> CUSTOMIZE: Replace with your database session factory. <<<
        # from src.config.database import async_session
        # async with async_session() as db:
        #     try:
        #         result = await executor(args, uuid.UUID(user_id), db)
        #     except Exception as e:
        #         log.error("tool_execution_error", tool=tool_name, error=str(e))
        #         safe_error = f"Tool {tool_name} encountered an error"
        #         return json.dumps({"error": safe_error, "success": False})

        # Placeholder: call executor without DB session
        try:
            result = await executor(args, uuid.UUID(user_id), None)
        except Exception as e:
            log.error("tool_execution_error", tool=tool_name, error=str(e))
            safe_error = f"Tool {tool_name} encountered an error"
            return json.dumps({"error": safe_error, "success": False})

        # Serialize result for LLM consumption
        output = {"success": result.success, "summary": result.summary}
        if result.data is not None:
            data_str = json.dumps(result.data, default=str)
            if len(data_str) > 4000:
                if isinstance(result.data, list):
                    output["data_preview"] = result.data[:5]
                    output["total_items"] = len(result.data)
                    output["note"] = "Truncated. Use detail tool for full data."
                else:
                    output["data"] = result.data
            else:
                output["data"] = result.data

        if result.error:
            output["error"] = result.error

        return json.dumps(output, default=str)

    _execute.__name__ = tool_name
    _execute.__doc__ = next(
        (t.description for t in TOOL_DEFS if t.name == tool_name), ""
    )
    return _execute


# ── Build Tools ────────────────────────────────────────────────────


def get_all_tools(user_id: str) -> list[StructuredTool]:
    """Build LangChain StructuredTool instances from TOOL_DEFS + EXECUTORS.

    Only includes tools that have both a definition and an executor.
    """
    tools = []
    for td in TOOL_DEFS:
        if td.name not in EXECUTORS:
            continue

        fn = _make_tool_fn(td.name, user_id)
        args_schema = _schema_to_pydantic(td.name, td.parameters)

        tools.append(StructuredTool(
            name=td.name,
            description=td.description,
            coroutine=fn,
            args_schema=args_schema,
        ))

    log.debug("tools_built", count=len(tools), names=[t.name for t in tools])
    return tools


def get_auto_tools(user_id: str) -> list[StructuredTool]:
    """Get only auto-approved (read-only) tools."""
    return [
        t for t in get_all_tools(user_id)
        if get_tool_permission(t.name) == "auto"
    ]


def get_confirm_tools(user_id: str) -> list[StructuredTool]:
    """Get only tools that require user confirmation."""
    return [
        t for t in get_all_tools(user_id)
        if get_tool_permission(t.name) == "confirm"
    ]
