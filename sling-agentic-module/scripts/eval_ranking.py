"""Offline eval harness for Finder ranking. Loads a fixture catalog, scores it
with a given scorer fn, asserts a PROPERTY of the winner per labeled case.

Usage (offline, default): python -m scripts.eval_ranking
This is the calibration loop — extend CASES as new intents land."""
import json, os, sys
from pathlib import Path
from src.models.finder import StructuredQuery

FIXTURE = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "ranking_catalog.json"


def load_catalog() -> list[dict]:
    return json.loads(FIXTURE.read_text())


def _winner(scorer, docs: list[dict], q: StructuredQuery) -> dict:
    ranked = scorer(docs, q)
    return ranked[0] if ranked else {}


# (query StructuredQuery, predicate(winner_doc)->bool, label)
def _has_dish(d, term):
    a = d.get("attributes") or {}
    hay = " ".join([(a.get("must_try_dish") or "")] + (a.get("signature_dishes") or []) + (d.get("cuisines") or [])).lower()
    return term in hay


CASES = [
    (StructuredQuery(raw="biryani in bandra", area="bandra", signature_dish_tokens=["biryani"]),
     lambda d: _has_dish(d, "biryani"), "biryani -> a biryani place"),
    (StructuredQuery(raw="south indian in bandra", area="bandra", cuisine_tokens=["south indian"]),
     lambda d: "south indian" in " ".join(d.get("cuisines") or []).lower(), "south indian -> south indian (no regression)"),
    (StructuredQuery(raw="good place in bandra", area="bandra"),
     lambda d: bool(d), "vague -> any good place (quality decides)"),
]


def run(scorer) -> list[dict]:
    docs = load_catalog()
    out = []
    for q, pred, label in CASES:
        w = _winner(scorer, docs, q)
        out.append({"label": label, "winner": w.get("name"), "pass": bool(w) and pred(w)})
    return out


def main():
    if "--live" in sys.argv:
        return all(r["pass"] for r in run_live())
    from src.services.finder.scoring import score_candidates as v1
    scorer = (lambda docs, q: __import__("src.services.finder.ranking.score_v2", fromlist=["score_candidates_v2"]).score_candidates_v2(docs, q)) \
        if os.environ.get("FINDER_RANKING_V2") == "1" else v1
    results = run(scorer)
    p = sum(r["pass"] for r in results)
    for r in results:
        print(f"  {'PASS' if r['pass'] else 'FAIL'}  {r['label']}  -> {r['winner']}")
    print(f"\n{p}/{len(results)} passed")
    return p == len(results)


def run_live(base="http://127.0.0.1:8080/finder/recommend"):
    """Hit a running brain and check the same property assertions against the
    REAL Bandra catalog. Run the brain with FINDER_RANKING_V2=1 to test v2."""
    import json as _j, urllib.request as _u
    checks = [
        ("best biryani in bandra", lambda p: _has_dish(p, "biryani")),
        ("south indian in bandra", lambda p: "south indian" in " ".join(p.get("cuisines") or []).lower()),
    ]
    out = []
    for q, pred in checks:
        body = _j.dumps({"rawQuery": q, "context": {"lat": 19.0596, "lng": 72.8295}}).encode()
        req = _u.Request(base, data=body, method="POST",
                         headers={"Content-Type": "application/json", "x-finder-device-id": "eval-live"})
        with _u.urlopen(req, timeout=40) as r:
            d = _j.loads(r.read())
        p = d.get("pick") or {}
        out.append({"q": q, "winner": p.get("name"), "pass": bool(p) and pred(p)})
    for r in out:
        print(f"  {'PASS' if r['pass'] else 'FAIL'}  {r['q']}  -> {r['winner']}")
    return out


if __name__ == "__main__":
    raise SystemExit(0 if main() else 1)
