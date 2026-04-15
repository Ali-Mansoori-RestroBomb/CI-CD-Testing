"""Tool node — LLM with bound tools, executes auto-approved tools inline.

For "confirm" permission tools, uses LangGraph ``interrupt()`` to pause
the graph and wait for user approval.  When resumed via
``Command(resume=...)``, the node re-executes and ``interrupt()`` returns
the approval decision.

Includes:
- Memory and knowledge context injection for better tool selection
- Per-action rate limiting and bulk action guards
- Per-tool execution timeout to prevent hanging tools
- Graceful error recovery (one tool failure does NOT abort remaining tools)
- PII scanning of tool results before they reach the LLM

What this file does:
    - Builds a system prompt with user context and tool documentation.
    - Invokes the LLM with tools bound.
    - Executes tool calls with permission checks and approval flow.

Customization:
    - Replace ``TOOL_SYSTEM`` with your domain-specific tool instructions.
    - Adjust ``MAX_TOOL_CALLS_PER_TURN`` and ``_TOOL_EXECUTION_TIMEOUT_S``.
    - Add domain-specific context (e.g., knowledge graph snapshot).

Example:
    For a customer-support agent, the tool system prompt would list
    tools like "search_tickets", "update_ticket", "escalate_ticket", etc.
"""

from __future__ import annotations

import asyncio
import json
import uuid

import structlog
from langchain_core.messages import SystemMessage, ToolMessage
from langgraph.store.base import BaseStore
from langgraph.types import interrupt

from src.agent.state import SupervisorState
from src.agent.tools.registry import get_all_tools, get_tool_permission
from src.agent.memory import get_user_memory_context
from src.agent.profile_context import get_user_profile_context
from src.agent.llm import build_agent_llm, get_model_from_response, get_tracing_callbacks
from src.agent.circuit_breaker import guarded_ainvoke
from src.agent.audit import AuditTimer
from src.agent.trimming import trim_conversation
from src.agent.guardrails import (
    check_action_rate_limit,
    check_conversation_depth,
    check_pii_in_output,
    increment_conversation_depth,
    is_bulk_action,
)
from src.agent.tools.result_budget import truncate_tool_result
from src.agent.risk_scorer import score_risk, RiskLevel, MEDIUM_AUTO_APPROVE_TIMEOUT_S
from src.services.hooks import hook_bus, HookEvent, HookPayload
from src.agent.tools.parallel_executor import (
    ToolCallRequest,
    execute_tool_batch,
)

log = structlog.get_logger()

MAX_TOOL_CALLS_PER_TURN = 5
# Per-tool execution timeout in seconds
_TOOL_EXECUTION_TIMEOUT_S = 30

# >>> CUSTOMIZE: Replace this system prompt with your domain-specific tool instructions. <<<
TOOL_SYSTEM = """You are an intelligent assistant with access to tools for managing data, \
executing actions, and retrieving information.

## User Profile
{profile_context}

## Tool Usage Rules
1. ALWAYS use tools to answer data questions — never guess or fabricate data.
2. Be precise with tool arguments. Use exact IDs when referencing specific records.
3. For searches, start broad then narrow down based on results.
4. Summarize tool results clearly — highlight counts, key findings, and actionable insights.
5. If a tool returns an error, explain what went wrong and suggest alternatives.
6. Write-action tools require user approval — the system handles this via interrupt. \
Do not ask the user to confirm separately.
7. When multiple tools are needed, call them one at a time in logical order.

## Permission Tiers
- **Read tools** (search_*, get_*, list_*, analyze_*): Execute immediately.
- **Confirm tools** (create_*, update_*, approve_*, execute_*): Require user approval.
- **Bulk tools** (batch_*, bulk_*): Require explicit consent with stricter rate limits.

## Response Quality
- Never fabricate data points, IDs, or statistics.
- Distinguish between "no results found" and "error".
- When presenting numerical data, include time range and filters applied.
- After tool execution, suggest 1-2 relevant follow-up actions.
{memory_context}"""


async def tool_node(state: SupervisorState, *, store: BaseStore) -> dict:
    """Call LLM with tools bound, execute auto-approved tools.

    Uses ``interrupt()`` for confirm-permission tools to pause the graph
    until the user approves or denies the action.
    """
    user_id = state["user_id"]

    # SECURITY: Conversation depth guard
    thread_id = state.get("thread_id", "default")
    if not check_conversation_depth(user_id, thread_id):
        from langchain_core.messages import AIMessage
        return {
            "messages": [AIMessage(
                content="I've reached the maximum number of tool calls for this "
                        "conversation. Let me summarize what I've found so far. "
                        "Please start a new conversation if you need further analysis."
            )],
            "task_status": "done",
        }
    increment_conversation_depth(user_id, thread_id)

    all_tools = get_all_tools(user_id)
    tool_map = {t.name: t for t in all_tools}

    # Fetch user profile (cached)
    profile_ctx = ""
    try:
        profile_ctx = await get_user_profile_context(user_id)
    except Exception as e:
        log.warning("profile_context_failed", error=str(e), node="tools")

    # Fetch memory context
    memory_ctx = ""
    try:
        memory_ctx = await get_user_memory_context(store, user_id)
        if memory_ctx:
            memory_ctx = f"\n\n**Remembered context about this user:**\n{memory_ctx}"
    except Exception as e:
        log.warning("memory_fetch_failed", error=str(e), node="tools")

    system_msg = TOOL_SYSTEM.format(
        profile_context=profile_ctx or "(No profile loaded)",
        memory_context=memory_ctx,
    )

    llm_with_tools = build_agent_llm(
        thinking=state.get("thinking_mode", False),
        temperature=0.3,
        with_tools=all_tools,
    )

    messages = [SystemMessage(content=system_msg)] + list(state["messages"])
    messages = trim_conversation(messages)

    callbacks = get_tracing_callbacks(trace_name="agent_tools", user_id=user_id)

    log.info("tool_node_invoke", message_count=len(messages), tools=len(all_tools))

    with AuditTimer() as llm_timer:
        response = await guarded_ainvoke(
            llm_with_tools, messages,
            config={"callbacks": callbacks} if callbacks else None,
            service="llm",
        )

    actual_model = get_model_from_response(response)
    usage = getattr(response, "usage_metadata", None) or {}
    await hook_bus.emit(HookPayload(
        event=HookEvent.LLM_RESPONSE,
        user_id=user_id,
        data={
            "action_type": "tool_selection",
            "pipeline": "agent",
            "model": actual_model,
            "tokens_in": usage.get("input_tokens"),
            "tokens_out": usage.get("output_tokens"),
            "latency_ms": llm_timer.elapsed_ms,
        },
    ))

    new_messages = [response]

    if not response.tool_calls:
        log.info("tool_node_no_calls", has_content=bool(response.content))
        return {"messages": new_messages, "task_status": "done"}

    # ── Build batch requests with rate-limit and permission pre-checks ──
    batch_requests: list[ToolCallRequest] = []
    for tc in response.tool_calls[:MAX_TOOL_CALLS_PER_TURN]:
        tool_name = tc["name"]
        tool_args = tc["args"]
        tc_id = tc.get("id", str(uuid.uuid4()))

        log.info("tool_call", tool=tool_name, args=tool_args)

        # Per-action rate limit check
        if not check_action_rate_limit(user_id, tool_name):
            new_messages.append(ToolMessage(
                content=json.dumps({
                    "error": f"Rate limit exceeded for {tool_name}. "
                             "Please wait before retrying.",
                    "success": False,
                    "rate_limited": True,
                }),
                tool_call_id=tc_id,
            ))
            continue

        permission = get_tool_permission(tool_name)
        if is_bulk_action(tool_name):
            permission = "confirm"

        batch_requests.append(ToolCallRequest(
            name=tool_name, args=tool_args, tc_id=tc_id, permission=permission,
        ))

    # Append limit-exceeded messages for any excess tool calls
    for tc in response.tool_calls[MAX_TOOL_CALLS_PER_TURN:]:
        tc_id = tc.get("id", str(uuid.uuid4()))
        new_messages.append(ToolMessage(
            content=json.dumps({
                "error": f"Tool call limit reached ({MAX_TOOL_CALLS_PER_TURN} per turn). "
                         "Please continue in the next message.",
                "success": False,
            }),
            tool_call_id=tc_id,
        ))
        log.warning("tool_call_limit_reached", limit=MAX_TOOL_CALLS_PER_TURN)

    # ── Execute batch (auto tools run in parallel) ──
    batch_results = await execute_tool_batch(
        batch_requests, tool_map, user_id,
        timeout_s=_TOOL_EXECUTION_TIMEOUT_S,
    )

    # ── Process results: handle confirm tools via interrupt() ──
    for br in batch_results:
        if br.needs_approval:
            # This tool needs user confirmation — use LangGraph interrupt
            approval_id = str(uuid.uuid4())
            is_bulk = is_bulk_action(br.tool_name)
            tool_args = json.loads(br.content)
            risk = score_risk(br.tool_name, tool_args)
            interrupt_payload: dict = {
                "id": approval_id,
                "tool": br.tool_name,
                "args": tool_args,
                "tool_call_id": br.tc_id,
                "risk_level": risk.value,
            }
            if is_bulk:
                interrupt_payload["bulk_action"] = True
                interrupt_payload["warning"] = "This is a bulk operation that affects multiple records."
            if risk == RiskLevel.MEDIUM:
                interrupt_payload["auto_approve_timeout_s"] = MEDIUM_AUTO_APPROVE_TIMEOUT_S
            decision = interrupt(interrupt_payload)

            if decision.get("approved"):
                log.info("tool_approved", tool=br.tool_name, approval_id=approval_id)
                tool_fn = tool_map.get(br.tool_name)
                if tool_fn:
                    with AuditTimer() as tool_timer:
                        try:
                            result = await asyncio.wait_for(
                                tool_fn.ainvoke(json.loads(br.content)),
                                timeout=_TOOL_EXECUTION_TIMEOUT_S,
                            )
                            new_messages.append(ToolMessage(
                                content=truncate_tool_result(str(result)),
                                tool_call_id=br.tc_id,
                            ))
                        except Exception as e:
                            log.error("tool_error_after_approval", tool=br.tool_name, error=str(e))
                            new_messages.append(ToolMessage(
                                content=json.dumps({"error": f"Tool {br.tool_name} encountered an error", "success": False}),
                                tool_call_id=br.tc_id,
                            ))
                else:
                    new_messages.append(ToolMessage(
                        content=json.dumps({"error": f"Unknown tool: {br.tool_name}"}),
                        tool_call_id=br.tc_id,
                    ))
            else:
                log.info("tool_denied", tool=br.tool_name)
                new_messages.append(ToolMessage(
                    content=json.dumps({
                        "denied": True,
                        "message": f"User denied {br.tool_name}. Do not retry this action.",
                    }),
                    tool_call_id=br.tc_id,
                ))
        else:
            # Auto tool already executed — add result as ToolMessage
            new_messages.append(ToolMessage(
                content=br.content, tool_call_id=br.tc_id,
            ))

    # SECURITY: Scan all tool results for PII before they reach the LLM
    sanitized_messages = []
    for msg in new_messages:
        if isinstance(msg, ToolMessage) and isinstance(msg.content, str):
            pii_result = check_pii_in_output(msg.content)
            if pii_result.has_pii:
                log.warning(
                    "pii_redacted_from_tool_result",
                    tool_call_id=getattr(msg, "tool_call_id", ""),
                    detections=pii_result.detections,
                )
                sanitized_messages.append(ToolMessage(
                    content=pii_result.sanitized_text,
                    tool_call_id=msg.tool_call_id,
                ))
            else:
                sanitized_messages.append(msg)
        else:
            sanitized_messages.append(msg)

    error_count = sum(
        1 for m in sanitized_messages
        if hasattr(m, "content") and isinstance(m.content, str)
        and '"success": false' in m.content.lower()
    )
    return {
        "messages": sanitized_messages,
        "task_status": "done" if error_count == 0 else "partial",
        **({"error_count": error_count} if error_count else {}),
    }
