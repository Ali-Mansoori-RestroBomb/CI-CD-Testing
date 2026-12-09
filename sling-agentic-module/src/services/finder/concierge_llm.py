"""Pluggable, tool-calling chat model for the concierge — Anthropic / OpenAI /
Groq, switchable per turn. Cheap model by default; escalate to smart on hard
turns. All return a LangChain BaseChatModel that supports bind_tools."""
import os

CHEAP = os.environ.get("CONCIERGE_MODEL", "gpt-4o-mini")
SMART = os.environ.get("CONCIERGE_MODEL_SMART", "claude-haiku-4-5-20251001")
_MAX_TOKENS = int(os.environ.get("CONCIERGE_MAX_TOKENS", "700"))
# Fail fast on 429/timeout → the cost-guard degrade path takes over, instead of
# LangChain sleeping on retry-after inside the async invoke and blocking the
# event loop under a spike. Mirrors services/finder/llm_client._MAX_RETRIES.
_MAX_RETRIES = int(os.environ.get("CONCIERGE_MAX_RETRIES", "0"))


def _provider_of(model: str) -> str:
    return "anthropic" if model.startswith("claude") else "openai"


# Vague terms that signal the diner hasn't said enough to search — these turns
# tend to need a clarifying question, and the SMART (Anthropic) model is far more
# reliable at actually calling propose_replies with chips than the cheap model.
_VAGUE_TERMS = ("something", "what", "suggest", "anything", "idk",
                "hungry", "dunno", "whatever", "recommend", "options")

# A few common Mumbai areas — their presence (or a structural " in <area>" /
# "near" cue) means the ask is concrete enough that a cheap turn is fine.
_AREA_HINTS = ("bandra", "andheri", "lower parel", "parel", "powai", "juhu",
               "colaba", "worli", "dadar", "thane", "borivali", "malad",
               "goregaon", "kurla", "chembur", "vile parle", "santacruz",
               "khar", "fort", "byculla", "mulund", "ghatkopar", "vashi",
               "navi mumbai", "mira road", "bkc", "marine", "versova", "sion")


def _has_area(m: str) -> bool:
    """True when the message names a known Mumbai area or uses a structural
    location cue (' in <somewhere>', 'near', 'around') — i.e. it's searchable."""
    if any(a in m for a in _AREA_HINTS):
        return True
    return " in " in m or "near" in m or "around" in m


# Distinctive Hindi/Hinglish markers (avoid short ambiguous words like 'hai'/'ke').
# Their presence routes the turn to the SMART model, which replies in Hinglish and
# re-searches on refinement far more reliably than the cheap model.
_HINGLISH_MARKERS = (
    "mujhe", "muje", "mereko", "kuch ", "kch ", "bata", "batao", "dikha", "dikhao",
    "chahiye", "chaiye", "mangta", "sasta", "sasti", "mhenga", "mehenga", "mahanga",
    "accha", "achha", "khana", "khaana", "peena", "bacchi", "bacchu", "yaar",
    "jhakaas", "jhakkas", "teekha", "tikha", "chatpata", "tadakta", "fadakta",
    "meetha", "mitha", "daru", "sharab", "bohot", "bahut", "thoda", "aas paas",
    "aas pass", "ke paas", "nazdeek", "najdeek", "khane", "peene",
)


def _looks_hinglish(message: str) -> bool:
    m = f" {message.lower()} "
    return any(t in m for t in _HINGLISH_MARKERS)


def _needs_clarification(message: str) -> bool:
    """Heuristic for vague/short turns that will likely need a chip-question.
    True when the ask is very short (≤4 words) OR uses a vague term — in BOTH
    cases only when no concrete area/location is present (a dish+area ask like
    'biryani in bandra' is already searchable and stays cheap)."""
    m = message.lower().strip()
    if not m:
        return False
    if _has_area(m):
        return False
    word_count = len(m.split())
    if word_count <= 4:
        return True
    return any(t in m for t in _VAGUE_TERMS)


def pick_model(message: str, cheap: str = CHEAP, smart: str = SMART) -> str:
    """Cheap by default; escalate to smart when the turn looks hard (long, or
    many constraints stacked) OR when it's vague/short and likely needs a
    clarifying chip-question — the smart model reliably emits propose_replies
    chips, so routing clarifying turns there guarantees the diner gets chips."""
    m = message.lower()
    constraint_words = ("under ", "over ", "rooftop", "jain", "halal", "vegan",
                        "open now", "tonight", "for ", "people", "near", "bar",
                        "outdoor", "parents", "cheap", "premium")
    hits = sum(1 for w in constraint_words if w in m)
    if len(message) > 90 or hits >= 4:
        return smart
    # Hindi/Hinglish turns → smart (reliable Hinglish reply + refinement re-search).
    if _looks_hinglish(message):
        return smart
    if _needs_clarification(message):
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
            max_tokens=_MAX_TOKENS, timeout=20, max_retries=_MAX_RETRIES,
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
        max_tokens=_MAX_TOKENS, timeout=20, max_retries=_MAX_RETRIES,
    )
