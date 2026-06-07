"""Tests for scripts/backfill_watcher — the about-backfill supervisor.

Pure decision functions are the priority. The impure runner is tested with
fully-injected dependencies (ps_fn / run_fn / sleep_fn) so nothing real runs.
"""
import sys
from types import SimpleNamespace

from scripts.backfill_watcher import (
    scrape_is_running,
    should_start_backfill,
    watch_and_run,
)


# ── scrape_is_running (pure) ────────────────────────────────────────────────
def test_detects_running_scrape():
    procs = [
        "python -m scripts.seed_categories --luxury --affluent",
        "google-maps-scraper -input q.txt -extra-reviews",
    ]
    assert scrape_is_running(procs) is True


def test_clear_when_no_scrape():
    procs = ["python -m uvicorn src.app:app", "node server.js"]
    assert scrape_is_running(procs) is False


def test_lone_worker_still_counts_as_running():
    assert scrape_is_running(["/Users/x/go/bin/google-maps-scraper -input q.txt"]) is True


def test_seed_categories_without_flags_does_not_count():
    # a seed_categories run that is NOT the luxury/affluent scrape shouldn't match
    assert scrape_is_running(["python -m scripts.seed_categories --area bandra"]) is False


def test_only_affluent_flag_counts():
    assert scrape_is_running(["python -m scripts.seed_categories --affluent"]) is True


def test_empty_list_is_not_running():
    assert scrape_is_running([]) is False


# ── should_start_backfill (pure) ────────────────────────────────────────────
def test_debounce_threshold():
    assert should_start_backfill(2, threshold=3) is False
    assert should_start_backfill(3, threshold=3) is True


def test_debounce_above_threshold_still_starts():
    assert should_start_backfill(5, threshold=3) is True


def test_debounce_default_threshold():
    assert should_start_backfill(2) is False
    assert should_start_backfill(3) is True


# ── watch_and_run (impure, fully injected) ──────────────────────────────────
def test_watch_and_run_launches_backfill_after_debounced_clear():
    """Scrape present for 2 polls, then absent. With threshold=3 the backfill
    must launch exactly once after 3 consecutive clear polls, with the expected
    argv."""
    poll_seq = [
        ["python -m scripts.seed_categories --luxury --affluent"],  # running
        ["python -m scripts.seed_categories --luxury --affluent"],  # running
        ["python -m uvicorn src.app:app"],  # clear 1
        ["python -m uvicorn src.app:app"],  # clear 2
        ["python -m uvicorn src.app:app"],  # clear 3 -> start
    ]
    calls = iter(poll_seq)
    ps_calls = {"n": 0}

    def fake_ps():
        ps_calls["n"] += 1
        return next(calls)

    run_args = []

    def fake_run(argv, **kwargs):
        run_args.append(argv)
        return SimpleNamespace(returncode=0)

    sleeps = []

    watch_and_run(
        ps_fn=fake_ps,
        run_fn=fake_run,
        sleep_fn=sleeps.append,
        poll_interval=0,
        clear_threshold=3,
        max_restarts=5,
        queries="full",
        concurrency=2,
    )

    # backfill launched exactly once (exit 0, no restart)
    assert len(run_args) == 1
    argv = run_args[0]
    assert argv[0] == sys.executable
    assert argv[1:] == [
        "-m",
        "scripts.backfill_about",
        "--all-areas",
        "--queries",
        "full",
        "--concurrency",
        "2",
    ]


def test_watch_and_run_restarts_on_crash():
    """A non-zero exit re-runs the (resumable) backfill, up to max_restarts."""
    # scrape already gone -> need clear_threshold clear polls to start
    clear = ["python -m uvicorn src.app:app"]
    ps_seq = iter([clear, clear, clear])

    runs = {"n": 0}

    def fake_run(argv, **kwargs):
        runs["n"] += 1
        # fail twice, then succeed
        rc = 1 if runs["n"] < 3 else 0
        return SimpleNamespace(returncode=rc)

    watch_and_run(
        ps_fn=lambda: next(ps_seq),
        run_fn=fake_run,
        sleep_fn=lambda _s: None,
        poll_interval=0,
        clear_threshold=3,
        max_restarts=5,
    )

    assert runs["n"] == 3  # 2 failures + 1 success


def test_watch_and_run_gives_up_after_max_restarts():
    clear = ["idle"]
    ps_seq = iter([clear, clear, clear])
    runs = {"n": 0}

    def always_fail(argv, **kwargs):
        runs["n"] += 1
        return SimpleNamespace(returncode=1)

    watch_and_run(
        ps_fn=lambda: next(ps_seq),
        run_fn=always_fail,
        sleep_fn=lambda _s: None,
        poll_interval=0,
        clear_threshold=3,
        max_restarts=2,
    )

    assert runs["n"] == 2  # initial attempt counted within max_restarts cap


def test_watch_and_run_resets_counter_when_scrape_reappears():
    """A transient clear gap (worker restarting between queries) must NOT trigger
    a false start: the counter resets when the scrape reappears."""
    seq = [
        ["idle"],  # clear 1
        ["idle"],  # clear 2
        ["google-maps-scraper -input q.txt"],  # reappears -> reset
        ["idle"],  # clear 1 again
        ["idle"],  # clear 2
        ["idle"],  # clear 3 -> start
    ]
    it = iter(seq)
    runs = []

    watch_and_run(
        ps_fn=lambda: next(it),
        run_fn=lambda argv, **kw: runs.append(argv) or SimpleNamespace(returncode=0),
        sleep_fn=lambda _s: None,
        poll_interval=0,
        clear_threshold=3,
        max_restarts=1,
    )

    assert len(runs) == 1  # started only after the 3 *consecutive* clear polls
