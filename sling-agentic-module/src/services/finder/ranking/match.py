"""match_strength — graded, primary-dominated relevance in [0,1].

score combine rule (spec §7.1):
    match_strength = primary_match × (0.5 + 0.5 · secondary_match)
- primary_match = the dominant ask (dish/cuisine for food queries; vibe for
  experiential). It is THE gate — low primary ⇒ low match no matter the rest.
- secondary_match = weighted avg of the other active soft axes (∈[0,1]).
- Vague query (no primary axis) ⇒ primary_match = 1.0 for all ⇒ quality decides.

Robustness: dish/cuisine relevance reads BOTH the structured tokens AND salient
words from q.raw, so a parser gap ('biryani' not extracted) can't silently
bypass relevance the way the v1 binary gate did.
"""
import re
from src.models.finder import StructuredQuery
from src.ingest.derive_tags import enriched_or_derived
from src.services.finder.scoring import _DESSERT_ONLY_RE, _SWEET_QUERY_RE

# A savoury dish at a DEDICATED dessert venue (bakery/cake/ice-cream — a cafe is
# fine, it serves savoury too) is incidental: the place may list a burger, but it
# isn't a burger spot. Demote so a dedicated savoury place wins.
_DESSERT_DEMOTE = 0.3

# words that are never a food/cuisine signal — drop them from raw-term mining
_STOP = {
    "in", "at", "near", "me", "best", "good", "a", "the", "some", "for", "with",
    "and", "or", "of", "to", "place", "places", "spot", "spots", "restaurant",
    "restaurants", "food", "eat", "want", "looking", "show", "find", "around",
    "open", "now", "tonight", "today", "nearby", "cheap", "under", "rs",
    # vibe / occasion / meal words — these are NOT food terms (the occasion is a
    # separate axis), so don't let them route a vibe query through the food path.
    "dinner", "lunch", "breakfast", "brunch", "date", "night", "solo", "romantic",
    "family", "friends", "celebration", "drinks", "hangout", "vibe", "chill",
    "lively", "quiet", "cozy", "aesthetic",
}
# minimal dish→cuisine inference for the 0.4 tier (extended in the parser plan)
_DISH_CUISINE = {
    "biryani": "biryani", "dosa": "south indian", "idli": "south indian",
    "pizza": "italian", "pasta": "italian", "noodles": "chinese",
    "momos": "tibetan", "kebab": "mughlai", "thali": "north indian",
}


def query_food_terms(q: StructuredQuery) -> set[str]:
    """All food/cuisine relevance terms: structured tokens ∪ salient raw words.

    Raw words that are COMPONENTS of a multi-word structured token (e.g. 'south'
    and 'indian' from the cuisine_token 'south indian') are NOT mined as separate
    terms — otherwise the fragment 'indian' would leak-match a North-Indian place
    and, in a sparse area with no real South-Indian place, return the wrong
    cuisine instead of an honest no_match (full-token relevance lives in
    cuisine_fit)."""
    terms = {t.lower() for t in (q.signature_dish_tokens or []) if t}
    terms |= {t.lower() for t in (q.cuisine_tokens or []) if t}
    if q.specialty_cuisine_token:
        terms.add(q.specialty_cuisine_token.lower())
    component_words = {w for t in terms for w in t.split()}
    area = (q.area or "").lower()
    for w in re.findall(r"[a-z]+", (q.raw or "").lower()):
        if len(w) >= 3 and w not in _STOP and w not in area and w not in component_words:
            terms.add(w)
    return terms


def _doc_dish_text(doc: dict) -> tuple[str, list[str], str]:
    # Prefer the v7 LLM dish fields; fall back to the cost-free derived tags
    # (Plan 2/3-A) so a place with thin enrichment still matches its dishes.
    must = str(enriched_or_derived(doc, "must_try_dish") or "").lower()
    sigs = [str(s).lower() for s in (enriched_or_derived(doc, "signature_dishes") or [])]
    cuis = " ".join(str(c) for c in (doc.get("cuisines") or [])).lower()
    return must, sigs, cuis


def _fuzzy(term: str, target: str) -> bool:
    """Substring either direction so 'biryani' matches 'chicken biryani'."""
    return bool(term) and bool(target) and (term in target or target in term)


def dish_centrality(doc: dict, terms: set[str]) -> float:
    """How central the asked dish/cuisine is to this place, in {0, .4, .6, .8, 1}.
    Graded: must_try → 1.0 · signature_dishes → 0.8 · name/cuisine text → 0.6 ·
    cuisine-implies-dish → 0.4 · else 0. Max over all query terms."""
    if not terms:
        return 0.0
    must, sigs, cuis = _doc_dish_text(doc)
    name = (doc.get("name") or "").lower()
    best = 0.0
    for t in terms:
        if _fuzzy(t, must):
            return 1.0
        if any(_fuzzy(t, s) for s in sigs):
            best = max(best, 0.8)
        elif t in name or t in cuis:
            best = max(best, 0.6)
        elif _DISH_CUISINE.get(t) and _DISH_CUISINE[t] in cuis:
            best = max(best, 0.4)
    return best


def _vibe_fit(doc: dict, q: StructuredQuery) -> float:
    """Experiential fit — full occasion/mood/activity/audience engine (Plan 5)."""
    from src.services.finder.ranking.vibe import vibe_fit
    return vibe_fit(doc, q)


def _secondary_match(doc: dict, q: StructuredQuery) -> float:
    """Weighted avg of active SOFT axes in [0,1]; 1.0 (neutral) when none active."""
    a = doc.get("attributes") or {}
    parts: list[float] = []
    if q.price_intent:
        tier = a.get("price_tier")
        if q.price_intent == "cheap":
            parts.append({"value": 1.0, "mid": 0.6, "premium": 0.2, "luxury": 0.0}.get(tier, 0.5))
        else:
            parts.append({"luxury": 1.0, "premium": 0.8, "mid": 0.3, "value": 0.1}.get(tier, 0.5))
    from src.services.finder.ranking.vibe import is_experiential, vibe_fit
    if is_experiential(q):
        parts.append(vibe_fit(doc, q))
    if not parts:
        return 1.0
    return sum(parts) / len(parts)


def cuisine_fit(doc: dict, q: StructuredQuery) -> float:
    """Full-token cuisine match in {0.0, 1.0}. Matches the WHOLE cuisine token
    (e.g. 'south indian') against the doc's Google cuisines — so a fragment like
    'indian' (mined from raw text) can't leak a North-Indian place into a
    South-Indian query. Empty (0.0) when the query names no cuisine/specialty."""
    tokens = {c.lower() for c in (q.cuisine_tokens or []) if c}
    if q.specialty_cuisine_token:
        tokens.add(q.specialty_cuisine_token.lower())
    if not tokens:
        return 0.0
    cuis = " ".join(str(c) for c in (doc.get("cuisines") or [])).lower()
    return 1.0 if any(t in cuis for t in tokens) else 0.0


def match_strength(doc: dict, q: StructuredQuery) -> float:
    """Relevance in [0,1], primary-dominated. See module docstring."""
    # food intent = the parser's STRUCTURED food tokens (dish / cuisine /
    # specialty). We deliberately do NOT flip has_food on raw-mined words:
    # adjectives like 'mehenga' / 'fancy' / 'sasta' are not food, and treating
    # them as food makes dish_centrality 0 for EVERY doc (none match the
    # adjective) → match_strength collapses to 0 → ranking falls back to
    # arbitrary Mongo order (the "bagel shop for every vague query" bug). The
    # rules+LLM parser reliably extracts real dishes/cuisines, so structured
    # tokens are the right signal. query_food_terms (incl. raw variants) still
    # builds the MATCH terms once we know there IS food intent.
    food_terms = query_food_terms(q)
    has_food = bool(q.signature_dish_tokens or q.cuisine_tokens or q.specialty_cuisine_token)
    vibe = _vibe_fit(doc, q)
    from src.services.finder.ranking.vibe import is_experiential
    has_vibe = is_experiential(q)

    has_dish = bool(q.signature_dish_tokens)
    if has_dish:
        # A NAMED DISH must actually be SERVED to score high. Sharing only the
        # broad cuisine (kebab asked → a generic 'north indian' veg sweets shop;
        # burger asked → a bhel-puri 'fast food' stall) is a WEAK match, not a
        # full one — otherwise match_strength saturates at 1.0 for everyone and
        # review-count surfaces generic high-trust places over the specialists
        # (Noor Mohammadi for kebab, a real burger joint for burger). dish_terms
        # is the STRUCTURED dish tokens ONLY (not cuisine words), so 'north
        # indian' in a doc's cuisine can't masquerade as serving 'kebab'.
        dish_terms = {t.lower() for t in (q.signature_dish_tokens or []) if t}
        dish_match = dish_centrality(doc, dish_terms)       # does it serve the dish?
        cuis = cuisine_fit(doc, q)                           # broad cuisine only
        primary = max(dish_match, 0.55 * cuis)
    elif has_food:
        # cuisine/specialty asked (no specific dish): full-token cuisine match
        # beats fragment-mined dish_centrality, so 'south indian' lands the
        # South-Indian place, not a North-Indian one.
        primary = max(dish_centrality(doc, food_terms), cuisine_fit(doc, q))
    elif has_vibe:
        primary = vibe
    else:
        primary = 1.0  # vague → no gate; quality + diversity decide

    # Savoury ask at a dedicated dessert venue → incidental match, demote it so a
    # real savoury place wins (a bakery listing 'burger' shouldn't top "burger").
    if has_food and primary > 0 and not (q.raw and _SWEET_QUERY_RE.search(q.raw)):
        if _DESSERT_ONLY_RE.search(" ".join(doc.get("cuisines") or []).lower()):
            primary *= _DESSERT_DEMOTE

    secondary = _secondary_match(doc, q)
    return primary * (0.5 + 0.5 * secondary)
