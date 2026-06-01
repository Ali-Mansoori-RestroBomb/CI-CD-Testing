"""Pluggable, tool-calling chat model for the concierge — Anthropic / OpenAI /
Groq, switchable per turn. Cheap model by default; escalate to smart on hard
turns. All return a LangChain BaseChatModel that supports bind_tools."""
import os

CHEAP = os.environ.get("CONCIERGE_MODEL", "gpt-4o-mini")
SMART = os.environ.get("CONCIERGE_MODEL_SMART", "claude-haiku-4-5-20251001")
_MAX_TOKENS = int(os.environ.get("CONCIERGE_MAX_TOKENS", "700"))


def _provider_of(model: str) -> str:
    return "anthropic" if model.startswith("claude") else "openai"


def pick_model(message: str, cheap: str = CHEAP, smart: str = SMART) -> str:
    """Cheap by default; escalate to smart when the turn looks hard
    (long, or many constraints stacked)."""
    m = message.lower()
    constraint_words = ("under ", "over ", "rooftop", "jain", "halal", "vegan",
                        "open now", "tonight", "for ", "people", "near", "bar",
                        "outdoor", "parents", "cheap", "premium")
    hits = sum(1 for w in constraint_words if w in m)
    if len(message) > 90 or hits >= 4:
        return smart
    return cheap


def build_concierge_llm(model: str):
    """Return a tool-calling LangChain chat model for `model`'s provider."""
    if _provider_of(model) == "anthropic":
        from langchain_anthropic import ChatAnthropic
        # Sling loads .env via pydantic-settings, NOT into os.environ — read the
        # Anthropic key from settings (covers both .env and exported env vars).
        from src.config.settings import settings
        key = settings.anthropic_api_key or os.environ.get("ANTHROPIC_API_KEY")
        return ChatAnthropic(
            model=model, api_key=key,
            max_tokens=_MAX_TOKENS, timeout=20,
        )
    from langchain_openai import ChatOpenAI
    # Same gotcha as the Anthropic path: .env loads into settings, NOT os.environ.
    # Read from settings first; fall back to any exported env var.
    from src.config.settings import settings
    base = settings.openai_compat_api_base or os.environ.get("OPENAI_COMPAT_API_BASE")
    key = (settings.openai_api_key or os.environ.get("OPENAI_COMPAT_API_KEY")
           or os.environ.get("OPENAI_API_KEY"))
    return ChatOpenAI(
        model=model, base_url=base or None, api_key=key,
        max_tokens=_MAX_TOKENS, timeout=20,
    )
