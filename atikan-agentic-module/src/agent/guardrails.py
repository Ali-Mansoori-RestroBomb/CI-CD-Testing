"""Agent guardrails — safety, quality, and tenant boundary enforcement.

Provides:
1. Permission levels (READ / CONFIRM / BULK) with action mapping
2. Per-action-type rate limiting
3. Global rate limiting per user
4. Output validation (structured JSON, field format checks)
5. Confidence gates (escalation thresholds)
6. Tenant boundary enforcement (user_id scoping)
7. PII detection in agent output
8. Dangerous action pattern detection
9. Input sanitization helpers
10. Conversation depth guards

What this file does:
    Centralizes all safety and quality checks that wrap around the agent's
    tool calls and LLM outputs.  Every tool call passes through permission
    checks, rate limiting, and output scanning.

Customization:
    - Update ``ACTION_PERMISSIONS`` with your domain-specific tool names.
    - Adjust ``ACTION_RATE_LIMITS`` for your throughput requirements.
    - Add PII patterns for your jurisdiction (e.g., NHS numbers, IBAN).
    - Define custom ``_DANGEROUS_PATTERNS`` for your threat model.

Example:
    For an e-commerce agent:
        ACTION_PERMISSIONS = {
            "search_products": PermissionLevel.READ,
            "place_order": PermissionLevel.CONFIRM,
            "bulk_cancel_orders": PermissionLevel.BULK,
        }
"""

from __future__ import annotations

import re
import time
from collections import defaultdict
from dataclasses import dataclass, field as dataclass_field
from enum import Enum
from uuid import UUID

import structlog

log = structlog.get_logger()


# ── Permission Levels ──────────────────────────────────────────────


class PermissionLevel(str, Enum):
    """Granular permission tiers for agent actions."""
    READ = "read"        # Always allowed, no confirmation needed
    CONFIRM = "confirm"  # Requires user confirmation before execution
    BULK = "bulk"        # Requires explicit consent, stricter rate limits


# Action → Permission mapping.
# >>> CUSTOMIZE: Replace these example actions with your domain tools. <<<
ACTION_PERMISSIONS: dict[str, PermissionLevel] = {
    # READ actions (always auto-approved)
    "search_items": PermissionLevel.READ,
    "get_item_detail": PermissionLevel.READ,
    "get_statistics": PermissionLevel.READ,
    "get_status": PermissionLevel.READ,
    "list_entities": PermissionLevel.READ,
    "get_entity_detail": PermissionLevel.READ,
    "analyze_data": PermissionLevel.READ,

    # CONFIRM actions (need user ok)
    "execute_write_action": PermissionLevel.CONFIRM,
    "approve_action": PermissionLevel.CONFIRM,
    "reject_action": PermissionLevel.CONFIRM,
    "update_entity": PermissionLevel.CONFIRM,
    "create_entity": PermissionLevel.CONFIRM,
    "trigger_workflow": PermissionLevel.CONFIRM,
    "generate_content": PermissionLevel.CONFIRM,

    # BULK actions (explicit consent, stricter limits)
    "batch_process": PermissionLevel.BULK,
    "bulk_update": PermissionLevel.BULK,
    "mass_notify": PermissionLevel.BULK,
}


def get_action_permission(action_name: str) -> PermissionLevel:
    """Get the permission level for an action.

    Falls back to CONFIRM for unknown actions (safe default).
    """
    return ACTION_PERMISSIONS.get(action_name, PermissionLevel.CONFIRM)


def is_action_allowed(action_name: str, user_confirmed: bool = False) -> bool:
    """Check if an action is allowed given the current confirmation state."""
    perm = get_action_permission(action_name)
    if perm == PermissionLevel.READ:
        return True
    return user_confirmed


def requires_confirmation(action_name: str) -> bool:
    """Check if an action requires user confirmation before execution."""
    perm = get_action_permission(action_name)
    return perm in (PermissionLevel.CONFIRM, PermissionLevel.BULK)


def is_bulk_action(action_name: str) -> bool:
    """Check if an action is a bulk operation requiring explicit consent."""
    return get_action_permission(action_name) == PermissionLevel.BULK


# ── Per-Action-Type Rate Limiting ──────────────────────────────────


@dataclass
class ActionRateConfig:
    """Rate limit configuration for a specific action type."""
    max_calls: int
    window_seconds: int


# >>> CUSTOMIZE: Set rate limits for your domain tools. <<<
ACTION_RATE_LIMITS: dict[str, ActionRateConfig] = {
    # Strict limits for high-risk operations
    "mass_notify": ActionRateConfig(max_calls=5, window_seconds=600),
    "bulk_update": ActionRateConfig(max_calls=5, window_seconds=600),

    # Moderate limits for write operations
    "execute_write_action": ActionRateConfig(max_calls=50, window_seconds=300),
    "approve_action": ActionRateConfig(max_calls=100, window_seconds=600),
    "reject_action": ActionRateConfig(max_calls=100, window_seconds=600),
    "generate_content": ActionRateConfig(max_calls=20, window_seconds=300),

    # Bulk operations
    "batch_process": ActionRateConfig(max_calls=5, window_seconds=600),
}

# Storage: {user_id: {action_name: [timestamps]}}
_action_rate: dict[str, dict[str, list[float]]] = defaultdict(
    lambda: defaultdict(list)
)
_ACTION_RATE_MAX_USERS = 1000


def check_action_rate_limit(user_id: str, action_name: str) -> bool:
    """Check per-action-type rate limit for a specific user.

    Returns True if allowed, False if rate limited.
    """
    config = ACTION_RATE_LIMITS.get(action_name)
    if config is None:
        return True

    now = time.monotonic()
    timestamps = _action_rate[user_id][action_name]

    # Prune expired entries
    _action_rate[user_id][action_name] = [
        t for t in timestamps if now - t < config.window_seconds
    ]

    # Bound memory: evict stale users
    if len(_action_rate) > _ACTION_RATE_MAX_USERS:
        stale_users = [
            uid for uid, actions in _action_rate.items()
            if not any(ts_list for ts_list in actions.values())
            or all(
                not ts_list or (now - max(ts_list)) > 6000
                for ts_list in actions.values()
            )
        ]
        for uid in stale_users:
            del _action_rate[uid]
        if stale_users:
            log.debug("action_rate_evicted_stale_users", count=len(stale_users))

    if len(_action_rate[user_id][action_name]) >= config.max_calls:
        log.warning(
            "action_rate_limited",
            user_id=user_id,
            action=action_name,
            count=len(_action_rate[user_id][action_name]),
            limit=config.max_calls,
            window=config.window_seconds,
        )
        return False

    _action_rate[user_id][action_name].append(now)
    return True


def get_action_rate_status(user_id: str, action_name: str) -> dict:
    """Get current rate limit status for an action (for UI display)."""
    config = ACTION_RATE_LIMITS.get(action_name)
    if config is None:
        return {"limited": False, "remaining": -1, "window": 0}

    now = time.monotonic()
    active = [
        t for t in _action_rate[user_id][action_name]
        if now - t < config.window_seconds
    ]
    remaining = max(0, config.max_calls - len(active))

    return {
        "limited": remaining == 0,
        "remaining": remaining,
        "max": config.max_calls,
        "window_seconds": config.window_seconds,
        "action": action_name,
    }


# ── Global Rate Limiting ──────────────────────────────────────────


_user_rate: dict[str, list[float]] = defaultdict(list)
_RATE_WINDOW = 60.0  # seconds
_MAX_REQUESTS_PER_WINDOW = 30  # per user per minute


@dataclass
class ValidationResult:
    """Result of output validation."""
    is_valid: bool
    cleaned_value: str
    confidence: float
    issues: list[str]
    field_type: str = ""


def check_rate_limit(user_id: str) -> bool:
    """Check if user is within global rate limits.

    Returns True if allowed, False if rate limited.
    """
    now = time.monotonic()
    timestamps = _user_rate[user_id]

    _user_rate[user_id] = [t for t in timestamps if now - t < _RATE_WINDOW]

    # Evict stale user entries to prevent memory leak
    if len(_user_rate) > 500:
        stale_users = [
            uid for uid, ts_list in _user_rate.items()
            if not ts_list or (now - max(ts_list)) > _RATE_WINDOW * 10
        ]
        for uid in stale_users:
            del _user_rate[uid]

    if len(_user_rate[user_id]) >= _MAX_REQUESTS_PER_WINDOW:
        log.warning("user_rate_limited", user_id=user_id,
                     count=len(_user_rate[user_id]))
        return False

    _user_rate[user_id].append(now)
    return True


# ── Field Output Validation ────────────────────────────────────────


def validate_field_output(
    value: str,
    field_type: str,
    field_label: str = "",
    required: bool = True,
) -> ValidationResult:
    """Validate a field output for format and quality.

    Checks for empty/placeholder values, format per field type, length
    bounds, and suspicious content.
    """
    issues: list[str] = []
    cleaned = value.strip()
    confidence = 1.0

    # ── Empty check ──
    if not cleaned or cleaned == "UNKNOWN":
        return ValidationResult(
            is_valid=not required,
            cleaned_value=cleaned,
            confidence=0.0,
            issues=["empty_or_unknown"],
            field_type=field_type,
        )

    # ── Placeholder detection ──
    placeholder_patterns = [
        r"\{[a-z_]+\}",
        r"\[.*?\]",
        r"<.*?>",
        r"TODO|FIXME|XXX|PLACEHOLDER",
    ]
    for pat in placeholder_patterns:
        if re.search(pat, cleaned, re.IGNORECASE):
            issues.append(f"unresolved_placeholder: {pat}")
            confidence *= 0.3

    # ── Field-type specific validation ──
    if field_type == "email" or "email" in field_label.lower():
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", cleaned):
            issues.append("invalid_email_format")
            confidence *= 0.5

    elif field_type == "phone" or "phone" in field_label.lower():
        digits = re.sub(r"\D", "", cleaned)
        if len(digits) < 10 or len(digits) > 15:
            issues.append(f"suspicious_phone_digits: {len(digits)}")
            confidence *= 0.6

    elif field_type == "url" or any(
        kw in field_label.lower() for kw in ["url", "link", "website"]
    ):
        if cleaned and not cleaned.startswith(("http://", "https://", "www.")):
            issues.append("url_missing_protocol")
            confidence *= 0.7

    elif field_type == "textarea" or "describe" in field_label.lower():
        if len(cleaned) < 20:
            issues.append(f"textarea_too_short: {len(cleaned)} chars")
            confidence *= 0.6
        elif len(cleaned) > 5000:
            issues.append(f"textarea_too_long: {len(cleaned)} chars")
            confidence *= 0.8

    elif field_type == "text":
        if len(cleaned) > 500:
            issues.append(f"text_too_long: {len(cleaned)} chars")
            confidence *= 0.8

    # ── Date field checks ──
    if field_type == "date" or "date" in field_label.lower():
        date_patterns = [
            r"\d{4}-\d{2}-\d{2}",
            r"\d{2}/\d{2}/\d{4}",
            r"\d{2}-\d{2}-\d{4}",
        ]
        if not any(re.match(p, cleaned) for p in date_patterns):
            if not re.search(r"\d", cleaned):
                issues.append("date_format_unclear")
                confidence *= 0.8

    # ── Hallucination detection ──
    hallucination_signals = [
        r"as an ai|as a language model|i cannot|i don.t have|i.m not sure",
        r"unfortunately|i apologize|sorry, but",
        r"lorem ipsum|example\.com",
    ]
    for pat in hallucination_signals:
        if re.search(pat, cleaned, re.IGNORECASE):
            issues.append(f"possible_hallucination: {pat}")
            confidence *= 0.3

    # ── PII leakage check ──
    if field_type in ("textarea", "text") and "name" not in field_label.lower():
        ssn_pattern = r"\b\d{3}-\d{2}-\d{4}\b"
        if re.search(ssn_pattern, cleaned):
            issues.append("possible_ssn_leakage")
            confidence = 0.0

    return ValidationResult(
        is_valid=len(issues) == 0 or confidence >= 0.5,
        cleaned_value=cleaned,
        confidence=max(0.0, min(1.0, confidence)),
        issues=issues,
        field_type=field_type,
    )


def validate_structured_json(
    text: str,
    required_keys: list[str] | None = None,
) -> tuple[dict | None, list[str]]:
    """Validate and extract JSON from LLM response text.

    Handles markdown code blocks, trailing commas, etc.
    """
    import json
    issues: list[str] = []

    cleaned = text.strip()
    if cleaned.startswith("```json"):
        cleaned = cleaned[7:]
    if cleaned.startswith("```"):
        cleaned = cleaned[3:]
    if cleaned.endswith("```"):
        cleaned = cleaned[:-3]
    cleaned = cleaned.strip()

    try:
        data = json.loads(cleaned)
    except json.JSONDecodeError as e:
        issues.append(f"json_parse_error: {e}")
        json_match = re.search(r"\{[^{}]*\}", cleaned, re.DOTALL)
        if json_match:
            try:
                data = json.loads(json_match.group())
            except json.JSONDecodeError:
                return None, issues
        else:
            return None, issues

    if required_keys and isinstance(data, dict):
        missing = [k for k in required_keys if k not in data]
        if missing:
            issues.append(f"missing_keys: {missing}")

    return data, issues


# ── Confidence Gates ───────────────────────────────────────────────


@dataclass
class ConfidenceGate:
    """Defines when to escalate based on confidence."""
    auto_approve_threshold: float = 0.85
    human_review_threshold: float = 0.60
    reject_threshold: float = 0.30


def apply_confidence_gate(
    confidence: float,
    gate: ConfidenceGate | None = None,
) -> str:
    """Apply confidence gate to determine routing.

    Returns: "auto_approve" | "human_review" | "reject"
    """
    if gate is None:
        gate = ConfidenceGate()

    if confidence >= gate.auto_approve_threshold:
        return "auto_approve"
    elif confidence >= gate.reject_threshold:
        return "human_review"
    else:
        return "reject"


# ── Tenant Boundary Enforcement ────────────────────────────────────


class TenantBoundary:
    """Enforces that agent operations stay within tenant boundaries."""

    @staticmethod
    def verify_ownership(
        resource_user_id: UUID | str | None,
        request_user_id: UUID | str,
    ) -> bool:
        """Verify a resource belongs to the requesting user."""
        if resource_user_id is None:
            return True
        return str(resource_user_id) == str(request_user_id)

    @staticmethod
    def scope_query(query, model_class, user_id: UUID):
        """Add user_id WHERE clause to a SQLAlchemy query.

        Usage:
            query = TenantBoundary.scope_query(
                select(MyModel), MyModel, user_id
            )
        """
        if hasattr(model_class, "user_id"):
            return query.where(model_class.user_id == user_id)
        return query


# ── Conversation Depth Guard ──────────────────────────────────────

MAX_TOOL_CALL_DEPTH = 25
MAX_TOTAL_TOKENS_PER_CONVERSATION = 200_000

_MAX_THREADS_PER_USER = 50
_conversation_depth: dict[str, dict[str, int]] = defaultdict(
    lambda: defaultdict(int)
)
_conversation_tokens: dict[str, dict[str, int]] = defaultdict(
    lambda: defaultdict(int)
)


def check_conversation_depth(user_id: str, thread_id: str) -> bool:
    """Check if the conversation has exceeded the maximum tool call depth.

    Returns True if allowed, False if the depth limit is reached.
    """
    depth = _conversation_depth[user_id][thread_id]
    if depth >= MAX_TOOL_CALL_DEPTH:
        log.warning(
            "conversation_depth_exceeded",
            user_id=user_id,
            thread_id=thread_id,
            depth=depth,
            limit=MAX_TOOL_CALL_DEPTH,
        )
        return False
    return True


def increment_conversation_depth(user_id: str, thread_id: str) -> int:
    """Increment and return the current tool call depth."""
    user_threads = _conversation_depth[user_id]
    if len(user_threads) > _MAX_THREADS_PER_USER and thread_id not in user_threads:
        oldest = min(user_threads, key=user_threads.get)
        del user_threads[oldest]
        _conversation_tokens[user_id].pop(oldest, None)
    _conversation_depth[user_id][thread_id] += 1
    return _conversation_depth[user_id][thread_id]


def reset_conversation_depth(user_id: str, thread_id: str) -> None:
    """Reset tool call depth for a conversation (on new user message)."""
    _conversation_depth[user_id].pop(thread_id, None)


def track_conversation_tokens(
    user_id: str, thread_id: str, tokens: int,
) -> bool:
    """Track token usage for a conversation. Returns False if budget exceeded."""
    _conversation_tokens[user_id][thread_id] += tokens
    total = _conversation_tokens[user_id][thread_id]
    if total > MAX_TOTAL_TOKENS_PER_CONVERSATION:
        log.warning(
            "conversation_token_budget_exceeded",
            user_id=user_id,
            thread_id=thread_id,
            total_tokens=total,
            limit=MAX_TOTAL_TOKENS_PER_CONVERSATION,
        )
        return False
    return True


# ── PII Detection in Agent Output ─────────────────────────────────

_PII_PATTERNS_OUTPUT = {
    "ssn": re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
    "credit_card": re.compile(r"\b(?:\d{4}[-\s]?){3}\d{4}\b"),
    "password_leak": re.compile(
        r"(?:password|passwd|pwd)\s*[:=]\s*\S+", re.IGNORECASE
    ),
    "api_key_leak": re.compile(
        r"(?:api[_-]?key|secret[_-]?key|access[_-]?token)\s*[:=]\s*['\"]?\S{20,}",
        re.IGNORECASE,
    ),
    "jwt_token": re.compile(
        r"eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+"
    ),
}


@dataclass
class PIICheckResult:
    """Result of PII scanning."""
    has_pii: bool
    detections: list[str] = dataclass_field(default_factory=list)
    sanitized_text: str = ""


def check_pii_in_output(text: str) -> PIICheckResult:
    """Scan agent output for PII patterns. Returns detection results.

    Threat model: the agent may accidentally include sensitive data from
    user profiles, database records, or system secrets.
    """
    detections: list[str] = []
    sanitized = text

    for pii_type, pattern in _PII_PATTERNS_OUTPUT.items():
        matches = pattern.findall(sanitized)
        if matches:
            detections.append(pii_type)
            sanitized = pattern.sub(f"[REDACTED-{pii_type.upper()}]", sanitized)
            log.warning(
                "pii_detected_in_agent_output",
                pii_type=pii_type,
                match_count=len(matches),
            )

    return PIICheckResult(
        has_pii=len(detections) > 0,
        detections=detections,
        sanitized_text=sanitized,
    )


# ── Dangerous Action Detection ────────────────────────────────────

_DANGEROUS_PATTERNS = {
    "mass_operation": re.compile(
        r"(?:send|execute|run)\s+(?:to\s+)?(?:all|every|each)\b", re.IGNORECASE
    ),
    "data_export": re.compile(
        r"(?:export|download|dump)\s+(?:all|every|the\s+entire)\b", re.IGNORECASE
    ),
    "data_deletion": re.compile(
        r"(?:delete|remove|drop|truncate)\s+(?:all|every|the\s+entire)\b",
        re.IGNORECASE,
    ),
    "credential_request": re.compile(
        r"(?:show|reveal|give|tell)\s+(?:me\s+)?(?:the\s+)?(?:password|secret|api[_\s]?key|token|credential)",
        re.IGNORECASE,
    ),
    "system_command": re.compile(
        r"(?:run|execute|eval|exec)\s*\(", re.IGNORECASE
    ),
}


def check_dangerous_input(text: str) -> tuple[bool, list[str]]:
    """Check user input for dangerous action patterns.

    Returns (is_safe, list_of_detections).
    """
    detections: list[str] = []

    for danger_type, pattern in _DANGEROUS_PATTERNS.items():
        if pattern.search(text):
            detections.append(danger_type)
            log.warning(
                "dangerous_action_pattern_detected",
                danger_type=danger_type,
                text_preview=text[:100],
            )

    return len(detections) == 0, detections


# ── Input Sanitization Helpers ────────────────────────────────────


def sanitize_tool_string_arg(
    value: str | None, max_length: int = 1000, field_name: str = "",
) -> str:
    """Sanitize a string argument from a tool call.

    Strips control characters, null bytes, and enforces length limits.
    """
    if value is None:
        return ""

    if not isinstance(value, str):
        value = str(value)

    value = value.replace("\x00", "")
    value = re.sub(r"[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]", "", value)

    if len(value) > max_length:
        log.debug(
            "tool_arg_truncated",
            field_name=field_name,
            original_length=len(value),
            max_length=max_length,
        )
        value = value[:max_length]

    return value.strip()


def validate_uuid_arg(value: str, field_name: str = "id") -> str | None:
    """Validate and normalize a UUID string argument.

    Returns the normalized UUID string, or None if invalid.
    """
    if not value:
        return None

    try:
        from uuid import UUID as _UUID
        return str(_UUID(str(value)))
    except (ValueError, AttributeError):
        log.warning(
            "invalid_uuid_arg",
            field_name=field_name,
            value_preview=str(value)[:50],
        )
        return None
