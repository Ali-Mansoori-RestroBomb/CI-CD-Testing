"""Supervision node — reviews automated outputs for quality assurance.

Called programmatically (not by user chat) when automated processes
produce outputs that need quality review.  Analyzes the outputs for
consistency, red flags, and missing information, then returns a
structured assessment.

What this file does:
    - Builds a review prompt from the supervision context.
    - Invokes the LLM to analyze the outputs.
    - Parses the structured JSON response into a verdict.

Customization:
    - Replace ``SUPERVISION_SYSTEM`` with review criteria for your domain
      (e.g., content moderation rules, data quality checks, compliance
      requirements).
    - Adjust the JSON response schema in the system prompt.
    - Add domain-specific validation in ``_parse_supervision_response()``.

Example:
    For a content-moderation system, the system prompt would describe
    content policies, prohibited content categories, and severity levels.
"""

from __future__ import annotations

import json

import structlog
from langchain_core.messages import SystemMessage, HumanMessage

from src.agent.state import SupervisorState
from src.agent.llm import build_agent_llm, get_model_from_response, get_tracing_callbacks
from src.agent.circuit_breaker import guarded_ainvoke
from src.agent.audit import AuditTimer

log = structlog.get_logger()

# >>> CUSTOMIZE: Replace with your domain-specific review criteria. <<<
SUPERVISION_SYSTEM = """You are a quality auditor for an automated system.

You are reviewing the outputs of an automated process BEFORE they are committed.
Your job is to catch errors, inconsistencies, and low-confidence outputs.

Analyze each field/output and look for:
1. INCONSISTENCIES: Values that contradict each other
2. IMPLAUSIBLE VALUES: Outputs that seem wrong for the context
3. LOW CONFIDENCE: Fields where the system had low confidence — flag for human review
4. MISSING REQUIRED: Required outputs that were not produced
5. FORMAT ERRORS: Wrong formats, invalid values, etc.

Respond with a JSON object (no markdown fencing):
{
  "status": "approved" | "needs_attention" | "rejected",
  "issues": ["issue 1 description", "issue 2 description"],
  "suggestions": ["suggestion 1", "suggestion 2"],
  "reasoning": "Brief explanation of your assessment",
  "recommended_routing": null | "HIGH" | "MEDIUM" | "LOW"
}

If all outputs look good, return status "approved" with empty issues.
If there are concerns but the outputs are usable, return "needs_attention".
If there are critical errors, return "rejected"."""


async def supervision_node(state: SupervisorState) -> dict:
    """Analyze automated outputs and return a structured assessment.

    This node is invoked programmatically, NOT during interactive chat.
    """
    context = state.get("supervision_context")
    if not context:
        log.warning("supervision_node_no_context")
        return {
            "supervision_result": {
                "status": "approved",
                "issues": [],
                "reasoning": "No context provided",
            },
            "task_status": "done",
        }

    # Build the analysis prompt from the context data
    fields_text = _format_field_resolutions(context)

    user_prompt = f"""Review these automated outputs:

**Item:** {context.get("item_name", "Unknown")}
**Category:** {context.get("category", "Unknown")}
**Overall Confidence:** {context.get("overall_confidence", "N/A")}
**Min Field Confidence:** {context.get("min_field_confidence", "N/A")}
**Unresolved Fields:** {context.get("unresolved_fields", 0)}

### Field Outputs:
{fields_text}

Analyze these outputs and provide your assessment as JSON."""

    llm = build_agent_llm(thinking=False, temperature=0.2)

    messages = [
        SystemMessage(content=SUPERVISION_SYSTEM),
        HumanMessage(content=user_prompt),
    ]

    callbacks = get_tracing_callbacks(
        trace_name="agent_supervision",
        user_id=state.get("user_id"),
        metadata={"item_id": context.get("item_id")},
    )

    log.info("supervision_node_invoke", item_id=context.get("item_id"))

    with AuditTimer() as timer:
        response = await guarded_ainvoke(
            llm, messages,
            config={"callbacks": callbacks} if callbacks else None,
            service="llm",
        )

    actual_model = get_model_from_response(response)
    content = response.content or ""

    result = _parse_supervision_response(content)
    result["latency_ms"] = timer.elapsed_ms

    log.info(
        "supervision_node_done",
        status=result.get("status"),
        issues=len(result.get("issues", [])),
        model=actual_model,
        latency_ms=timer.elapsed_ms,
    )

    return {
        "supervision_result": result,
        "task_status": "done",
    }


def _format_field_resolutions(context: dict) -> str:
    """Format field resolutions into readable text for the LLM."""
    resolutions = context.get("field_resolutions", [])
    if not resolutions:
        return "(No field resolutions available)"

    lines = []
    for i, fr in enumerate(resolutions, 1):
        confidence = fr.get("confidence")
        conf_str = f"{confidence:.0%}" if confidence is not None else "N/A"
        required = "REQUIRED" if fr.get("required") else "optional"
        source = fr.get("source", "unknown")
        options = fr.get("options")
        options_str = (
            f" [options: {', '.join(str(o) for o in options[:5])}]"
            if options else ""
        )

        lines.append(
            f"{i}. **{fr.get('label', 'Unknown')}** "
            f"({required}, source: {source}, confidence: {conf_str})"
            f"\n   Value: {fr.get('value', '(empty)')}{options_str}"
        )

    return "\n".join(lines)


def _parse_supervision_response(content: str) -> dict:
    """Parse the LLM's JSON response into a supervision result dict."""
    try:
        if "```json" in content:
            content = content.split("```json")[1].split("```")[0].strip()
        elif "```" in content:
            content = content.split("```")[1].split("```")[0].strip()

        result = json.loads(content)

        return {
            "status": result.get("status", "approved"),
            "issues": result.get("issues", []),
            "suggestions": result.get("suggestions", []),
            "agent_reasoning": result.get("reasoning", ""),
            "recommended_routing": result.get("recommended_routing"),
        }
    except (json.JSONDecodeError, IndexError):
        log.warning("supervision_parse_error", content_preview=content[:200])
        return {
            "status": "approved",
            "issues": [],
            "suggestions": [],
            "agent_reasoning": f"Could not parse response: {content[:200]}",
            "recommended_routing": None,
        }
