# tests/test_engine_cutover.py
import inspect
from src.routes import finder as F


def test_concierge_route_uses_engine_run_turn():
    src = inspect.getsource(F.concierge)
    assert "run_turn" in src                      # engine entrypoint wired
    assert "run_concierge(" not in src            # old entrypoint no longer called
