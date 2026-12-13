#!/usr/bin/env bash
# enrich_daily.sh — nightly catalog refresh hook.
#
# Picks up the next batch of pending FinderRestaurant docs (those that
# came in from a recent scrape but have no LLM-derived vibe tags yet)
# and runs them through ENRICH_PROVIDER. Idempotent; safe to re-run.
#
# Schedule via crontab (operator host), e.g.:
#   30 3 * * * /Users/dashdub/.../sling-agentic-module/scripts/enrich_daily.sh
#
# Or via systemd timer / GitHub Actions / fly cron / any scheduler that
# can fire a shell command. Single-instance: the script holds a flock
# so a long-running run doesn't get clobbered by the next tick.

set -euo pipefail

# Resolve the dir this script lives in, then cd to the sling-agentic-module
# root (its parent). That's the only path that PYTHONPATH=. expects.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SLING_ROOT="$(dirname "$SCRIPT_DIR")"
cd "$SLING_ROOT"

LOCKFILE="${LOCKFILE:-/tmp/restrobomb-enrich.lock}"
LIMIT="${ENRICH_LIMIT:-800}"        # nightly cap (claude haiku ~ $1.50 at 800)
RPS="${ENRICH_RPS:-5}"               # rate to provider
LOG="${ENRICH_LOG:-/tmp/restrobomb-enrich-$(date +%Y%m%d).log}"
PYTHON="${PYTHON:-/usr/local/bin/python3.10}"

# Source env. Honour an alternative path via ENV_FILE.
ENV_FILE="${ENV_FILE:-$SLING_ROOT/.env}"
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

echo "[$(date -u +%FT%TZ)] starting enrich_daily (limit=$LIMIT rps=$RPS provider=${ENRICH_PROVIDER:-anthropic})" | tee -a "$LOG"

# flock prevents the next cron tick from running if the current one is
# still going (e.g. cold-start day with thousands of pending docs).
exec {LOCKFD}>"$LOCKFILE"
if ! flock -n "$LOCKFD"; then
  echo "[$(date -u +%FT%TZ)] another enrich is already running; exiting" | tee -a "$LOG"
  exit 0
fi

PYTHONPATH=. "$PYTHON" -m scripts.enrich_pending \
  --google-only \
  --limit "$LIMIT" \
  --rps "$RPS" \
  2>&1 | tee -a "$LOG"

echo "[$(date -u +%FT%TZ)] done" | tee -a "$LOG"
