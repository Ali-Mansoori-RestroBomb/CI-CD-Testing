import pytest

from src.observability import init_sentry
from src import observability


@pytest.fixture(autouse=True)
def _reset_sentry_initialized():
    """Reset module-level _initialized flag before and after each test for isolation."""
    observability._initialized = False
    yield
    observability._initialized = False


def test_init_sentry_noop_without_dsn(monkeypatch):
    from src.config import settings as settings_mod
    monkeypatch.setattr(settings_mod.settings, "sentry_dsn", "", raising=False)
    assert init_sentry() is False


def test_init_sentry_enabled_with_dsn(monkeypatch):
    """Test with mocked sentry_sdk.init to avoid real initialization."""
    from src.config import settings as settings_mod
    monkeypatch.setattr(
        settings_mod.settings, "sentry_dsn",
        "https://examplePublicKey@o0.ingest.sentry.io/0", raising=False,
    )
    monkeypatch.setattr(settings_mod.settings, "sentry_traces_sample_rate", 0.1, raising=False)

    # Mock sentry_sdk.init to prevent real client initialization
    called = {}
    import sentry_sdk
    monkeypatch.setattr(
        sentry_sdk,
        "init",
        lambda **kw: called.setdefault("kw", kw),
    )

    assert init_sentry() is True
    assert called["kw"]["dsn"].startswith("https://")


def test_noop_after_reset(monkeypatch):
    """Prove order-independence: reset makes noop reliable even after enabled test."""
    from src.config import settings as settings_mod
    monkeypatch.setattr(settings_mod.settings, "sentry_dsn", "", raising=False)
    # Fixture resets _initialized before this test, so even if enabled test ran first,
    # this should still return False
    assert init_sentry() is False
