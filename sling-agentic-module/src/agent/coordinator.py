"""Multi-agent coordinator — splits multi-domain questions into parallel sub-queries.

When the classifier detects a question spanning 2+ domains (e.g., "How are
orders and reviews this week?"), the coordinator:

1. Splits the question into domain-specific sub-tasks
2. Runs sub-tasks in parallel via asyncio.gather()
3. Synthesizes results into a single coherent response
4. Streams SSE events as each domain completes

Usage::

    from src.agent.coordinator import detect_multi_domain, coordinate

    tasks = detect_multi_domain(classification)
    if tasks:
        async for event in coordinate(tasks, restaurant_id, ...):
            yield event
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator
from dataclasses import dataclass
from typing import Any

import structlog
from langchain_anthropic import ChatAnthropic
from langchain_core.messages import SystemMessage
from sse_starlette.event import ServerSentEvent

from src.config.settings import settings
from src.orchestrator.ask import sse_event

log = structlog.get_logger()

# Domains and their associated intents
DOMAIN_INTENTS: dict[str, list[str]] = {
    "orders": ["revenue", "orders", "sales", "top_items", "category"],
    "reviews": ["reviews", "ratings", "feedback", "sentiment"],
    "customers": ["customers", "churn", "retention", "repeat"],
    "operations": ["kitchen", "prep", "staff", "complaints", "inventory"],
    "menu": ["menu", "pricing", "items", "performance"],
}

# Keywords that indicate multi-domain questions
MULTI_DOMAIN_SIGNALS = [
    " and ",
    " vs ",
    " versus ",
    " compared to ",
    " along with ",
    " as well as ",
    " plus ",
]


@dataclass
class DomainTask:
    """A single domain-specific sub-query."""

    domain: str
    sub_question: str
    intent: str


def detect_multi_domain(
    classification: dict[str, Any],
    question: str = "",
) -> list[DomainTask] | None:
    """Detect if a question spans multiple domains.

    Returns a list of DomainTasks if multi-domain, None otherwise.
    """
    # Check if classifier flagged it
    if classification.get("complexity") == "multi_domain":
        return _split_by_classification(classification, question)

    # Heuristic: check for multi-domain signals in the question
    q_lower = question.lower()
    if not any(signal in q_lower for signal in MULTI_DOMAIN_SIGNALS):
        return None

    # Check which domains are mentioned
    matched_domains: list[str] = []
    for domain, keywords in DOMAIN_INTENTS.items():
        if any(kw in q_lower for kw in keywords):
            matched_domains.append(domain)

    if len(matched_domains) < 2:
        return None

    # Build sub-tasks
    tasks: list[DomainTask] = []
    for domain in matched_domains:
        sub_q = _extract_sub_question(question, domain)
        tasks.append(DomainTask(
            domain=domain,
            sub_question=sub_q,
            intent=classification.get("intent", "unknown"),
        ))

    return tasks


def _split_by_classification(
    classification: dict[str, Any],
    question: str,
) -> list[DomainTask]:
    """Split based on classifier's domain hints."""
    domains = classification.get("domains", [])
    if not domains:
        return []

    tasks: list[DomainTask] = []
    for domain in domains[:3]:  # Cap at 3 parallel domains
        tasks.append(DomainTask(
            domain=domain,
            sub_question=f"Focus on {domain}: {question}",
            intent=classification.get("intent", "unknown"),
        ))
    return tasks


def _extract_sub_question(question: str, domain: str) -> str:
    """Extract a domain-focused sub-question from the original."""
    return f"Regarding {domain}: {question}"


async def _run_sub_query(
    task: DomainTask,
    restaurant_id: str,
    restaurant_name: str,
    segment: str,
    classification: dict[str, Any],
) -> dict[str, Any]:
    """Run a single domain sub-query and return the result."""
    from src.orchestrator.ask import ask_tier1

    result_parts: list[str] = []
    escalate_ref: dict = {"escalate": False}

    sub_classification = {
        **classification,
        "intent": task.intent,
        "complexity": "simple",  # Each sub-task is simple
    }

    async for event in ask_tier1(
        restaurant_id=restaurant_id,
        question=task.sub_question,
        classification=sub_classification,
        restaurant_name=restaurant_name,
        segment=segment,
        escalate_ref=escalate_ref,
    ):
        # Collect token events
        if hasattr(event, "event") and event.event == "token":
            try:
                data = json.loads(event.data) if isinstance(event.data, str) else event.data
                result_parts.append(data.get("text", ""))
            except (json.JSONDecodeError, TypeError):
                pass

    return {
        "domain": task.domain,
        "result": "".join(result_parts),
        "escalated": escalate_ref.get("escalate", False),
    }


async def coordinate(
    tasks: list[DomainTask],
    restaurant_id: str,
    question: str,
    restaurant_name: str = "Restaurant",
    segment: str = "restro",
    classification: dict[str, Any] | None = None,
) -> AsyncGenerator[ServerSentEvent, None]:
    """Run multi-domain sub-queries in parallel and synthesize."""
    cls = classification or {}

    yield sse_event("status", {
        "type": "thinking",
        "message": f"Analyzing {len(tasks)} areas: {', '.join(t.domain for t in tasks)}...",
    })

    # Run all sub-queries in parallel
    coros = [
        _run_sub_query(task, restaurant_id, restaurant_name, segment, cls)
        for task in tasks
    ]

    results = await asyncio.gather(*coros, return_exceptions=True)

    # Emit status as each completes
    domain_results: list[dict] = []
    for r in results:
        if isinstance(r, Exception):
            log.warning("coordinator_sub_query_error", error=str(r))
            continue
        domain_results.append(r)
        yield sse_event("status", {
            "type": "domain_complete",
            "message": f"Completed: {r['domain']}",
            "domain": r["domain"],
        })

    if not domain_results:
        yield sse_event("token", {"text": "I couldn't analyze any of the requested areas. Please try again."})
        yield sse_event("done", {"total_tokens": 0, "tools_used": [], "follow_ups": []})
        return

    # Synthesize results via Sonnet
    yield sse_event("status", {"type": "thinking", "message": "Synthesizing insights..."})

    synthesis = await _synthesize(question, domain_results)

    # Stream the synthesized response
    chunk_size = 20
    for i in range(0, len(synthesis), chunk_size):
        yield sse_event("token", {"text": synthesis[i:i + chunk_size]})

    follow_ups = [
        f"Tell me more about {dr['domain']}" for dr in domain_results[:2]
    ]
    yield sse_event("done", {
        "total_tokens": 0,
        "tools_used": [],
        "follow_ups": follow_ups,
        "domains_analyzed": [dr["domain"] for dr in domain_results],
    })


async def _synthesize(question: str, domain_results: list[dict]) -> str:
    """Synthesize multi-domain results into a coherent response."""
    if not settings.anthropic_api_key:
        # Fallback: concatenate results
        parts = []
        for dr in domain_results:
            parts.append(f"**{dr['domain'].title()}:**\n{dr['result']}")
        return "\n\n".join(parts)

    domain_summaries = "\n\n".join(
        f"## {dr['domain'].title()}\n{dr['result']}"
        for dr in domain_results
    )

    try:
        model = ChatAnthropic(
            model=settings.smart_model,
            api_key=settings.anthropic_api_key,
            max_tokens=600,
        )
        resp = await model.ainvoke([
            SystemMessage(
                content="You are a restaurant analytics assistant. Synthesize the following "
                "domain-specific analyses into a single coherent response. "
                "Cross-reference insights across domains where relevant. "
                "Be concise and highlight the most actionable findings."
            ),
            SystemMessage(
                content=f"Original question: {question}\n\n"
                f"Domain analyses:\n{domain_summaries}"
            ),
        ])
        return resp.content if isinstance(resp.content, str) else str(resp.content)
    except Exception as e:
        log.warning("coordinator_synthesis_failed", error=str(e))
        # Fallback
        parts = []
        for dr in domain_results:
            parts.append(f"**{dr['domain'].title()}:**\n{dr['result']}")
        return "\n\n".join(parts)
