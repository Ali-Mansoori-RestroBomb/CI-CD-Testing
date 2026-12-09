"""Finder service health check test.

Verifies that GET /finder/healthz returns 200 with the expected body.
This is a minimal smoke test — no DB, no LLM calls required.
"""

from __future__ import annotations

import pytest


def test_finder_healthz(client):
    res = client.get("/finder/healthz")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["service"] == "finder"
