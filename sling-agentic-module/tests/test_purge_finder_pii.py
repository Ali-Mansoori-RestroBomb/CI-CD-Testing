"""Tests for scripts/purge_finder_pii.py — pure offline unit tests (no DB)."""
from datetime import datetime, timezone, timedelta

from scripts.purge_finder_pii import cutoff_iso, RETENTION_DAYS, PII_TABLES


def test_cutoff_is_n_days_ago():
    now = datetime(2026, 6, 2, tzinfo=timezone.utc)
    c = cutoff_iso(now=now, days=90)
    assert c == (now - timedelta(days=90)).isoformat()


def test_default_retention_90():
    assert RETENTION_DAYS == 90


def test_pii_tables_listed():
    for t in ("finder_events", "finder_feedback_events", "finder_recommendation_log"):
        assert t in PII_TABLES


def test_cutoff_uses_default_days():
    """cutoff_iso() with explicit days matches manual calc."""
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    assert cutoff_iso(now=now, days=30) == (now - timedelta(days=30)).isoformat()


def test_purge_calls_delete_on_each_table():
    """purge() iterates all PII_TABLES and calls .delete().lt().execute() once each."""
    from scripts.purge_finder_pii import purge

    class FakeResult:
        data = [{"id": 1}, {"id": 2}]

    class FakeChain:
        def delete(self):
            return self
        def lt(self, col, val):
            self._col = col
            self._val = val
            return self
        def execute(self):
            return FakeResult()

    calls = {}

    class FakeSb:
        def table(self, name):
            calls[name] = True
            return FakeChain()

    results = purge(FakeSb())
    for t in PII_TABLES:
        assert t in results, f"table {t} not in results"
        assert results[t] == 2, f"expected 2 deleted rows for {t}, got {results[t]}"


def test_purge_handles_error_per_table():
    """purge() catches exceptions per-table and returns error string, not raise."""
    from scripts.purge_finder_pii import purge, PII_TABLES

    class BoomChain:
        def delete(self):
            return self
        def lt(self, col, val):
            return self
        def execute(self):
            raise RuntimeError("connection refused")

    class BoomSb:
        def table(self, name):
            return BoomChain()

    results = purge(BoomSb())
    for t in PII_TABLES:
        assert "error" in results[t]
