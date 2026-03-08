"""Tool definitions for the agentic assistant.

PURPOSE:
    Defines the tool registry that the agentic engine uses for tool calling.
    Each tool has an OpenAI-compatible function schema, a permission level,
    and an optional confirmation template.

ARCHITECTURE:
    - ToolDef: Dataclass defining a tool's schema, permissions, and UI template
    - ToolResult: Standard return type from tool executors
    - TOOL_DEFS: Registry of all available tools
    - get_openai_tools(): Converts registry to OpenAI tool format for LLM calls
    - get_tool_def(): Lookup a tool by name

CUSTOMIZATION POINTS:
    - TOOL_DEFS: Replace the example tools with your domain-specific tools
    - Permission levels: "auto" (safe, read-only) or "confirm" (needs approval)
    - confirm_template: User-facing description shown before permission-gated execution
    - Parameters: Define JSON Schema parameters for each tool

EXAMPLE DIRECTIONS:
    - Customer support: search_tickets, get_customer, create_refund, escalate_ticket
    - Code assistant: read_file, write_file, run_tests, search_codebase, git_commit
    - Data analyst: run_query, create_chart, generate_report, export_data
    - Sales assistant: search_leads, get_deal, update_pipeline, send_email
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any


@dataclass
class ToolDef:
    """Definition of a tool available to the agent.

    Attributes:
        name: Unique tool identifier (snake_case).
        description: Detailed description for the LLM. Be specific about
            what the tool does, what it returns, and when to use it.
            The LLM uses this to decide which tool to call.
        parameters: JSON Schema for the tool's parameters.
        permission: "auto" for read-only tools that execute immediately,
            "confirm" for write/destructive tools that need user approval.
        confirm_template: Human-readable template shown to the user for
            permission-gated tools. Use {param_name} placeholders.
    """

    name: str
    description: str
    parameters: dict  # JSON Schema
    permission: str   # "auto" | "confirm"
    confirm_template: str = ""


@dataclass
class ToolResult:
    """Standard return type from tool executor functions.

    Attributes:
        success: Whether the tool executed successfully.
        data: The tool's output data (any JSON-serializable type).
        summary: Human-readable one-liner for chat display.
        error: Error message if success is False.
    """

    success: bool
    data: Any
    summary: str
    error: str = ""


# ---------------------------------------------------------------------------
# Tool Registry -- CUSTOMIZE with your domain-specific tools
# ---------------------------------------------------------------------------
# Below are EXAMPLE tools demonstrating the pattern. Replace these with
# tools relevant to your application domain.

TOOL_DEFS: list[ToolDef] = [
    # ---- Read/Query Tools (auto-approved) --------------------------------
    ToolDef(
        name="search_records",
        description=(
            "Search records by keyword, category, status, or date range. "
            "Returns matching records with relevance scores. "
            "Use this to find specific items in the knowledge base. "
            "Example: search_records(query='configuration guide', category='docs', limit=5). "
            "Returns: list of records with id, title, category, relevance_score."
        ),
        parameters={
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Free-text search query",
                },
                "category": {
                    "type": "string",
                    "description": "Filter by category (e.g., 'docs', 'faq', 'ticket')",
                },
                "status": {
                    "type": "string",
                    "enum": ["active", "archived", "pending"],
                    "description": "Filter by record status",
                },
                "limit": {
                    "type": "integer",
                    "description": "Max results to return (default: 10)",
                    "default": 10,
                },
            },
            "required": [],
        },
        permission="auto",
    ),
    ToolDef(
        name="get_record",
        description=(
            "Get detailed information about a specific record by ID. "
            "Returns the full record with all fields and metadata. "
            "Use search_records first to find the record ID."
        ),
        parameters={
            "type": "object",
            "properties": {
                "record_id": {
                    "type": "string",
                    "description": "The unique record ID",
                },
            },
            "required": ["record_id"],
        },
        permission="auto",
    ),
    ToolDef(
        name="get_analytics",
        description=(
            "Get analytics and statistics for a given time period. "
            "Returns aggregated metrics including counts, rates, and trends. "
            "Example: get_analytics(metric='success_rate', period='last_30_days')."
        ),
        parameters={
            "type": "object",
            "properties": {
                "metric": {
                    "type": "string",
                    "description": "The metric to analyze (e.g., 'success_rate', 'volume', 'response_time')",
                },
                "period": {
                    "type": "string",
                    "enum": ["today", "last_7_days", "last_30_days", "last_90_days", "all_time"],
                    "description": "Time period for the analysis",
                    "default": "last_30_days",
                },
                "group_by": {
                    "type": "string",
                    "description": "Optional grouping dimension (e.g., 'category', 'source', 'day_of_week')",
                },
            },
            "required": ["metric"],
        },
        permission="auto",
    ),
    ToolDef(
        name="list_recent_activity",
        description=(
            "List recent activity/events in reverse chronological order. "
            "Returns a summary of recent actions with timestamps. "
            "Useful for getting an overview of what happened recently."
        ),
        parameters={
            "type": "object",
            "properties": {
                "limit": {
                    "type": "integer",
                    "description": "Number of recent activities to return (default: 10)",
                    "default": 10,
                },
                "activity_type": {
                    "type": "string",
                    "description": "Filter by activity type (optional)",
                },
            },
            "required": [],
        },
        permission="auto",
    ),
    ToolDef(
        name="compare_entities",
        description=(
            "Compare two or more entities side by side on key metrics. "
            "Returns a comparison table with scores and differences. "
            "Example: compare_entities(entity_ids=['id1', 'id2'], dimensions=['quality', 'speed'])."
        ),
        parameters={
            "type": "object",
            "properties": {
                "entity_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "List of entity IDs to compare (2-5)",
                },
                "dimensions": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Dimensions to compare on (optional, defaults to all)",
                },
            },
            "required": ["entity_ids"],
        },
        permission="auto",
    ),

    # ---- Write/Action Tools (require user confirmation) ------------------
    ToolDef(
        name="create_record",
        description=(
            "Create a new record in the system. "
            "Requires title and content at minimum. "
            "Returns the created record with its new ID."
        ),
        parameters={
            "type": "object",
            "properties": {
                "title": {
                    "type": "string",
                    "description": "Title for the new record",
                },
                "content": {
                    "type": "string",
                    "description": "Content/body of the record",
                },
                "category": {
                    "type": "string",
                    "description": "Category to assign",
                },
                "tags": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Tags to apply",
                },
            },
            "required": ["title", "content"],
        },
        permission="confirm",
        confirm_template="Create new record: '{title}'?",
    ),
    ToolDef(
        name="update_record",
        description=(
            "Update an existing record's fields. "
            "Only the specified fields will be changed; others remain unchanged. "
            "Use get_record first to see current values."
        ),
        parameters={
            "type": "object",
            "properties": {
                "record_id": {
                    "type": "string",
                    "description": "The record ID to update",
                },
                "updates": {
                    "type": "object",
                    "description": "Key-value pairs of fields to update",
                },
            },
            "required": ["record_id", "updates"],
        },
        permission="confirm",
        confirm_template="Update record {record_id}?",
    ),
    ToolDef(
        name="send_notification",
        description=(
            "Send a notification to a user or channel. "
            "Supports email, in-app, and webhook channels. "
            "Always explain the notification content before calling this tool."
        ),
        parameters={
            "type": "object",
            "properties": {
                "recipient": {
                    "type": "string",
                    "description": "Recipient identifier (user ID, email, or channel)",
                },
                "subject": {
                    "type": "string",
                    "description": "Notification subject/title",
                },
                "body": {
                    "type": "string",
                    "description": "Notification body content",
                },
                "channel": {
                    "type": "string",
                    "enum": ["email", "in_app", "webhook"],
                    "description": "Delivery channel",
                    "default": "in_app",
                },
            },
            "required": ["recipient", "subject", "body"],
        },
        permission="confirm",
        confirm_template="Send {channel} notification to {recipient}: '{subject}'?",
    ),
    ToolDef(
        name="generate_report",
        description=(
            "Generate a formatted report based on specified parameters. "
            "Returns the report content as structured data. "
            "The report can then be exported or shared."
        ),
        parameters={
            "type": "object",
            "properties": {
                "report_type": {
                    "type": "string",
                    "description": "Type of report (e.g., 'summary', 'detailed', 'comparison')",
                },
                "date_range": {
                    "type": "string",
                    "description": "Date range for the report (e.g., 'last_30_days')",
                },
                "include_charts": {
                    "type": "boolean",
                    "description": "Whether to include chart data",
                    "default": False,
                },
            },
            "required": ["report_type"],
        },
        permission="auto",
    ),
    ToolDef(
        name="execute_action",
        description=(
            "Execute a predefined action/workflow. "
            "This is a generic action executor for domain-specific operations. "
            "Always describe what the action will do before calling."
        ),
        parameters={
            "type": "object",
            "properties": {
                "action_name": {
                    "type": "string",
                    "description": "Name of the action to execute",
                },
                "parameters": {
                    "type": "object",
                    "description": "Action-specific parameters",
                },
            },
            "required": ["action_name"],
        },
        permission="confirm",
        confirm_template="Execute action '{action_name}'?",
    ),
]


# ---------------------------------------------------------------------------
# Registry helpers
# ---------------------------------------------------------------------------

_TOOL_MAP: dict[str, ToolDef] = {t.name: t for t in TOOL_DEFS}


def get_openai_tools() -> list[dict]:
    """Convert tool definitions to OpenAI-compatible tool format.

    This format works with OpenAI, Anthropic (via adapter), Ollama,
    and other providers that support the OpenAI tool calling schema.
    """
    return [
        {
            "type": "function",
            "function": {
                "name": t.name,
                "description": t.description,
                "parameters": t.parameters,
            },
        }
        for t in TOOL_DEFS
    ]


def get_tool_def(name: str) -> ToolDef | None:
    """Look up a tool definition by name."""
    return _TOOL_MAP.get(name)


def register_tool(tool: ToolDef) -> None:
    """Register a new tool at runtime.

    CUSTOMIZE: Use this to dynamically add tools based on user permissions,
    feature flags, or configuration.
    """
    TOOL_DEFS.append(tool)
    _TOOL_MAP[tool.name] = tool
