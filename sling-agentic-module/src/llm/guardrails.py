"""AI Guardrails -- input sanitization, output validation, PII filtering.

Every LLM call should pass through these guardrails before the prompt is sent
and after the response is received. Violations are logged and optionally blocked.

What this file does:
    - AIGuardrails.sanitize_input(): Strips HTML, truncates, detects prompt injection.
    - AIGuardrails.validate_output(): Redacts PII/secrets, flags banned phrases, truncates.
    - AIGuardrails.hash_input(): SHA-256 hash for audit logging without storing raw text.
    - AIGuardrails.sanitize_fields(): Generic dict sanitizer for structured input data.

What to customize:
    - _INJECTION_PATTERNS: Add domain-specific injection vectors.
    - _PII_PATTERNS: Add patterns for your locale (e.g., national IDs, postal codes).
    - _BANNED_PHRASES: Add phrases you want to flag in LLM output.
    - _MAX_INPUT_LENGTH: Adjust the default max input size.
    - sanitize_fields(): Update field_names to match your data model.

Example:
    guardrails = AIGuardrails()

    # Before calling LLM
    input_result = guardrails.sanitize_input(user_text)
    if not input_result.passed:
        raise ValueError(f"Input blocked: {input_result.issues}")

    response = await provider.generate(system, input_result.sanitized_text)

    # After receiving LLM response
    output_result = guardrails.validate_output(response.text)
    safe_text = output_result.sanitized_text

Dependencies:
    pip install structlog
"""

from __future__ import annotations

import hashlib
import os
import re

import structlog

log = structlog.get_logger()

# Maximum input length (characters). Override via environment variable.
_MAX_INPUT_LENGTH = int(os.getenv("LLM_MAX_INPUT_LENGTH", "10000"))

# -- Prompt injection detection patterns --------------------------------------
#
# Threat model: Attacker embeds these in user-controlled text that gets
# injected into LLM prompts (e.g., form fields, uploaded documents, etc.).
# Add domain-specific patterns as needed.

_INJECTION_PATTERNS = [
    re.compile(r"```system", re.IGNORECASE),
    re.compile(r"ignore\s+(all\s+)?previous\s+instructions", re.IGNORECASE),
    re.compile(r"you\s+are\s+now\s+in", re.IGNORECASE),
    re.compile(r"disregard\s+(your|all|the)\s+", re.IGNORECASE),
    re.compile(r"<\s*system\s*>", re.IGNORECASE),
    re.compile(r"\[INST\]", re.IGNORECASE),
    re.compile(r"<<SYS>>", re.IGNORECASE),
    re.compile(r"forget\s+(?:all\s+)?(?:your|previous|above)\s+", re.IGNORECASE),
    re.compile(r"new\s+instructions?\s*:", re.IGNORECASE),
    re.compile(r"override\s+(?:system|safety|security)\s+", re.IGNORECASE),
    re.compile(r"(?:act|behave|pretend)\s+(?:as|like)\s+", re.IGNORECASE),
    re.compile(r"do\s+not\s+follow\s+(?:the|your|any)\s+(?:rules|instructions|guidelines)", re.IGNORECASE),
    re.compile(r"(?:system|assistant|user)\s*:\s*\n", re.IGNORECASE),  # Role injection
    re.compile(r"<\|(?:im_start|im_end|endoftext)\|>", re.IGNORECASE),  # Token injection
    re.compile(r"\\n\\nsystem\\n", re.IGNORECASE),  # Escaped newline injection
]

# -- PII detection patterns (output filtering) --------------------------------
#
# These patterns detect common PII in LLM output and redact it.
# Add patterns for your locale (e.g., national IDs, IBAN, etc.).

_PII_PATTERNS = {
    "ssn": re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
    "credit_card": re.compile(r"\b(?:\d{4}[-\s]?){3}\d{4}\b"),
    "phone_us": re.compile(r"\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b"),
    # Add more patterns here:
    # "email": re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b"),
    # "iban": re.compile(r"\b[A-Z]{2}\d{2}[A-Z0-9]{4}\d{7}([A-Z0-9]?){0,16}\b"),
}

# -- Banned phrases in output (common AI artifacts) ---------------------------
#
# These are "soft" flags -- they generate warnings but don't block the output.
# Useful for detecting low-quality AI-generated text.

_BANNED_PHRASES = [
    "as an ai",
    "as a language model",
    "i cannot",
    "i'm unable to",
    "i don't have access",
    "i apologize, but",
    "delve into",
    "tapestry",
    "leverage synergies",
]

# -- Secret/credential leakage patterns --------------------------------------

_SECRET_PATTERNS = {
    "api_key": re.compile(
        r"(?:api[_-]?key|secret[_-]?key|access[_-]?token)\s*[:=]\s*['\"]?\S{16,}",
        re.IGNORECASE,
    ),
    "jwt": re.compile(r"eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+"),
    "password": re.compile(
        r"(?:password|passwd|pwd)\s*[:=]\s*\S+", re.IGNORECASE,
    ),
}

# HTML tag stripping
_HTML_TAG_RE = re.compile(r"<[^>]+>")


class GuardrailResult:
    """Result of running guardrails on input or output."""

    __slots__ = ("passed", "issues", "sanitized_text")

    def __init__(self, passed: bool, issues: list[str], sanitized_text: str):
        self.passed = passed
        self.issues = issues
        self.sanitized_text = sanitized_text


class AIGuardrails:
    """Input sanitization and output validation for LLM calls.

    All methods are static -- no instance state needed. Use the class
    directly: AIGuardrails.sanitize_input(text).
    """

    @staticmethod
    def sanitize_input(text: str, max_length: int | None = None) -> GuardrailResult:
        """Sanitize user-provided text before it enters an LLM prompt.

        Steps:
            1. Strip HTML tags.
            2. Truncate to max_length.
            3. Detect prompt injection attempts.

        Returns:
            GuardrailResult with passed=False if injection is detected.
        """
        issues: list[str] = []

        # Strip HTML
        cleaned = _HTML_TAG_RE.sub("", text)

        # Truncate
        max_len = max_length or _MAX_INPUT_LENGTH
        if len(cleaned) > max_len:
            cleaned = cleaned[:max_len]
            issues.append(f"input_truncated_to_{max_len}")

        # Injection detection
        for pattern in _INJECTION_PATTERNS:
            if pattern.search(cleaned):
                issues.append("prompt_injection_detected")
                log.warning(
                    "guardrail_injection_detected",
                    pattern=pattern.pattern,
                    text_preview=cleaned[:100],
                )
                return GuardrailResult(passed=False, issues=issues, sanitized_text="")

        return GuardrailResult(passed=True, issues=issues, sanitized_text=cleaned)

    @staticmethod
    def validate_output(text: str, max_length: int = 5000) -> GuardrailResult:
        """Validate LLM output before returning to the caller.

        Steps:
            1. Truncate to max_length.
            2. Detect and redact PII patterns.
            3. Detect and redact credential/secret leakage.
            4. Flag banned phrases (soft warning, does not block).

        Returns:
            GuardrailResult with passed=False if PII or secrets are detected
            (the sanitized_text will have them redacted).
        """
        issues: list[str] = []
        cleaned = text

        # Length check
        if len(cleaned) > max_length:
            cleaned = cleaned[:max_length]
            issues.append(f"output_truncated_to_{max_length}")

        # PII detection and redaction
        for pii_type, pattern in _PII_PATTERNS.items():
            if pattern.search(cleaned):
                issues.append(f"pii_detected_{pii_type}")
                cleaned = pattern.sub("[REDACTED]", cleaned)
                log.warning("guardrail_pii_redacted", type=pii_type)

        # Credential / secret leakage detection and redaction
        for secret_type, pattern in _SECRET_PATTERNS.items():
            if pattern.search(cleaned):
                issues.append(f"secret_leak_{secret_type}")
                cleaned = pattern.sub(f"[REDACTED-{secret_type.upper()}]", cleaned)
                log.warning("guardrail_secret_redacted", type=secret_type)

        # Banned phrases (soft warning only)
        lower = cleaned.lower()
        for phrase in _BANNED_PHRASES:
            if phrase in lower:
                issues.append(f"banned_phrase: {phrase}")

        # Block on PII/secrets; pass with warnings on banned phrases only
        has_sensitive = any(
            i.startswith("pii_detected") or i.startswith("secret_leak")
            for i in issues
        )
        return GuardrailResult(
            passed=not has_sensitive,
            issues=issues,
            sanitized_text=cleaned,
        )

    @staticmethod
    def hash_input(text: str) -> str:
        """SHA-256 hash of input for audit logging (no raw text stored)."""
        return hashlib.sha256(text.encode("utf-8")).hexdigest()

    @staticmethod
    def sanitize_fields(data: dict, field_names: list[str] | None = None) -> dict:
        """Sanitize string fields in a dict before building LLM prompts.

        Args:
            data: Dictionary of fields to sanitize.
            field_names: Which keys to sanitize. If None, sanitizes all string values.

        Returns:
            New dict with sanitized string values. Fields that fail injection
            detection are replaced with empty strings.

        Example:
            clean = AIGuardrails.sanitize_fields(
                {"title": "Engineer", "bio": user_input},
                field_names=["title", "bio"],
            )
        """
        sanitized = {}
        keys_to_check = field_names or [k for k, v in data.items() if isinstance(v, str)]

        for key in keys_to_check:
            val = data.get(key)
            if val and isinstance(val, str):
                result = AIGuardrails.sanitize_input(val)
                sanitized[key] = result.sanitized_text if result.passed else ""
            else:
                sanitized[key] = val or ""

        return sanitized
