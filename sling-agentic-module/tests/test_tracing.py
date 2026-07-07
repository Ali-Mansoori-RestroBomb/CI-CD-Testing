import json
from src.agent import tracing

def test_trace_turn_writes_jsonl(tmp_path):
    tracing._TURN_TRACE_ENABLED = True
    tracing._TURN_TRACE_DIR = str(tmp_path)
    tracing.trace_turn("r1", "aaj ka sales", model="gpt-5-mini", provider="openai",
                       tools_used=["tool_query_orders"], latency_ms=1234, cached=False, answer="₹720")
    rec = json.loads((tmp_path / "turns.jsonl").read_text().strip().splitlines()[-1])
    assert rec["restaurant_id"] == "r1" and rec["model"] == "gpt-5-mini"
    assert rec["cached"] is False and rec["latency_ms"] == 1234 and rec["tools_used"] == ["tool_query_orders"]

def test_trace_disabled_is_noop(tmp_path):
    tracing._TURN_TRACE_ENABLED = False
    tracing._TURN_TRACE_DIR = str(tmp_path)
    tracing.trace_turn("r1", "q", model="m", provider="p", tools_used=[], latency_ms=1, cached=False)
    assert not (tmp_path / "turns.jsonl").exists()
    tracing._TURN_TRACE_ENABLED = True  # restore
