"""Miss-mining flywheel (the scale answer to vocab lists): every place the
understanding layer or the ranking disappointed a real diner becomes an EVAL
CASE or a prompt few-shot — never another regex entry.

Reads finder_events READ-ONLY via DATABASE_URL (the REST key lacks grants on
some envs). Run weekly before triage:

  PYTHONPATH=. <venv-python> tools/mine_misses.py            # last 7 days
  PYTHONPATH=. <venv-python> tools/mine_misses.py 30         # last 30 days

Signals mined:
  parse_fallback   the LLM understanding layer degraded to rules (server-side)
  no_match         the engine had nothing for the ask
  rail_reject      a diner said 'not this' to a served pick
  concierge_reject same, from the chat card
  quick refines    refine_used bursts right after recommend_shown

Triage rule: each surfaced query goes ONE of three ways —
  1. golden case  -> tools/golden_cases.json (engine/ranking gap)
  2. few-shot     -> the v3 / parse prompt (understanding gap)
  3. catalog fix  -> tagging/enrichment gap (the data was wrong or missing)
"""
import os
import sys

from dotenv import load_dotenv

load_dotenv(".env")

DAYS = int(sys.argv[1]) if len(sys.argv) > 1 else 7


def main() -> None:
    import psycopg

    url = os.environ.get("DATABASE_URL")
    if not url:
        print("DATABASE_URL missing in .env")
        sys.exit(1)

    with psycopg.connect(url) as conn, conn.cursor() as cur:
        print(f"── miss report · last {DAYS} days "
              f"────────────────────────────────────────")

        # Volume per miss signal, per day.
        cur.execute(
            """
            SELECT event_type,
                   (created_at AT TIME ZONE 'Asia/Kolkata')::date AS d,
                   count(*)
            FROM finder_events
            WHERE event_type IN ('parse_fallback','no_match','rail_reject',
                                 'concierge_reject','coverage_miss')
              AND created_at > now() - make_interval(days => %s)
            GROUP BY 1, 2 ORDER BY 2 DESC, 1
            """,
            (DAYS,),
        )
        rows = cur.fetchall()
        if not rows:
            print("no miss signals recorded in the window")
        for et, d, n in rows:
            print(f"  {d}  {et:18} {n}")

        # The actual queries behind each signal — the triage list.
        for et, label in (
            ("parse_fallback", "UNDERSTANDING degraded (LLM down/invalid) — few-shot or infra"),
            ("no_match", "ENGINE had nothing — golden case or catalog gap"),
            ("rail_reject", "diner said NOT THIS — ranking/relevance review"),
            ("concierge_reject", "chat reject — ranking/relevance review"),
            ("coverage_miss", "diner told us we lack coverage — catalog gap"),
        ):
            cur.execute(
                """
                SELECT COALESCE(query,'(no query)'), count(*) AS n,
                       max(props->>'reason') AS reason
                FROM finder_events
                WHERE event_type = %s
                  AND created_at > now() - make_interval(days => %s)
                GROUP BY 1 ORDER BY n DESC LIMIT 15
                """,
                (et, DAYS),
            )
            qrows = cur.fetchall()
            if not qrows:
                continue
            print(f"\n▸ {et} — {label}")
            for q, n, reason in qrows:
                extra = f"  [{reason}]" if reason else ""
                print(f"  {n:>4}×  {q[:90]}{extra}")

        # Quick-refine rate: a recommend followed by a refine within the same
        # session inside 2 minutes — "the first answer wasn't it".
        cur.execute(
            """
            WITH shown AS (
              SELECT session_id, created_at, query FROM finder_events
              WHERE event_type='recommend_shown'
                AND created_at > now() - make_interval(days => %s)
                AND session_id IS NOT NULL
            ),
            refined AS (
              SELECT s.query, count(*) AS n
              FROM shown s
              JOIN finder_events r
                ON r.session_id = s.session_id
               AND r.event_type = 'refine_used'
               AND r.created_at BETWEEN s.created_at
                                    AND s.created_at + interval '2 minutes'
              GROUP BY s.query ORDER BY n DESC LIMIT 10
            )
            SELECT * FROM refined
            """,
            (DAYS,),
        )
        qrows = cur.fetchall()
        if qrows:
            print("\n▸ quick refines (<2 min after a result) — first answer wasn't it")
            for q, n in qrows:
                print(f"  {n:>4}×  {(q or '(no query)')[:90]}")

        print("\ntriage: each line becomes a golden case, a prompt few-shot, "
              "or a catalog fix — never a new regex.")


main()
