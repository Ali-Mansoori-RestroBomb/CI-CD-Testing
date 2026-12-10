"""CONTRIB-1 security fix tests.

Verifies that first-party ranking signals count ONLY authenticated
contributions (rows with a non-null auth_user_id), not raw device-based
user_id rows that can be rotated by an attacker to inflate rank.

Two invariants tested:
1. prefetch_first_party — counts only distinct auth_user_id (null rows ignored).
2. _first_party_tag_counts (trending) — tag rows without auth_user_id are not counted.
"""
import time
from unittest.mock import MagicMock, patch

import pytest

import src.services.finder.scoring as scoring_mod
from src.services.finder.scoring import (
    _fp_cache,
    prefetch_first_party,
    _first_party_lift,
)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _fake_sb(rows: list[dict]) -> MagicMock:
    """Build a fake supabase-py client that returns *rows* for any
    table().select()...execute() chain."""
    sb = MagicMock()
    chain = MagicMock()
    # Every chained method returns the same mock so any filter chain works.
    chain.select.return_value = chain
    chain.in_.return_value = chain
    chain.not_.return_value = chain
    chain.is_.return_value = chain
    chain.filter.return_value = chain
    chain.limit.return_value = chain
    execute_result = MagicMock()
    execute_result.data = rows
    chain.execute.return_value = execute_result
    sb.table.return_value = chain
    return sb


def _clear_fp_cache():
    """Wipe the module-level _fp_cache so each test starts clean."""
    _fp_cache.clear()
    # Also reset the singleton so monkeypatching _sb_client works cleanly.
    scoring_mod._sb_singleton = None


# ---------------------------------------------------------------------------
# Test 1 — null auth_user_id rows must NOT count
# ---------------------------------------------------------------------------

def test_prefetch_ignores_null_auth_user_id():
    """Rows with auth_user_id=None (unauthenticated / pre-CONTRIB-1 legacy)
    must not be counted in the first-party lift signal."""
    _clear_fp_cache()

    rows = [
        # authenticated contribution
        {"restaurant_id": "slug-A", "auth_user_id": "auth-1", "user_id": "dev-1"},
        # unauthenticated — should be ignored
        {"restaurant_id": "slug-A", "auth_user_id": None, "user_id": "dev-2"},
        {"restaurant_id": "slug-A", "auth_user_id": None, "user_id": "dev-3"},
    ]
    fake_sb = _fake_sb(rows)

    with patch.object(scoring_mod, "_sb_client", return_value=fake_sb):
        prefetch_first_party(["slug-A"])

    # Only 1 distinct auth_user_id → lift = min(3.0, 1/10) = 0.1
    lift = _first_party_lift("slug-A")
    assert lift == pytest.approx(0.1, abs=1e-9), (
        f"Expected 0.1 (1 authed user / 10), got {lift}. "
        "Null-auth_user_id rows must not inflate the signal."
    )


# ---------------------------------------------------------------------------
# Test 2 — two rows with the SAME auth_user_id count as ONE contributor
# ---------------------------------------------------------------------------

def test_prefetch_deduplicates_same_auth_user_id():
    """A single authenticated user submitting 5 feedback events must count
    as ONE contributor, not five — even if each event has a different device
    user_id (the attacker rotation pattern)."""
    _clear_fp_cache()

    rows = [
        # Same auth user, 5 different device IDs
        {"restaurant_id": "slug-B", "auth_user_id": "auth-X", "user_id": "dev-A"},
        {"restaurant_id": "slug-B", "auth_user_id": "auth-X", "user_id": "dev-B"},
        {"restaurant_id": "slug-B", "auth_user_id": "auth-X", "user_id": "dev-C"},
        {"restaurant_id": "slug-B", "auth_user_id": "auth-X", "user_id": "dev-D"},
        {"restaurant_id": "slug-B", "auth_user_id": "auth-X", "user_id": "dev-E"},
    ]
    fake_sb = _fake_sb(rows)

    with patch.object(scoring_mod, "_sb_client", return_value=fake_sb):
        prefetch_first_party(["slug-B"])

    # Still only 1 distinct auth_user_id → lift = 0.1 (NOT 0.5 from 5 raw rows)
    lift = _first_party_lift("slug-B")
    assert lift == pytest.approx(0.1, abs=1e-9), (
        f"Expected 0.1 (1 distinct authed user / 10), got {lift}. "
        "Device-id rotation by one user must not inflate the signal."
    )


# ---------------------------------------------------------------------------
# Test 3 — multiple distinct authenticated users accumulate correctly
# ---------------------------------------------------------------------------

def test_prefetch_counts_multiple_distinct_auth_users():
    """10 distinct authenticated users → lift = min(3.0, 10/10) = 1.0."""
    _clear_fp_cache()

    rows = [
        {"restaurant_id": "slug-C", "auth_user_id": f"auth-{i}", "user_id": f"dev-{i}"}
        for i in range(10)
    ]
    fake_sb = _fake_sb(rows)

    with patch.object(scoring_mod, "_sb_client", return_value=fake_sb):
        prefetch_first_party(["slug-C"])

    lift = _first_party_lift("slug-C")
    assert lift == pytest.approx(1.0, abs=1e-9), (
        f"Expected 1.0 (10 distinct authed users / 10), got {lift}."
    )


# ---------------------------------------------------------------------------
# Test 4 — mixed: some rows have auth_user_id, some are null
# ---------------------------------------------------------------------------

def test_prefetch_mixed_rows_only_auth_counted():
    """3 authenticated rows + 7 unauthenticated → lift = 0.3."""
    _clear_fp_cache()

    rows = (
        [{"restaurant_id": "slug-D", "auth_user_id": f"auth-{i}", "user_id": f"dA-{i}"}
         for i in range(3)]
        + [{"restaurant_id": "slug-D", "auth_user_id": None, "user_id": f"dN-{i}"}
           for i in range(7)]
    )
    fake_sb = _fake_sb(rows)

    with patch.object(scoring_mod, "_sb_client", return_value=fake_sb):
        prefetch_first_party(["slug-D"])

    lift = _first_party_lift("slug-D")
    assert lift == pytest.approx(0.3, abs=1e-9), (
        f"Expected 0.3 (3 authed / 10), got {lift}."
    )


# ---------------------------------------------------------------------------
# Test 5 — trending: _first_party_tag_counts must ignore null auth_user_id rows
# ---------------------------------------------------------------------------

def test_trending_tag_counts_ignores_null_auth_user_id():
    """_first_party_tag_counts must only count tag rows where auth_user_id
    is not null.  Unauthenticated tags (auth_user_id=None) must be excluded."""
    import asyncio
    from unittest.mock import AsyncMock, patch as _patch
    import src.services.finder.trending as trending_mod

    # Fake rows: 2 authed tags + 3 unauthenticated tags for slug-T1
    rows = [
        {"restaurant_id": "slug-T1", "type": "tag", "auth_user_id": "auth-1", "created_at": "2099-01-01T00:00:00+00:00"},
        {"restaurant_id": "slug-T1", "type": "tag", "auth_user_id": "auth-2", "created_at": "2099-01-01T00:00:00+00:00"},
        {"restaurant_id": "slug-T1", "type": "tag", "auth_user_id": None,     "created_at": "2099-01-01T00:00:00+00:00"},
        {"restaurant_id": "slug-T1", "type": "tag", "auth_user_id": None,     "created_at": "2099-01-01T00:00:00+00:00"},
        {"restaurant_id": "slug-T1", "type": "tag", "auth_user_id": None,     "created_at": "2099-01-01T00:00:00+00:00"},
    ]

    fake_sb = MagicMock()
    chain = MagicMock()
    chain.select.return_value = chain
    chain.in_.return_value = chain
    chain.eq.return_value = chain
    chain.gte.return_value = chain
    chain.not_.return_value = chain
    chain.is_.return_value = chain
    chain.filter.return_value = chain
    chain.limit.return_value = chain
    execute_result = MagicMock()
    execute_result.data = rows
    chain.execute.return_value = execute_result
    fake_sb.table.return_value = chain

    with _patch("supabase.create_client", return_value=fake_sb), \
         _patch.dict("os.environ", {
             "SUPABASE_URL": "http://fake",
             "SUPABASE_SERVICE_KEY": "fake-key",
             "FINDER_ANALYTICS_STORE": "supabase",
         }):
        # asyncio.run gives a fresh loop — isolation-safe under pytest-asyncio's
        # managed loop (get_event_loop().run_until_complete pollutes the batch).
        counts = asyncio.run(
            trending_mod._first_party_tag_counts(["slug-T1"])
        )

    assert counts.get("slug-T1", 0) == 2, (
        f"Expected 2 (authed-only tags), got {counts.get('slug-T1', 0)}. "
        "Null-auth_user_id tag rows must not count toward trending signal."
    )
