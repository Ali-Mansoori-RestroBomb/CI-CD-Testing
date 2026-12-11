"""Provider-agnostic, SYNC, fail-fast LLM client for the finder hot path.

The high-volume parse (understand) + explain calls can run on a CHEAP model
(Groq, OpenAI gpt-4o-mini, DeepSeek, or a local server) while the chat concierge
stays on Anthropic. One env switch picks the provider; both branches return the
model's text so the callers are unchanged.

Env:
  FINDER_LLM_PROVIDER   anthropic | openai     (default anthropic)
  FINDER_LLM_MODEL      model id for the chosen provider
                        (default: claude-haiku-4-5-20251001 for anthropic)
  FINDER_LLM_TIMEOUT    per-call timeout seconds (default 8)
  FINDER_LLM_MAX_RETRIES  default 0 (fail fast → rules fallback, no meltdown)

  For provider=openai (any OpenAI-compatible endpoint):
    OPENAI_COMPAT_API_BASE   e.g. https://api.groq.com/openai/v1
                             or   https://api.openai.com/v1
    OPENAI_COMPAT_API_KEY    the provider key
    FINDER_LLM_MODEL         e.g. llama-3.3-70b-versatile  /  gpt-4o-mini

Both clients are reused singletons. max_retries=0 means a 429/timeout raises
immediately and the caller falls back to the deterministic rules path.
"""
import os

PROVIDER = os.environ.get("FINDER_LLM_PROVIDER", "anthropic").lower()
DEFAULT_MODEL = os.environ.get(
    "FINDER_LLM_MODEL",
    "claude-haiku-4-5-20251001" if PROVIDER == "anthropic" else "gpt-4o-mini",
)
_TIMEOUT = float(os.environ.get("FINDER_LLM_TIMEOUT", "8"))
_MAX_RETRIES = int(os.environ.get("FINDER_LLM_MAX_RETRIES", "0"))

_anthropic_client = None
_openai_client = None


def _anthropic():
    global _anthropic_client
    if _anthropic_client is None:
        import anthropic
        # Sling loads .env via pydantic-settings, NOT into os.environ. Read the key
        # from settings first (covers .env AND exported env vars) so the finder's
        # LLM parse/explain don't silently fall back to rules when the key is only
        # in .env — that was making query refinements ('spicy') stop changing the
        # ranking. Mirrors services/finder/concierge_llm.build_concierge_llm.
        from src.config.settings import settings
        key = settings.anthropic_api_key or os.environ.get("ANTHROPIC_API_KEY", "")
        _anthropic_client = anthropic.Anthropic(
            api_key=key or "placeholder",
            timeout=_TIMEOUT, max_retries=_MAX_RETRIES,
        )
    return _anthropic_client


def _openai():
    global _openai_client
    if _openai_client is None:
        from openai import OpenAI
        base = os.environ.get("OPENAI_COMPAT_API_BASE")
        key = os.environ.get("OPENAI_COMPAT_API_KEY", "")
        _openai_client = OpenAI(
            base_url=base or None, api_key=key or "placeholder",
            timeout=_TIMEOUT, max_retries=_MAX_RETRIES,
        )
    return _openai_client


_async_anthropic_client = None


def _async_anthropic():
    global _async_anthropic_client
    if _async_anthropic_client is None:
        import anthropic
        from src.config.settings import settings
        key = settings.anthropic_api_key or os.environ.get("ANTHROPIC_API_KEY", "")
        _async_anthropic_client = anthropic.AsyncAnthropic(
            api_key=key or "placeholder", timeout=_TIMEOUT, max_retries=_MAX_RETRIES,
        )
    return _async_anthropic_client


async def stream_complete(system: str, user: str, max_tokens: int, model: str | None = None):
    """Async-yield text chunks AS THEY GENERATE (first token ~400ms vs ~1-2s for
    the full line) — lets the concierge stream the answer text-first without the
    diner waiting. Anthropic streams natively; other providers yield once."""
    mdl = model or DEFAULT_MODEL
    if PROVIDER == "anthropic":
        async with _async_anthropic().messages.stream(
            model=mdl, max_tokens=max_tokens, system=system,
            messages=[{"role": "user", "content": user}],
        ) as stream:
            async for chunk in stream.text_stream:
                if chunk:
                    yield chunk
        return
    # OpenAI-compat / local: no async stream wired — yield the full text once.
    import asyncio
    text = await asyncio.to_thread(complete, system, user, max_tokens, model)
    if text:
        yield text


def complete(system: str, user: str, max_tokens: int, model: str | None = None) -> str:
    """Return the model's text output. Raises on provider error (callers catch
    and fall back to rules). `model` overrides the env default."""
    mdl = model or DEFAULT_MODEL
    if PROVIDER == "anthropic":
        msg = _anthropic().messages.create(
            model=mdl, max_tokens=max_tokens, system=system,
            messages=[{"role": "user", "content": user}],
        )
        return (msg.content[0].text or "").strip()
    # OpenAI-compatible (Groq / OpenAI / DeepSeek / Together / local Ollama)
    resp = _openai().chat.completions.create(
        model=mdl, max_tokens=max_tokens,
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
    )
    return (resp.choices[0].message.content or "").strip()
