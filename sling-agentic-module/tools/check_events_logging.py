"""Are finder_events actually logging in PROD?

Run this on the box that has the PROD .env (the one the brain uses), e.g.:
    cd /var/www/restrobomb/sling-agentic-module
    source .venv-prod/bin/activate          # prod venv
    python tools/check_events_logging.py

It:
  1. decodes the Supabase key → shows project ref + role (service_role bypasses
     RLS; an anon key gets 'permission denied' — that alone explains a logging gap),
  2. READs finder_events (count, last-48h count, latest timestamp, type breakdown),
  3. WRITEs a probe row, reads it back, deletes it,
and prints a one-line VERDICT. No app imports — just the env + supabase client, so
it works anywhere the prod creds are present.
"""
import base64
import json
import os
from datetime import datetime, timedelta, timezone

# Load .env next to the project if python-dotenv is around (harmless otherwise).
try:
    from dotenv import load_dotenv
    load_dotenv(".env")
except Exception:
    pass

URL = os.environ.get("SUPABASE_URL", "")
KEY = os.environ.get("SUPABASE_SERVICE_KEY", "")
TABLE = "finder_events"
PROBE_TYPE = "__probe_logging_check__"


def _decode_jwt(tok: str) -> dict:
    try:
        payload = tok.split(".")[1]
        payload += "=" * (-len(payload) % 4)          # pad base64
        return json.loads(base64.urlsafe_b64decode(payload))
    except Exception:
        return {}


def main():
    print("=" * 64)
    print("  finder_events logging check")
    print("=" * 64)
    if not URL or not KEY:
        print("✗ SUPABASE_URL / SUPABASE_SERVICE_KEY not set in this env.")
        print("  -> the brain can't log events here. Set them and re-run.")
        return

    # Newer Supabase keys (sb_secret_… / sb_publishable_…) are NOT JWTs.
    # sb_secret_ == full access (good); sb_publishable_ / anon == RLS-limited (bad).
    if KEY.startswith("sb_secret_"):
        role, ref = "secret (full access)", URL.split("//")[-1].split(".")[0]
    elif KEY.startswith(("sb_publishable_", "sbp_")):
        role, ref = "publishable (RLS-limited)", URL.split("//")[-1].split(".")[0]
    else:
        claims = _decode_jwt(KEY)
        role = claims.get("role") or "unknown (key did not decode)"
        ref = claims.get("ref", URL.split("//")[-1].split(".")[0])
    _full = role in ("service_role",) or role.startswith("secret")
    print(f"  project URL : {URL}")
    print(f"  project ref : {ref}")
    print(f"  key type    : {role}   "
          + ("(full access — bypasses RLS ✓)" if _full
             else "(NOT full access — RLS will block writes ✗)"))
    print("-" * 64)

    try:
        from supabase import create_client
    except Exception as e:
        print(f"✗ supabase lib not importable: {e}")
        return
    sb = create_client(URL, KEY)

    read_ok = write_ok = False
    latest = None

    # ── READ ────────────────────────────────────────────────────────────
    try:
        total = sb.table(TABLE).select("event_type", count="exact").limit(1).execute().count
        since = (datetime.now(timezone.utc) - timedelta(hours=48)).isoformat()
        recent = sb.table(TABLE).select("event_type", count="exact").gte(
            "created_at", since).limit(1).execute().count
        last = sb.table(TABLE).select("created_at,event_type").order(
            "created_at", desc=True).limit(1).execute().data
        latest = last[0]["created_at"] if last else None
        read_ok = True
        print(f"  READ  ✓  total rows={total}  last-48h={recent}  latest={latest}")
        rows = sb.table(TABLE).select("event_type").gte("created_at", since).limit(5000).execute().data
        from collections import Counter
        bd = Counter(r.get("event_type") for r in rows)
        if bd:
            print("         last-48h by type: " + ", ".join(f"{t}={c}" for t, c in bd.most_common(12)))
    except Exception as e:
        print(f"  READ  ✗  {str(e)[:90]}")

    # ── WRITE (probe → readback → cleanup) ──────────────────────────────
    probe = {
        "device_id": None, "session_id": "logging-check", "viewer_id": None,
        "event_type": PROBE_TYPE, "restaurant_id": None, "poll_id": None,
        "area": None, "cuisines": None, "query": None, "result_position": None,
        "props": {"probe": True}, "source": "server",
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    try:
        sb.table(TABLE).insert(probe).execute()
        write_ok = True
        print("  WRITE ✓  probe row inserted")
        try:
            back = sb.table(TABLE).select("event_type").eq("event_type", PROBE_TYPE).limit(1).execute().data
            print(f"  READBACK {'✓' if back else '—'}  probe visible={bool(back)}")
        except Exception as e:
            print(f"  READBACK ✗  {str(e)[:60]}")
        try:
            sb.table(TABLE).delete().eq("event_type", PROBE_TYPE).execute()
            print("  CLEANUP ✓  probe row(s) deleted")
        except Exception as e:
            print(f"  CLEANUP ✗ (harmless probe row left): {str(e)[:60]}")
    except Exception as e:
        print(f"  WRITE ✗  {str(e)[:90]}")

    # ── VERDICT ─────────────────────────────────────────────────────────
    print("-" * 64)
    if write_ok and read_ok:
        fresh = "and FRESH (events in the last 48h)" if (latest and latest >= since) else \
                "but NO events in the last 48h — check the brain is emitting"
        print(f"  ✅ VERDICT: events ARE logging {fresh}.")
    elif write_ok and not read_ok:
        print("  ⚠️ VERDICT: WRITES work but READS are blocked (RLS on select).")
        print("     Events log fine; only the admin dashboard reads will fail.")
    else:
        print("  ❌ VERDICT: events are NOT logging (write blocked).")
        if not _full:
            print("     CAUSE: this is not a full-access key — RLS blocks inserts.")
            print("     FIX: set SUPABASE_SERVICE_KEY to the project's service_role")
            print("     (or sb_secret_…) key from Supabase → Project Settings → API.")
        else:
            print("     CAUSE: service_role key but insert denied — a GRANT/RLS policy")
            print("     on finder_events is missing. FIX: grant insert (and select for")
            print("     dashboards) to the service role on finder_events / finder_users.")
    print("=" * 64)


if __name__ == "__main__":
    main()
