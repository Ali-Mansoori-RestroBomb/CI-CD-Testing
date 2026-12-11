"""Sentry wiring for the brain. Env-gated via settings.sentry_dsn: empty = no-op."""
from __future__ import annotations

import structlog

log = structlog.get_logger()

_initialized = False


def init_sentry() -> bool:
    """Init sentry_sdk only when a DSN is configured. Never raises."""
    global _initialized
    if _initialized:
        return True
    from src.config.settings import settings
    if not settings.sentry_dsn:
        return False
    try:
        import sentry_sdk
        from sentry_sdk.integrations.fastapi import FastApiIntegration
        sentry_sdk.init(
            dsn=settings.sentry_dsn,
            environment=settings.sentry_environment or "development",
            traces_sample_rate=settings.sentry_traces_sample_rate,
            integrations=[FastApiIntegration()],
        )
        _initialized = True
        return True
    except Exception as exc:  # observability must never take down the service
        log.warning("sentry_init_failed", error=str(exc))
        return False
