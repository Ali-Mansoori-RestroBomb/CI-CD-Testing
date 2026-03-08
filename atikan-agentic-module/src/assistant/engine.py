"""AssistantEngine -- agentic loop with tool calling and SSE streaming.

PURPOSE:
    Provides a complete, production-ready agentic loop that:
    1. Loads conversation history + system prompt
    2. Calls an LLM with tools (OpenAI-compatible format)
    3. If tool_call -> execute (auto or with permission gate) -> feed result -> loop
    4. If text response -> stream tokens to client
    5. Persists all messages and generates audit logs

    This is a standalone alternative to LangGraph for simpler agentic patterns.
    It handles the full lifecycle: history management, tool dispatch, permission
    gates, rate limiting, input/output validation, and observability.

ARCHITECTURE:
    - SSE streaming: Events are yielded as SSEEvent objects for real-time UI
    - Permission gates: Tools can be "auto" (execute immediately) or "confirm"
      (require user approval before execution)
    - Tool dispatch: Tools are looked up from a registry and executed via
      async executor functions
    - Circuit: Max tool rounds prevent infinite loops
    - Audit: Every interaction is logged for observability

CUSTOMIZATION POINTS:
    - LLM provider: Replace _call_llm with your provider (OpenAI, Anthropic, Ollama, etc.)
    - Message persistence: Replace _persist_message / _load_history with your DB
    - Thread management: Replace get_or_create_thread with your threading model
    - Rate limiting: Replace _check_rate_limit with your rate limiter
    - Input/output validation: Replace _validate_input / _validate_output
    - Audit logging: Replace _create_audit_log with your audit system
    - System prompt: Configure via ASSISTANT_SYSTEM in prompts.py

EXAMPLE DIRECTIONS:
    - Customer support bot: Add tool permission for refund actions, integrate with ticketing
    - Code assistant: Add tools for file read/write, test execution, git operations
    - Data analyst: Add tools for SQL queries, chart generation, report building
    - Sales assistant: Add tools for CRM lookup, email drafting, meeting scheduling
"""
from __future__ import annotations

import asyncio
import json
import time
import uuid
from collections.abc import AsyncGenerator
from dataclasses import dataclass
from typing import Any, Protocol

import structlog

from src.assistant.executors import EXECUTORS
from src.assistant.prompts import ASSISTANT_SYSTEM
from src.assistant.tools import get_openai_tools, get_tool_def

log = structlog.get_logger()


# ---------------------------------------------------------------------------
# Protocols -- define interfaces for pluggable dependencies
# ---------------------------------------------------------------------------

class LLMProviderProtocol(Protocol):
    """Protocol for LLM providers. Implement for your backend.

    CUSTOMIZE: Implement this with OpenAI, Anthropic, Ollama, or any
    LLM provider that supports tool calling.
    """

    async def chat(
        self,
        messages: list[dict],
        tools: list[dict] | None = None,
        **kwargs: Any,
    ) -> dict:
        """Send messages to the LLM and return the response.

        Expected response format:
            {
                "message": {
                    "content": str | None,
                    "tool_calls": list[dict] | None,
                },
                "usage": {"prompt_tokens": int, "completion_tokens": int},
            }
        """
        ...


class MessageStoreProtocol(Protocol):
    """Protocol for conversation message persistence.

    CUSTOMIZE: Implement with your database (PostgreSQL, MongoDB, Redis, etc.).
    """

    async def get_or_create_thread(
        self, thread_id: str | None, user_id: uuid.UUID
    ) -> Any: ...

    async def load_history(self, thread: Any, max_messages: int) -> list[dict]: ...

    async def persist_message(self, thread: Any, **kwargs: Any) -> Any: ...

    async def update_thread(self, thread: Any, **kwargs: Any) -> None: ...

    async def commit(self) -> None: ...


class RateLimiterProtocol(Protocol):
    """Protocol for rate limiting."""

    def check(self, key: str) -> bool: ...
    def record(self, key: str) -> None: ...


class GuardrailsProtocol(Protocol):
    """Protocol for input/output validation."""

    def validate_input(self, text: str) -> tuple[bool, str, list[str]]:
        """Returns (passed, sanitized_text, issues)."""
        ...

    def validate_output(self, text: str) -> str:
        """Returns sanitized output text."""
        ...


# ---------------------------------------------------------------------------
# SSE Event
# ---------------------------------------------------------------------------

@dataclass
class SSEEvent:
    """A single SSE event to stream to the client.

    Event types:
        - token: Streaming text token
        - tool_call: Tool invocation started
        - tool_result: Tool execution completed
        - action_request: Tool requires user approval
        - awaiting_approval: Engine paused, waiting for user decision
        - thinking: Model is reasoning (for models that support it)
        - error: An error occurred
        - done: Conversation turn complete
    """

    event: str
    data: dict


# ---------------------------------------------------------------------------
# Default implementations (override via dependency injection)
# ---------------------------------------------------------------------------

class _DefaultRateLimiter:
    """No-op rate limiter. Replace with your implementation."""

    def check(self, key: str) -> bool:
        return True

    def record(self, key: str) -> None:
        pass


class _DefaultGuardrails:
    """Pass-through guardrails. Replace with your implementation."""

    def validate_input(self, text: str) -> tuple[bool, str, list[str]]:
        return True, text, []

    def validate_output(self, text: str) -> str:
        return text


# ---------------------------------------------------------------------------
# Engine
# ---------------------------------------------------------------------------

class AssistantEngine:
    """Runs the agentic loop for one user message.

    USAGE:
        ```python
        engine = AssistantEngine(
            llm_provider=my_llm,
            message_store=my_store,
            user_id=user_id,
        )
        async for event in engine.chat(thread_id, user_message):
            send_sse(event.event, event.data)
        await engine.close()
        ```

    CUSTOMIZE: Inject your own LLM provider, message store, rate limiter,
    and guardrails via the constructor.
    """

    def __init__(
        self,
        llm_provider: LLMProviderProtocol | None = None,
        message_store: MessageStoreProtocol | None = None,
        user_id: uuid.UUID = uuid.UUID(int=0),
        rate_limiter: RateLimiterProtocol | None = None,
        guardrails: GuardrailsProtocol | None = None,
        max_tool_rounds: int = 8,
        max_history_messages: int = 50,
        max_response_tokens: int = 2048,
        system_prompt_template: str = ASSISTANT_SYSTEM,
    ):
        self._llm = llm_provider
        self._store = message_store
        self._user_id = user_id
        self._rate_limiter = rate_limiter or _DefaultRateLimiter()
        self._guardrails = guardrails or _DefaultGuardrails()
        self._pending_actions: dict[str, dict] = {}
        self._max_tool_rounds = max_tool_rounds
        self._max_history_messages = max_history_messages
        self._max_response_tokens = max_response_tokens
        self._system_prompt_template = system_prompt_template

    async def _call_llm(self, messages: list[dict], tools: list[dict] | None = None) -> dict:
        """Call the LLM provider.

        CUSTOMIZE: Override this method if your LLM provider has a
        non-standard API or requires special request formatting.

        The default implementation delegates to self._llm.chat().
        If no LLM provider is configured, raises RuntimeError.
        """
        if self._llm is None:
            raise RuntimeError(
                "No LLM provider configured. Pass llm_provider to AssistantEngine."
            )
        return await self._llm.chat(messages, tools=tools)

    def _build_system_prompt(self, page_context: str = "") -> str:
        """Build the system prompt from the template.

        CUSTOMIZE: Override to inject domain-specific context (user profile,
        entity data, feature flags, etc.) into the system prompt.
        """
        return self._system_prompt_template.format(
            page_context=page_context or "unknown",
        )

    async def chat(
        self,
        thread_id: str | None,
        user_message: str,
        page_context: str = "",
    ) -> AsyncGenerator[SSEEvent, None]:
        """Main entry point -- yields SSE events for streaming.

        This is the core agentic loop:
        1. Validate input
        2. Load/create thread and history
        3. Build system prompt + messages
        4. Loop: call LLM -> handle tool calls or text response
        5. Persist messages and audit log
        6. Yield done event

        CUSTOMIZE: Add pre/post processing hooks, custom context injection,
        or additional event types.
        """

        # Rate limit check
        if not self._rate_limiter.check(str(self._user_id)):
            yield SSEEvent("error", {"message": "Rate limit exceeded. Please wait."})
            return

        # Validate input
        passed, sanitized_text, issues = self._guardrails.validate_input(user_message)
        if not passed:
            yield SSEEvent("error", {"message": f"Input blocked: {', '.join(issues)}"})
            return

        # Thread management
        thread = None
        if self._store:
            thread = await self._store.get_or_create_thread(thread_id, self._user_id)
            await self._store.persist_message(thread, role="user", content=sanitized_text)

        # Build messages
        system_prompt = self._build_system_prompt(page_context)
        history = []
        if self._store and thread:
            history = await self._store.load_history(thread, self._max_history_messages)

        messages = [
            {"role": "system", "content": system_prompt},
            *history,
        ]

        # If no history loaded, add the current message
        if not history:
            messages.append({"role": "user", "content": sanitized_text})

        tools = get_openai_tools()
        total_tokens_in = 0
        total_tokens_out = 0
        start_time = time.monotonic()
        final_text = ""

        # ---- Agentic loop ------------------------------------------------
        for round_num in range(self._max_tool_rounds):
            self._rate_limiter.record(str(self._user_id))

            resp = await self._call_llm(
                messages,
                tools=tools if round_num < self._max_tool_rounds - 1 else None,
            )

            msg = resp.get("message", {})
            usage = resp.get("usage", {})
            total_tokens_in += usage.get("prompt_tokens", 0)
            total_tokens_out += usage.get("completion_tokens", 0)

            # Handle tool calls
            tool_calls = msg.get("tool_calls", [])
            if tool_calls:
                for tc in tool_calls:
                    fn = tc.get("function", {})
                    tool_name = fn.get("name", "")
                    tool_args = fn.get("arguments", {})
                    if isinstance(tool_args, str):
                        try:
                            tool_args = json.loads(tool_args)
                        except json.JSONDecodeError:
                            tool_args = {}

                    tool_def = get_tool_def(tool_name)
                    if not tool_def:
                        yield SSEEvent("error", {"message": f"Unknown tool: {tool_name}"})
                        continue

                    tc_id = str(uuid.uuid4())
                    yield SSEEvent("tool_call", {"id": tc_id, "tool": tool_name, "args": tool_args})

                    # Permission gate for write/destructive tools
                    if tool_def.permission == "confirm":
                        action_id = str(uuid.uuid4())
                        desc = tool_def.confirm_template
                        for k, v in tool_args.items():
                            desc = desc.replace(f"{{{k}}}", str(v))

                        self._pending_actions[action_id] = {
                            "tool_name": tool_name,
                            "tool_args": tool_args,
                            "tool_call_id": tc_id,
                        }

                        yield SSEEvent("action_request", {
                            "id": action_id,
                            "tool": tool_name,
                            "args": tool_args,
                            "description": desc,
                        })

                        if self._store and thread:
                            await self._store.persist_message(
                                thread, role="action_request",
                                content=desc, tool_name=tool_name, tool_args=tool_args,
                            )

                        yield SSEEvent("awaiting_approval", {
                            "action_id": action_id,
                            "thread_id": str(getattr(thread, "id", "")),
                        })

                        if self._store:
                            await self._store.commit()
                        return

                    # Auto-approved tool -- execute immediately
                    executor = EXECUTORS.get(tool_name)
                    if not executor:
                        yield SSEEvent("error", {"message": f"No executor for tool: {tool_name}"})
                        continue

                    result = await executor(tool_args, self._user_id, None)

                    yield SSEEvent("tool_result", {
                        "id": tc_id,
                        "tool": tool_name,
                        "summary": result.summary,
                        "data": result.data,
                    })

                    # Persist tool interaction
                    if self._store and thread:
                        await self._store.persist_message(
                            thread, role="tool_call",
                            tool_name=tool_name, tool_args=tool_args,
                        )
                        await self._store.persist_message(
                            thread, role="tool_result",
                            content=result.summary, tool_name=tool_name,
                            tool_result_data=result.data,
                        )

                    # Add to messages for next round (truncate large results)
                    tool_content = json.dumps({"summary": result.summary, "data": result.data})
                    if len(tool_content) > 4000:
                        tool_content = json.dumps({
                            "summary": result.summary,
                            "note": f"Data truncated ({len(tool_content)} chars).",
                            "count": len(result.data) if isinstance(result.data, list) else 1,
                        })

                    messages.append({
                        "role": "assistant",
                        "content": "",
                        "tool_calls": [tc],
                    })
                    messages.append({
                        "role": "tool",
                        "content": tool_content,
                    })

                continue  # Next agentic loop iteration

            # Text response -- final answer
            final_text = msg.get("content", "") or ""
            if final_text:
                final_text = self._guardrails.validate_output(final_text)
                yield SSEEvent("token", {"text": final_text})

                if self._store and thread:
                    await self._store.persist_message(
                        thread, role="assistant", content=final_text,
                        tokens_in=total_tokens_in, tokens_out=total_tokens_out,
                        latency_ms=int((time.monotonic() - start_time) * 1000),
                    )

            break  # Exit agentic loop

        # Finalize
        latency = int((time.monotonic() - start_time) * 1000)

        if self._store:
            try:
                await self._store.commit()
            except Exception as e:
                log.warning("commit_failed", error=str(e))

        yield SSEEvent("done", {
            "thread_id": str(getattr(thread, "id", "")),
            "tokens_in": total_tokens_in,
            "tokens_out": total_tokens_out,
            "latency_ms": latency,
        })

    async def approve_action(
        self, action_id: str, thread_id: str
    ) -> AsyncGenerator[SSEEvent, None]:
        """Execute a previously requested action after user approval.

        Called when the user confirms a permission-gated tool action.
        """
        action = self._pending_actions.pop(action_id, None)
        if not action:
            yield SSEEvent("error", {"message": "Action not found or already processed"})
            return

        executor = EXECUTORS.get(action["tool_name"])
        if not executor:
            yield SSEEvent("error", {"message": f"No executor for tool: {action['tool_name']}"})
            return

        result = await executor(action["tool_args"], self._user_id, None)

        if self._store:
            thread = await self._store.get_or_create_thread(thread_id, self._user_id)
            await self._store.persist_message(
                thread, role="action_response", content="approved",
                tool_name=action["tool_name"],
            )
            await self._store.persist_message(
                thread, role="tool_result", content=result.summary,
                tool_name=action["tool_name"], tool_result_data=result.data,
            )

        yield SSEEvent("tool_result", {
            "tool": action["tool_name"],
            "summary": result.summary,
            "data": result.data,
        })

        if self._store:
            await self._store.commit()

        yield SSEEvent("done", {"thread_id": thread_id, "action_completed": True})

    async def close(self) -> None:
        """Clean up resources."""
        pass
