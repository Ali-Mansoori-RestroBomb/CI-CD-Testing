from src.observability import init_sentry


def test_init_sentry_noop_without_dsn(monkeypatch):
    from src.config import settings as settings_mod
    monkeypatch.setattr(settings_mod.settings, "sentry_dsn", "", raising=False)
    assert init_sentry() is False


def test_init_sentry_enabled_with_dsn(monkeypatch):
    from src.config import settings as settings_mod
    monkeypatch.setattr(
        settings_mod.settings, "sentry_dsn",
        "https://examplePublicKey@o0.ingest.sentry.io/0", raising=False,
    )
    monkeypatch.setattr(settings_mod.settings, "sentry_traces_sample_rate", 0.1, raising=False)
    assert init_sentry() is True
