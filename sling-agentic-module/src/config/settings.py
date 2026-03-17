"""RestroBomb Brain configuration — Pydantic settings from environment."""

from __future__ import annotations

from pydantic_settings import BaseSettings, SettingsConfigDict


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

    # Redis (optional; Node.js uses for cache, brain can use for rate limits)
    redis_url: str = "redis://localhost:6379"

    # Anthropic / Claude (primary LLM for RestroBomb)
    anthropic_api_key: str = ""
    primary_model: str = "claude-3-5-haiku-20241022"
    smart_model: str = "claude-sonnet-4-20250514"

    # Brain service
    brain_port: int = 8080
    brain_host: str = "127.0.0.1"
    llm_session_budget_usd: float = 0.50

    # Existing Sling agent settings (for LangGraph nodes)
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


settings = Settings()
