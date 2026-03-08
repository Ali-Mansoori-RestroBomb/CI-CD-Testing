"""Template: How to create prompt templates for LLM tasks.

This file demonstrates the recommended pattern for organizing prompts.
Each task gets a module with SYSTEM and USER prompt constants (or builder
functions for dynamic prompts).

How to use:
    1. Copy this file to `my_task.py` in the prompts/ directory.
    2. Define your SYSTEM prompt (persona, rules, output format).
    3. Define your USER prompt template with {placeholders}.
    4. Use them in your application code with the LLMRouter.

Design principles:
    - Keep SYSTEM prompts focused: persona + rules + output format.
    - Keep USER prompts data-only: structured input the LLM processes.
    - Use explicit output format instructions (JSON, markdown, labeled sections).
    - Cap variable-length inputs with [:N] slicing before formatting.
    - Test prompts with multiple providers (they behave differently).

Example usage:
    from src.llm.prompts.my_task import MY_TASK_SYSTEM, build_my_task_user
    from src.llm.router import LLMRouter

    router = LLMRouter()
    user_msg = build_my_task_user(title="Example", content="...")
    response = await router.generate("my_task", MY_TASK_SYSTEM, user_msg)
"""


# -- Example: Summarization task ---------------------------------------------

SUMMARIZATION_SYSTEM = """\
You are an expert summarizer. Given a document, produce a clear and concise \
summary that captures the key points.

RULES:
- Maximum 3 paragraphs
- Preserve factual accuracy -- never add information not in the source
- Use plain language accessible to a general audience
- Start with the most important point
- End with implications or next steps if applicable

OUTPUT FORMAT:
Return the summary as plain text. No headers, no bullet points, no markdown."""


def build_summarization_user(
    title: str,
    content: str,
    max_content_length: int = 8000,
) -> str:
    """Build the user message for a summarization task.

    Args:
        title: Document title or identifier.
        content: The full document text (will be truncated).
        max_content_length: Maximum characters to include from content.

    Returns:
        Formatted user message string.
    """
    return f"""\
Summarize the following document.

TITLE: {title}

CONTENT:
{content[:max_content_length]}

Write a concise summary (max 3 paragraphs)."""


# -- Example: Classification task --------------------------------------------

CLASSIFICATION_SYSTEM = """\
You are a text classifier. Given a piece of text and a list of categories, \
assign the single most appropriate category.

RULES:
- Return ONLY the category name, nothing else
- If none of the categories fit, return "other"
- Be precise -- choose the most specific matching category"""


def build_classification_user(
    text: str,
    categories: list[str],
    max_text_length: int = 2000,
) -> str:
    """Build the user message for a classification task.

    Args:
        text: The text to classify.
        categories: List of valid category names.
        max_text_length: Maximum characters to include from text.

    Returns:
        Formatted user message string.
    """
    cats = "\n".join(f"- {c}" for c in categories)
    return f"""\
Classify this text into one of the following categories:

CATEGORIES:
{cats}

TEXT:
{text[:max_text_length]}

Return ONLY the category name."""


# -- Example: Extraction task -------------------------------------------------

EXTRACTION_SYSTEM = """\
You are a structured data extractor. Given unstructured text, extract the \
requested fields into valid JSON.

RULES:
- Return ONLY valid JSON, no markdown fences, no explanation
- Use null for fields that cannot be determined from the text
- Preserve the exact field names specified in the request"""


def build_extraction_user(
    text: str,
    fields: list[str],
    max_text_length: int = 5000,
) -> str:
    """Build the user message for a data extraction task.

    Args:
        text: The source text to extract from.
        fields: List of field names to extract.
        max_text_length: Maximum characters to include from text.

    Returns:
        Formatted user message string.
    """
    field_list = ", ".join(f'"{f}"' for f in fields)
    return f"""\
Extract the following fields from the text below: {field_list}

TEXT:
{text[:max_text_length]}

Return a JSON object with the requested fields."""
