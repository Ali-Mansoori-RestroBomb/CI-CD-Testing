"""Hinglish parse-quality eval for the finder. Runs the SAME labeled queries
through understand() and scores how well the configured LLM provider extracts
area / dish / specialty / bar / dietary / occasion from code-mixed Hindi-English.

Use it to A/B a cheap model vs Haiku on Hinglish BEFORE switching providers:

  # baseline (Anthropic Haiku — needs ANTHROPIC_API_KEY)
  FINDER_LLM_PROVIDER=anthropic python -m scripts.eval_hinglish

  # Groq Llama 3.3 70B
  FINDER_LLM_PROVIDER=openai FINDER_LLM_MODEL=llama-3.3-70b-versatile \
    OPENAI_COMPAT_API_BASE=https://api.groq.com/openai/v1 \
    OPENAI_COMPAT_API_KEY=gsk_... python -m scripts.eval_hinglish

  # OpenAI gpt-4o-mini
  FINDER_LLM_PROVIDER=openai FINDER_LLM_MODEL=gpt-4o-mini \
    OPENAI_COMPAT_API_BASE=https://api.openai.com/v1 \
    OPENAI_COMPAT_API_KEY=sk-... python -m scripts.eval_hinglish

Force the LLM on (bypass rules-first / cache) so we test the MODEL, not the rules:
  FINDER_LLM_PARSE=always  (this script sets it automatically)
"""
import os
os.environ["FINDER_LLM_PARSE"] = "always"  # exercise the LLM path, not rules-only

import sys

# (raw_query, {field: expected_substring_or_value}). None = "should be empty".
# Fields checked: area (substring, case-insens), dish (any token contains),
# bar (bool), dietary (contains tag), specialty (== token), occasion-ish.
CASES = [
    ("andheri mein koi acha biryani spot batao", {"area": "andheri", "dish": "biryani"}),
    ("ghatkopar ke paas jain food kahan milega", {"area": "ghatkopar", "dietary": "jain"}),
    ("sasta khana chahiye college ke liye dadar mein", {"area": "dadar", "budget": "value"}),
    ("date night ke liye romantic jagah bandra mein", {"area": "bandra"}),
    ("office colleagues ke saath drinks lower parel mein", {"area": "lower parel", "bar": True}),
    ("family ke saath dinner veg restaurant mulund mein", {"area": "mulund", "dietary": "veg"}),
    ("bandra mein cricket match dikhane wali jagah with bade screen", {"area": "bandra", "activity": "sports_screening"}),
    ("yaar koi acchi south indian jagah matunga mein", {"area": "matunga", "specialty": "south-indian"}),
    ("powai mein hookah lounge chahiye dosto ke saath", {"area": "powai", "bar": True}),
    ("worli mein rooftop bar with view", {"area": "worli", "bar": True}),
    ("juhu ke paas chinese khaana", {"area": "juhu"}),
    ("kurla mein halal biryani milega kya", {"area": "kurla", "dish": "biryani", "dietary": "halal"}),
    ("parents ke saath pure veg thali andheri east", {"area": "andheri", "dietary": "veg"}),
    ("colaba mein late night khaana 1 baje", {"area": "colaba", "open_now": True}),
    ("borivali mein sasta cafe chai ke liye", {"area": "borivali", "budget": "value"}),
    ("malad mein kids birthday celebrate karna hai", {"area": "malad"}),
    ("ghar ke paas best vada pav", {"dish": "vada pav"}),
    ("bhai koi pub batao bandra mein jaha dj ho", {"area": "bandra", "bar": True}),
    ("thane mein veg gujarati thali", {"area": "thane", "dietary": "veg"}),
    ("mast romantic dinner spot khar mein under 1500", {"area": "khar", "budget_max": 1500}),
]


def check(q, exp) -> tuple[int, int, list[str]]:
    from src.services.finder.query_understanding import understand
    sq = understand(q)
    got = 0
    total = 0
    misses = []
    area = (sq.area or "").lower()
    dishes = " ".join(sq.signature_dish_tokens or []).lower()
    acts = set(sq.activity_tokens or [])
    diet = " ".join(sq.dietary_strict or []).lower()
    for field, want in exp.items():
        total += 1
        ok = False
        if field == "area":
            ok = want.lower() in area or want.split()[0] in area
        elif field == "dish":
            ok = any(t in dishes for t in want.split())
        elif field == "specialty":
            ok = (sq.specialty_cuisine_token or "") == want
        elif field == "bar":
            ok = bool(sq.bar_required) == want
        elif field == "activity":
            ok = want in acts
        elif field == "dietary":
            ok = want in diet or (want == "veg" and ("veg" in diet or "pure_veg" in diet))
        elif field == "budget":
            ok = (sq.budget_band or "") == want
        elif field == "budget_max":
            ok = (sq.budget_max_per_head_inr or 0) <= want and (sq.budget_max_per_head_inr or 0) > 0
        elif field == "open_now":
            ok = bool(sq.must_be_open_now) == want
        if ok:
            got += 1
        else:
            misses.append(f"{field}(want={want}, got area='{area}' dish='{dishes}' spec='{sq.specialty_cuisine_token}' bar={sq.bar_required} diet='{diet}')")
    return got, total, misses


def main():
    prov = os.environ.get("FINDER_LLM_PROVIDER", "anthropic")
    model = os.environ.get("FINDER_LLM_MODEL", "(default)")
    print(f"Hinglish eval — provider={prov} model={model}  ({len(CASES)} queries)\n")
    tg = tt = 0
    perfect = 0
    for q, exp in CASES:
        g, t, misses = check(q, exp)
        tg += g; tt += t
        if g == t:
            perfect += 1
            print(f"  ✓ {g}/{t}  {q}")
        else:
            print(f"  ✗ {g}/{t}  {q}")
            for m in misses:
                print(f"       miss: {m[:120]}")
    print(f"\nFIELD ACCURACY: {tg}/{tt} ({100*tg/tt:.0f}%)   PERFECT QUERIES: {perfect}/{len(CASES)} ({100*perfect/len(CASES):.0f}%)")


if __name__ == "__main__":
    main()
