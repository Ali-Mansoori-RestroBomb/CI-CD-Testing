# sling-agentic-module/tests/test_training_aggregator.py
import pytest
from datetime import datetime, timezone
from src.orchestrator.training_aggregator import aggregate_and_persist
from src.services.boundary import CanonicalOrder, CanonicalOrderLine, K_ANONYMITY_MIN

class FakeSupabase:
    def __init__(self):
        self.calls: list[tuple[str, tuple]] = []
    async def execute(self, query, *params):
        self.calls.append(("execute", (query, params)))
    async def executemany(self, query, rows):
        self.calls.append(("executemany", (query, list(rows))))

def _make_orders(n=K_ANONYMITY_MIN):
    return [
        CanonicalOrder(
            restaurant_id='r1',
            placed_at=datetime(2026, 5, 28, 14, 0, 0, tzinfo=timezone.utc),
            channel='dinein',
            source_pos='petpooja',
            lines=[CanonicalOrderLine(item_id='i1', category='c1', qty=1, unit_price=10.0, line_total=10.0)],
        )
        for _ in range(n)
    ]

@pytest.mark.asyncio
async def test_aggregate_and_persist_empty_input():
    fake = FakeSupabase()
    out = await aggregate_and_persist([], fake)
    assert out['writtenAggregates'] == 0
    assert fake.calls == []

@pytest.mark.asyncio
async def test_aggregate_and_persist_below_k_anonymity_drops():
    fake = FakeSupabase()
    out = await aggregate_and_persist(_make_orders(K_ANONYMITY_MIN - 1), fake)
    assert out['writtenAggregates'] == 0
    assert out['droppedByKAnonymity'] == K_ANONYMITY_MIN - 1
    assert fake.calls == []

@pytest.mark.asyncio
async def test_aggregate_and_persist_writes_when_above_k():
    fake = FakeSupabase()
    out = await aggregate_and_persist(_make_orders(K_ANONYMITY_MIN), fake)
    assert out['writtenAggregates'] == 1
    # one DELETE then one executemany
    assert len(fake.calls) == 2
    assert fake.calls[0][0] == 'execute'
    assert 'DELETE FROM training_aggregates' in fake.calls[0][1][0]
    assert fake.calls[1][0] == 'executemany'
    assert 'INSERT INTO training_aggregates' in fake.calls[1][1][0]
