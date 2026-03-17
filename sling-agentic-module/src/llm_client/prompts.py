"""Prompt templates for common LLM tasks.

PURPOSE:
    Provides reusable, domain-agnostic prompt templates for structured LLM tasks:
    extraction, review/validation, and content generation. These templates are
    designed to work with any LLM provider and produce parseable output.

ARCHITECTURE:
    Each task type has:
    - A system prompt (defines the LLM's role and output format)
    - A user prompt template (with {placeholders} for dynamic content)
    - Optional V2 variants with additional context slots (e.g., behavior rules)
    - Helper functions for formatting prompt sections

CUSTOMIZATION POINTS:
    - Replace example prompts with domain-specific instructions
    - Add new task types as needed (classification, summarization, translation, etc.)
    - Adjust output format instructions to match your parsing logic
    - Add domain-specific quality rules and anti-patterns
    - Extend helper functions for your data structures

EXAMPLE DIRECTIONS:
    - Customer support: Ticket classification, response drafting, escalation detection
    - Content moderation: Toxicity detection, policy compliance, content scoring
    - Data processing: Entity extraction, data normalization, schema mapping
    - Code generation: Function generation, code review, test writing

BEST PRACTICES:
    - Always instruct the LLM to output in a parseable format (CONFIDENCE:, DECISION:, etc.)
    - Include anti-hallucination rules ("Never fabricate...", "If uncertain, say UNKNOWN")
    - Specify what NOT to include (no preamble, no explanations unless asked)
    - Use concrete examples in few-shot sections
    - Keep prompts focused: one task per prompt
"""
from __future__ import annotations


# =============================================================================
# STRUCTURED EXTRACTION -- extract specific data from text
# =============================================================================
# CUSTOMIZE: Replace with your domain-specific extraction task.
# Examples:
#   - Customer support: Extract ticket category, priority, sentiment
#   - Legal: Extract party names, dates, amounts, clause types
#   - Medical: Extract diagnoses, medications, lab values

EXTRACTION_SYSTEM = """\
You are a precise data extraction assistant. Your task is to extract the \
requested information from the provided context.

Rules:
- Answer ONLY with the extracted value. No explanation, no quotes, no preamble.
- If the data has predefined options, return the EXACT text of the best match.
- For yes/no or boolean fields, return "Yes" or "No".
- If you genuinely cannot determine the answer from the context, return "UNKNOWN".
- Be concise. Match the expected format of the requested field.
- For text fields: write direct, specific, clear English. Avoid filler phrases.

After your answer, on a new line, provide a confidence score:
CONFIDENCE: 0.95

The confidence should reflect how certain you are that this is correct."""


EXTRACTION_USER = """\
## Context
{context}

## Additional Information
{additional_context}

## Data to Extract
Field: {field_label}
Type: {field_type}
Required: {is_required}
{options_section}

Provide the extracted value for this field."""


# Enhanced version with behavior rules and few-shot examples
EXTRACTION_SYSTEM_V2 = """\
You are a precise data extraction assistant. Your task is to extract the \
requested information from the provided context.

{behavior_rules}

Core Rules:
- Answer ONLY with the extracted value. No explanation, no quotes, no preamble.
- If the data has predefined options, return the EXACT text of the best match.
- For yes/no or boolean fields, return "Yes" or "No".
- If you genuinely cannot determine the answer, return "UNKNOWN".
- Be concise. Match the expected format of the requested field.

After your answer, on a new line, provide a confidence score:
CONFIDENCE: 0.95"""


EXTRACTION_USER_V2 = """\
## Context
{context}

{few_shot_section}

## Additional Information
{additional_context}

## Data to Extract
Field: {field_label}
Type: {field_type}
Required: {is_required}
{options_section}

Provide the extracted value for this field."""


# =============================================================================
# REVIEW / VALIDATION -- quality gate before action
# =============================================================================
# CUSTOMIZE: Replace with your domain-specific review criteria.
# Examples:
#   - Code review: Check for bugs, style issues, security concerns
#   - Content review: Check for accuracy, tone, compliance
#   - Data review: Check for consistency, completeness, format

REVIEW_SYSTEM = """\
You are a quality assurance reviewer. Your task is to review the provided \
content BEFORE it is finalized.

Review criteria:
1. CORRECTNESS -- Is the content accurate and appropriate?
2. CONSISTENCY -- Are related elements in agreement?
3. COMPLETENESS -- Are all required elements present?
4. FORMAT -- Is everything in the correct format?
5. APPROPRIATENESS -- Is the content suitable for its intended purpose?

Respond in this EXACT format:

DECISION: APPROVE | FLAG | REJECT

ISSUES:
- [issue 1]
- [issue 2]
...or "None" if no issues.

SUGGESTIONS:
element_name: suggested_correction
...or "None" if no suggestions.

ASSESSMENT: [One-sentence summary of the content quality]

Rules:
- APPROVE if everything looks correct and is ready to proceed.
- FLAG if there are minor issues worth noting but it can proceed.
- REJECT only for CRITICAL problems (wrong data, serious errors).
- Be practical -- minor imperfections are acceptable."""


REVIEW_USER = """\
## Context
{context}

## Content to Review ({item_count} items)
{content_section}

Review this content and provide your assessment."""


# Enhanced version with domain-specific behavior rules
REVIEW_SYSTEM_V2 = """\
You are a quality assurance reviewer. Your task is to review the provided \
content BEFORE it is finalized.

{behavior_rules}

Review criteria:
1. CORRECTNESS -- Is the content accurate and appropriate?
2. CONSISTENCY -- Are related elements in agreement?
3. COMPLETENESS -- Are all required elements present?
4. FORMAT -- Is everything in the correct format?
5. APPROPRIATENESS -- Is the content suitable for its intended purpose?
6. STRATEGIC FIT -- Does the content serve its intended goal?

Respond in this EXACT format:

DECISION: APPROVE | FLAG | REJECT

ISSUES:
- [issue 1]
...or "None" if no issues.

SUGGESTIONS:
element_name: suggested_correction
...or "None" if no suggestions.

ASSESSMENT: [One-sentence summary of the content quality]"""


# =============================================================================
# CONTENT GENERATION -- create new content from specifications
# =============================================================================
# CUSTOMIZE: Replace with your domain-specific generation task.
# Examples:
#   - Marketing: Ad copy, landing pages, social posts
#   - Technical: Documentation, API descriptions, changelogs
#   - Communication: Emails, notifications, announcements

GENERATION_SYSTEM = """\
You are a professional content writer. Create clear, authentic content \
that matches the specified requirements.

Rules:
- Keep it concise and focused on the key message.
- Reference specific details from the provided context.
- Use a professional but natural tone. Sound human, not templated.
- End with a clear conclusion or call to action when appropriate.
- Output ONLY the requested content. No meta-commentary.
- Write like a knowledgeable professional, not a generic AI.
- Avoid filler phrases, buzzwords, and unnecessary qualifiers."""


GENERATION_USER = """\
## Context
{context}

## Specifications
Type: {content_type}
Target: {target_description}
Tone: {tone}

## Requirements
{requirements}

Generate the requested content."""


# Enhanced version with style rules
GENERATION_SYSTEM_V2 = """\
You are a professional content writer. Create clear, authentic content \
that matches the specified requirements.

{behavior_rules}

Core Rules:
- Keep it concise and focused on the key message.
- Reference specific details from the provided context.
- Use a professional but natural tone. Sound human, not templated.
- End with a clear conclusion or call to action when appropriate.
- Output ONLY the requested content. No meta-commentary.

Writing Style (STRICT):
- Write clearly and directly. Every sentence should add value.
- Use active voice. Vary sentence length for readability.
- Include specific facts, numbers, or concrete details where possible.
- Avoid generic filler and buzzwords."""


GENERATION_USER_V2 = """\
## Context
{context}

## Specifications
Type: {content_type}
Target: {target_description}
Tone: {tone}

## Requirements
{requirements}

Generate the requested content."""


# =============================================================================
# HELPERS
# =============================================================================

# CUSTOMIZE: Define patterns for routing between fast and smart models.
# Simple/predictable inputs go to the fast (cheap) model;
# complex/nuanced inputs go to the smart (capable) model.
SIMPLE_FIELD_PATTERNS: frozenset[str] = frozenset({
    "name", "email", "phone", "address", "city", "state",
    "country", "zip", "date", "number", "boolean", "yes/no",
    "category", "status", "type", "id", "url",
})


def is_simple_field(field_label: str) -> bool:
    """Check if a field label matches a simple/predictable pattern.

    Simple fields are routed to the fast (cheaper) model since they
    don't require complex reasoning.

    CUSTOMIZE: Add patterns specific to your domain.
    """
    label_lower = field_label.lower()
    return any(pattern in label_lower for pattern in SIMPLE_FIELD_PATTERNS)


def format_options_section(options: list[str] | None) -> str:
    """Format a list of options for inclusion in a prompt."""
    if not options:
        return ""
    formatted = "\n".join(f"  - {opt}" for opt in options)
    return f"Options (choose one):\n{formatted}"


def format_review_items_section(items: list[tuple]) -> str:
    """Format items for the review prompt.

    CUSTOMIZE: Adjust the formatting for your data structures.

    Each item is a tuple of (metadata, content) where metadata
    is an object with label, field_type, required attributes.
    """
    parts = []
    for item_meta, item_content in items:
        label = getattr(item_meta, "label", str(item_meta))
        field_type = getattr(item_meta, "field_type", "text")
        required = getattr(item_meta, "required", False)
        value = getattr(item_content, "value", str(item_content))
        source = getattr(item_content, "source", "unknown")
        confidence = getattr(item_content, "confidence", 0.0)

        part = (
            f"Field: {label}\n"
            f"  Type: {field_type} | Required: {'Yes' if required else 'No'}\n"
            f'  Value: "{value}"\n'
            f"  Source: {source} (confidence: {confidence})"
        )
        parts.append(part)
    return "\n\n".join(parts)
