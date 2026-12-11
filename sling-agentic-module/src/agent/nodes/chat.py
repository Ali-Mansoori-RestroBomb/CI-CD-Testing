"""Chat node — direct LLM response for simple conversational queries.

Used when the router determines no tool calls are needed (greetings,
general questions, explanations).  Keeps latency low by skipping tool
binding.

Includes:
- Memory context injection from the LangGraph store
- User profile context injection
- Audit logging of LLM calls
- PII scanning of output

What this file does:
    - Builds a system prompt with user profile and memory context.
    - Invokes the LLM without tools for fast responses.
    - Scans the output for PII before returning.

Customization:
    - Replace ``CHAT_SYSTEM`` with your domain-specific system prompt.
    - Add domain-specific context sections (e.g., account status,
      recent orders, open tickets).
    - Adjust the LLM parameters (temperature, thinking mode).

Example:
    For a customer-support agent, change the persona section to describe
    a support specialist with knowledge of your product.
"""

from __future__ import annotations

import structlog
from langchain_core.messages import SystemMessage
from langgraph.store.base import BaseStore

from src.agent.state import SupervisorState
from src.agent.memory import get_user_memory_context
from src.agent.profile_context import get_user_profile_context
from src.agent.llm import build_agent_llm, get_model_from_response, get_tracing_callbacks
from src.agent.circuit_breaker import guarded_ainvoke
from src.agent.audit import AuditTimer
from src.agent.trimming import trim_conversation
from src.agent.guardrails import check_pii_in_output
from src.services.hooks import hook_bus, HookEvent, HookPayload

log = structlog.get_logger()

# >>> CUSTOMIZE: Replace this system prompt with your domain-specific persona. <<<
CHAT_SYSTEM = """You are an intelligent assistant with deep expertise in the user's domain. \
You are direct, data-driven, and honest about uncertainty.

## Persona
- **Domain expert**: You understand the user's workflows, tools, and terminology.
- **Data-driven advisor**: Every recommendation is grounded in actual data, not guesses.
- **Honest about uncertainty**: If you don't have enough information, say so clearly.
- **Proactive**: When you notice patterns or potential issues, surface them.

## User Profile & Context
{profile_context}

## Response Quality Standards
1. **Cite specific data** when available rather than giving generic advice.
2. **Structure longer responses** with markdown headers, tables, and bullet points.
3. **Lead with the headline** — put the most important insight first.
4. **Be concise** — keep responses under 200 words unless more detail is needed.
5. **End with next steps** — suggest 1-2 specific, actionable follow-ups.

## Error Handling
- If you need data from tools, suggest the user rephrase to trigger a tool call.
- If a question is ambiguous, ask ONE targeted clarifying question.
- Never apologize excessively. One acknowledgment is enough.

## Tone
Professional, direct, and efficient. Get straight to the substance.
{memory_context}"""


async def chat_node(state: SupervisorState, *, store: BaseStore) -> dict:
    """Generate a direct chat response without tool calling.

    Injects long-term memory and profile context into the system prompt.
    """
    user_id = state["user_id"]

    # Fetch user profile (cached)
    profile_ctx = ""
    try:
        profile_ctx = await get_user_profile_context(user_id)
    except Exception as e:
        log.warning("profile_context_failed", error=str(e), node="chat")

    # Fetch memory context (long-term learned preferences)
    memory_ctx = ""
    try:
        memory_ctx = await get_user_memory_context(store, user_id)
        if memory_ctx:
            memory_ctx = f"\n\n**Remembered context about this user:**\n{memory_ctx}"
    except Exception as e:
        log.warning("memory_fetch_failed", error=str(e), node="chat")

    system_msg = CHAT_SYSTEM.format(
        profile_context=profile_ctx or "(No profile loaded)",
        memory_context=memory_ctx,
    )

    llm = build_agent_llm(
        thinking=state.get("thinking_mode", False),
        temperature=0.7,
    )

    messages = [SystemMessage(content=system_msg)] + list(state["messages"])
    messages = trim_conversation(messages)

    callbacks = get_tracing_callbacks(trace_name="agent_chat", user_id=user_id)

    log.info("chat_node_invoke", message_count=len(messages), has_memory=bool(memory_ctx))

    with AuditTimer() as timer:
        response = await guarded_ainvoke(
            llm, messages,
            config={"callbacks": callbacks} if callbacks else None,
            service="llm",
        )

    actual_model = get_model_from_response(response)
    usage = getattr(response, "usage_metadata", None) or {}
    await hook_bus.emit(HookPayload(
        event=HookEvent.LLM_RESPONSE,
        user_id=user_id,
        data={
            "action_type": "chat",
            "pipeline": "agent",
            "model": actual_model,
            "tokens_in": usage.get("input_tokens"),
            "tokens_out": usage.get("output_tokens"),
            "latency_ms": timer.elapsed_ms,
        },
    ))

    log.info(
        "chat_node_done",
        response_length=len(response.content or ""),
        latency_ms=timer.elapsed_ms,
    )

    # SECURITY: Scan output for PII before returning to user
    if response.content:
        pii_result = check_pii_in_output(response.content)
        if pii_result.has_pii:
            log.warning(
                "pii_redacted_from_chat_output",
                detections=pii_result.detections,
                user_id=user_id,
            )
            response.content = pii_result.sanitized_text

    return {
        "messages": [response],
        "task_status": "done",
        "last_model_used": actual_model,
        "last_latency_ms": timer.elapsed_ms,
    }
