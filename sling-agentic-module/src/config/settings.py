"""RestroBomb Brain configuration — Pydantic settings from environment."""

from __future__ import annotations

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEPRECATED_PRIMARY_MODELS = {
    # Anthropic returns 404 for many accounts on this id; prefer Haiku 4.5
    "claude-3-5-haiku-20241022": "claude-haiku-4-5-20251001",
}


class Settings(BaseSettings):
    """Brain service settings. Loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Supabase / PostgreSQL (required for LangGraph + brain tables)
    database_url: str = ""
    supabase_url: str = ""
    supabase_service_key: str = ""

    # MongoDB (read-only for restaurant tools)
    mongodb_uri: str = "mongodb://localhost:27017"
    # Set to true on macOS if SSL cert verification fails for Atlas
    mongodb_tls_skip_verify: bool = False

    # Finder analytics backend: "mongo" (default) | "supabase" (rollback).
    # MUST be read via settings, not os.environ — the brain has no load_dotenv
    # and no EnvironmentFile, so an env-only/.env value never reaches os.environ.
    finder_analytics_store: str = "mongo"

    # Finder taste memory: capture per-device taste profile + apply soft nudges.
    # Off by default — set FINDER_TASTE_MEMORY=true to enable.
    finder_taste_memory: bool = False

    # Redis (optional; Node.js uses for cache, brain can use for rate limits)
    redis_url: str = "redis://localhost:6379"

    # Anthropic / Claude (primary LLM for RestroBomb)
    anthropic_api_key: str = ""
    # OpenAI (concierge cheap-tier default is gpt-4o-mini). Read from settings —
    # the app loads .env into this object, NOT os.environ, so env-only won't reach it.
    openai_api_key: str = ""
    openai_compat_api_base: str = ""
    # OpenAI fallback for when Anthropic is down / out of credit (Sling switches over mid-turn).
    openai_fallback_model: str = "gpt-5"
    # Operations/lookups tier — cheap GPT for tool-calling grunt work; only reasoning stays on Sonnet.
    openai_ops_model: str = "gpt-5-mini"
    # OpenWeatherMap — powers Sling's weather-aware upsell. Read from settings (.env loads here,
    # NOT os.environ). Empty = weather factor stays neutral, everything else still works.
    weather_api_key: str = ""
    # Use a model id your Anthropic key supports (Haiku 4.5; older claude-3-5-haiku-20241022 may 404)
    primary_model: str = "claude-haiku-4-5-20251001"
    smart_model: str = "claude-sonnet-5"

    @field_validator("primary_model", mode="after")
    @classmethod
    def map_deprecated_primary_model(cls, v: str) -> str:
        return _DEPRECATED_PRIMARY_MODELS.get(v, v)

    @field_validator("smart_model", mode="after")
    @classmethod
    def map_deprecated_smart_model(cls, v: str) -> str:
        # Old defaults/env values pointed at non-existent Sonnet IDs (404). Map to the live Sonnet.
        return "claude-sonnet-5" if v in {"claude-sonnet-4-20250514", "claude-sonnet-4-6", "claude-sonnet-4"} else v

    # Brain service
    brain_port: int = 8080
    brain_host: str = "127.0.0.1"
    llm_session_budget_usd: float = 0.50

    # Node internal API — write tools (must match server BRAIN_INTERNAL_SECRET)
    node_internal_url: str = "http://127.0.0.1:5000"
    node_internal_secret: str = ""

    # Existing Sling agent settings (for LangGraph nodes)
    # Opt-in: route the agent chain through local Ollama FIRST (for dev boxes
    # actually running Ollama). Default off — production is Anthropic-only and
    # an Ollama-first chain burns failed connection attempts before every reply.
    prefer_local_llm: bool = False
    local_api_base: str = "http://localhost:11434"
    assistant_max_response_tokens: int = 2048
    assistant_context_window: int = 128000
    fallback_model: str = "llama3.2:3b"
    cloud_fallback_model: str = "claude-sonnet-4-20250514"

    # Langfuse tracing (disabled by default)
    langfuse_enabled: bool = False
    langfuse_public_key: str = ""
    langfuse_secret_key: str = ""
    langfuse_host: str = "https://cloud.langfuse.com"

    # Sentry error monitoring — leave sentry_dsn empty to disable (no-op).
    sentry_dsn: str = ""
    sentry_environment: str = ""
    sentry_traces_sample_rate: float = 0.1


settings = Settings()
