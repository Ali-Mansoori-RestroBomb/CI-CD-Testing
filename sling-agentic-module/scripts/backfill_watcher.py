"""Watcher/supervisor that auto-starts the about-backfill once the live scrape ends.

Single-purpose, runnable unattended:

  1. WAIT for the current scrape to finish. The "current scrape" is the
     `seed_categories --luxury --affluent` orchestrator plus its
     `google-maps-scraper` workers. We poll the process list and require the
     scrape to be ABSENT for several CONSECUTIVE polls (debounce) before we
     consider it done — a single missing poll is often just a worker restarting
     between category queries, and we must not false-start the backfill then.

  2. LAUNCH `backfill_about.py --all-areas --queries full` and SUPERVISE it.
     The backfill is idempotent + resumable (`aboutFetchedAt` + per-area
     `__about_backfill__` checkpoints), so a crash is safe to restart. We re-run
     on any non-zero exit, up to `max_restarts` total attempts.

  3. LOG progress to stdout AND a logfile.

Design: the two decision points are PURE, testable functions
(`scrape_is_running`, `should_start_backfill`). The impure runner
(`watch_and_run`) injects `ps_fn`, `run_fn`, `sleep_fn` so tests drive it with
zero real processes / subprocesses / sleeps.
"""
import argparse
import logging
import subprocess
import sys

log = logging.getLogger("backfill_watcher")

DEFAULT_LOGFILE = "/tmp/about_backfill_watcher.log"


# ── Pure decision functions ─────────────────────────────────────────────────
def scrape_is_running(process_list: list[str]) -> bool:
    """True if ANY command string matches the live scrape.

    Matches either:
      - a `seed_categories` orchestrator started with `--luxury`/`--affluent`, OR
      - any `google-maps-scraper` worker (a lone worker still means a scrape is
        in flight).
    Plain substring checks — caller passes the `ps`-style command list.
    """
    for c in process_list:
        if "seed_categories" in c and ("--luxury" in c or "--affluent" in c):
            return True
        if "google-maps-scraper" in c:
            return True
    return False


def should_start_backfill(consecutive_clear: int, threshold: int = 3) -> bool:
    """Only start once the scrape has been absent for `threshold` consecutive
    polls. Debounces against a worker restarting between queries."""
    return consecutive_clear >= threshold


# ── Backfill command builder ────────────────────────────────────────────────
def build_backfill_cmd(queries: str = "full", concurrency: int = 2) -> list[str]:
    """argv for `python -m scripts.backfill_about --all-areas ...` (resumable)."""
    return [
        sys.executable,
        "-m",
        "scripts.backfill_about",
        "--all-areas",
        "--queries",
        queries,
        "--concurrency",
        str(concurrency),
    ]


# ── Default injectables (live mode) ─────────────────────────────────────────
def _default_ps_fn() -> list[str]:
    """Return the current process command lines via `ps ax -o command=`."""
    out = subprocess.run(
        ["ps", "ax", "-o", "command="],
        capture_output=True,
        text=True,
        check=False,
    )
    return [line for line in out.stdout.splitlines() if line.strip()]


# ── Impure supervisor (everything injected) ─────────────────────────────────
def watch_and_run(
    *,
    ps_fn=None,
    run_fn=None,
    sleep_fn=None,
    poll_interval: int = 300,
    clear_threshold: int = 3,
    max_restarts: int = 5,
    queries: str = "full",
    concurrency: int = 2,
    dry_run: bool = False,
) -> int:
    """Wait for the scrape to finish (debounced), then supervise the backfill.

    Returns the final return code of the backfill (0 on success), or 0 for a
    dry run. All side-effecting dependencies are injected for tests.
    """
    ps_fn = ps_fn or _default_ps_fn
    run_fn = run_fn or subprocess.run
    sleep_fn = sleep_fn or __import__("time").sleep

    # ── Phase 1: wait for the scrape to finish (debounced) ──
    consecutive_clear = 0
    log.info(
        "watcher armed: waiting for scrape to clear for %d consecutive polls "
        "(poll every %ds)",
        clear_threshold,
        poll_interval,
    )
    while True:
        procs = ps_fn()
        if scrape_is_running(procs):
            if consecutive_clear:
                log.info("scrape still running (clear-counter reset from %d)", consecutive_clear)
            consecutive_clear = 0
        else:
            consecutive_clear += 1
            log.info(
                "scrape absent (%d/%d consecutive clear polls)",
                consecutive_clear,
                clear_threshold,
            )
        if should_start_backfill(consecutive_clear, clear_threshold):
            log.info("scrape confirmed finished — starting backfill")
            break
        sleep_fn(poll_interval)

    cmd = build_backfill_cmd(queries=queries, concurrency=concurrency)

    if dry_run:
        log.info("[dry-run] would run: %s", " ".join(cmd))
        return 0

    # ── Phase 2: supervise the (resumable) backfill — restart on crash ──
    last_rc = 1
    for attempt in range(1, max_restarts + 1):
        log.info("backfill attempt %d/%d: %s", attempt, max_restarts, " ".join(cmd))
        result = run_fn(cmd)
        last_rc = getattr(result, "returncode", 0)
        if last_rc == 0:
            log.info("backfill completed successfully on attempt %d", attempt)
            return 0
        log.warning(
            "backfill exited non-zero (%s) on attempt %d/%d", last_rc, attempt, max_restarts
        )
        if attempt < max_restarts:
            sleep_fn(poll_interval)
    log.error("backfill failed after %d attempts; giving up", max_restarts)
    return last_rc


# ── CLI ─────────────────────────────────────────────────────────────────────
def _configure_logging(logfile: str) -> None:
    handlers = [logging.StreamHandler(sys.stdout), logging.FileHandler(logfile)]
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        handlers=handlers,
        force=True,
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Wait for the live scrape to finish, then auto-start + "
        "supervise the about-backfill."
    )
    parser.add_argument(
        "--poll-interval",
        type=int,
        default=300,
        help="Seconds between process-list polls / restart backoff (default 300)",
    )
    parser.add_argument(
        "--clear-threshold",
        type=int,
        default=3,
        help="Consecutive scrape-absent polls required before starting (default 3)",
    )
    parser.add_argument(
        "--max-restarts",
        type=int,
        default=5,
        help="Max total backfill attempts (resumable, so restarts are safe)",
    )
    parser.add_argument(
        "--queries",
        choices=("full", "broad"),
        default="full",
        help="Passed through to backfill_about --queries (default full)",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=2,
        help="Passed through to backfill_about --concurrency (default 2)",
    )
    parser.add_argument(
        "--logfile", default=DEFAULT_LOGFILE, help=f"Log file (default {DEFAULT_LOGFILE})"
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Log the backfill command instead of running it (still waits for the scrape)",
    )
    args = parser.parse_args()

    _configure_logging(args.logfile)
    log.info("backfill_watcher starting (logfile=%s)", args.logfile)
    rc = watch_and_run(
        poll_interval=args.poll_interval,
        clear_threshold=args.clear_threshold,
        max_restarts=args.max_restarts,
        queries=args.queries,
        concurrency=args.concurrency,
        dry_run=args.dry_run,
    )
    log.info("backfill_watcher exiting (rc=%d)", rc)
    return rc


if __name__ == "__main__":
    sys.exit(main())
