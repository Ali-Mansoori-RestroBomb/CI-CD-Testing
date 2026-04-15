"""Memory pruning (Dream) — consolidate and prune long-term memory.

Triggered by the SESSION_END hook when enough sessions have accumulated.
Runs asynchronously in the background to avoid blocking the response.

Cycle:
1. Orient  — check if dreaming is needed (24h+ since last, 5+ sessions)
2. Gather  — fetch all memory entries for the restaurant
3. Consolidate — summarize similar/redundant entries via Haiku
4. Prune   — enforce per-restaurant limits (200 entries, 25KB)

Usage::

    from src.agent.dream import should_dream, dream

    if await should_dream(store, restaurant_id):
        asyncio.create_task(dream(store, restaurant_id))
"""

from __future__ import annotations

import time

import structlog
from langgraph.store.base import BaseStore

from src.agent.memory import (
    ns_preferences,
    ns_decisions,
    ns_context,
    ns_outcomes,
    ns_review_patterns,
)

log = structlog.get_logger()

MAX_ENTRIES_PER_RESTAURANT = 200
MAX_BYTES_PER_RESTAURANT = 25_000
DREAM_COOLDOWN_S = 86400  # 24 hours
MIN_SESSIONS_BEFORE_DREAM = 5

# Namespace for dream state tracking
def ns_dream_state(restaurant_id: str) -> tuple[str, ...]:
    return ("user", restaurant_id, "dream_state")


async def should_dream(store: BaseStore, restaurant_id: str) -> bool:
    """Check if memory pruning should run for this restaurant."""
    try:
        items = await store.asearch(ns_dream_state(restaurant_id), limit=1)
        if items:
            last_dream = items[0].value.get("last_dream_at", 0)
            if time.time() - last_dream < DREAM_COOLDOWN_S:
                return False
            session_count = items[0].value.get("sessions_since_dream", 0)
            return session_count >= MIN_SESSIONS_BEFORE_DREAM

        # No dream state yet — check if there's enough memory to warrant dreaming
        all_namespaces = [
            ns_preferences(restaurant_id),
            ns_decisions(restaurant_id),
            ns_context(restaurant_id),
            ns_outcomes(restaurant_id),
            ns_review_patterns(restaurant_id),
        ]
        total = 0
        for ns in all_namespaces:
            entries = await store.asearch(ns, limit=1)
            total += len(entries)
        return total > 0

    except Exception as e:
        log.warning("should_dream_check_failed", error=str(e))
        return False


async def _increment_session_count(store: BaseStore, restaurant_id: str) -> None:
    """Increment the session counter (called on every SESSION_END)."""
    try:
        items = await store.asearch(ns_dream_state(restaurant_id), limit=1)
        if items:
            state = items[0].value
            state["sessions_since_dream"] = state.get("sessions_since_dream", 0) + 1
        else:
            state = {"sessions_since_dream": 1, "last_dream_at": 0}

        await store.aput(ns_dream_state(restaurant_id), "state", state)
    except Exception as e:
        log.warning("dream_increment_failed", error=str(e))


async def dream(store: BaseStore, restaurant_id: str) -> dict:
    """Run the full dream cycle: gather → consolidate → prune.

    Returns summary of actions taken.
    """
    log.info("dream_start", restaurant_id=restaurant_id)
    start = time.time()

    all_namespaces = [
        ns_preferences(restaurant_id),
        ns_decisions(restaurant_id),
        ns_context(restaurant_id),
        ns_outcomes(restaurant_id),
        ns_review_patterns(restaurant_id),
    ]

    # ── Gather: collect all entries ──
    all_entries: list[tuple[tuple[str, ...], str, dict]] = []
    total_bytes = 0
    for ns in all_namespaces:
        items = await store.asearch(ns, limit=300)
        for item in items:
            entry_bytes = len(str(item.value))
            total_bytes += entry_bytes
            all_entries.append((ns, item.key, item.value))

    log.info("dream_gathered", entries=len(all_entries), bytes=total_bytes)

    pruned_count = 0

    # ── Prune: enforce limits ──
    if len(all_entries) > MAX_ENTRIES_PER_RESTAURANT:
        # Sort by recency (outcomes and decisions have recorded_at)
        def _sort_key(entry: tuple) -> float:
            val = entry[2]
            if isinstance(val, dict):
                rat = val.get("recorded_at", "")
                if rat:
                    return 0  # keep items with timestamps (sort later)
            return 1  # no timestamp, prune first

        all_entries.sort(key=_sort_key, reverse=True)

        # Remove oldest entries beyond limit
        to_remove = all_entries[MAX_ENTRIES_PER_RESTAURANT:]
        for ns, key, _ in to_remove:
            try:
                await store.adelete(ns, key)
                pruned_count += 1
            except Exception:
                pass

    # ── Prune by size ──
    if total_bytes > MAX_BYTES_PER_RESTAURANT:
        # Remove outcomes (lowest value, most numerous) until under budget
        outcome_ns = ns_outcomes(restaurant_id)
        outcomes = await store.asearch(outcome_ns, limit=300)
        # Sort oldest first
        outcomes_sorted = sorted(
            outcomes,
            key=lambda i: i.value.get("recorded_at", "") if isinstance(i.value, dict) else "",
        )
        current_bytes = total_bytes
        for item in outcomes_sorted:
            if current_bytes <= MAX_BYTES_PER_RESTAURANT:
                break
            try:
                await store.adelete(outcome_ns, item.key)
                current_bytes -= len(str(item.value))
                pruned_count += 1
            except Exception:
                pass

    # ── Consolidate: merge similar decisions via Haiku ──
    consolidated_count = 0
    try:
        decisions = await store.asearch(ns_decisions(restaurant_id), limit=50)
        if len(decisions) > 10:
            # Group by action type
            by_action: dict[str, list] = {}
            for item in decisions:
                action = item.value.get("action", "unknown") if isinstance(item.value, dict) else "unknown"
                by_action.setdefault(action, []).append(item)

            for action, items in by_action.items():
                if len(items) <= 3:
                    continue

                # Summarize via Haiku
                details = [
                    f"- {i.value.get('detail', '')[:100]}"
                    for i in items[:10]
                    if isinstance(i.value, dict)
                ]
                if not details:
                    continue

                try:
                    from langchain_anthropic import ChatAnthropic
                    from langchain_core.messages import SystemMessage
                    from src.config.settings import settings

                    haiku = ChatAnthropic(
                        model="claude-haiku-4-5-20251001",
                        api_key=settings.anthropic_api_key,
                        max_tokens=150,
                    )
                    resp = await haiku.ainvoke([
                        SystemMessage(
                            content="Consolidate these related decisions into one concise summary (1-2 sentences):\n"
                            + "\n".join(details)
                        ),
                    ])

                    # Save consolidated entry, remove originals
                    await store.aput(
                        ns_decisions(restaurant_id),
                        f"consolidated_{action}",
                        {"action": action, "detail": resp.content, "consolidated": True},
                    )
                    for item in items:
                        if item.key != f"consolidated_{action}":
                            await store.adelete(ns_decisions(restaurant_id), item.key)
                            consolidated_count += 1
                except Exception as e:
                    log.warning("dream_consolidation_failed", action=action, error=str(e))

    except Exception as e:
        log.warning("dream_consolidation_error", error=str(e))

    # ── Update dream state ──
    await store.aput(
        ns_dream_state(restaurant_id),
        "state",
        {"last_dream_at": time.time(), "sessions_since_dream": 0},
    )

    elapsed_ms = int((time.time() - start) * 1000)
    summary = {
        "entries_before": len(all_entries),
        "pruned": pruned_count,
        "consolidated": consolidated_count,
        "elapsed_ms": elapsed_ms,
    }
    log.info("dream_complete", restaurant_id=restaurant_id, **summary)
    return summary
