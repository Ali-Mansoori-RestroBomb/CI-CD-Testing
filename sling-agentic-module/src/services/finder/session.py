"""Session memory + follow-up query merging for AI Concierge.

A3.1 from docs/finder/v0-roadmap.md. Each AI Concierge turn is a separate
HTTP request, so the chat needs server-side memory to handle follow-ups:

  User: "best biryani in Mahim"
   Bot: → Grill's & More
  User: "cheaper"             ← follow-up — area + dish should carry over
   Bot: [merge with session]  → re-rank Mahim biryani with budget × 0.6
  User: "in Lower Parel instead"
   Bot: [merge area]           → re-rank with area=Lower Parel

Storage: finder_sessions Mongo collection with 24h TTL.
  { sessionId, deviceId, queries: [{raw, parsed, pickedSlug, ts}], updatedAt }

Follow-up detection: conservative — we ONLY merge when the query explicitly
sounds like a refinement AND we have a previous query. Otherwise we treat
it as fresh. False-positive merge is worse than false-negative (showing the
user a brand-new result when they asked for a refinement is fixable; merging
a fresh "best chinese in Bandra" into a previous "biryani in Andheri"
session is much more confusing).
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Optional

from motor.motor_asyncio import AsyncIOMotorClient

from src.models.finder import StructuredQuery

# 24h session TTL — after that, follow-ups are treated as fresh queries
SESSION_TTL_HOURS = 24
SESSION_HISTORY_MAX = 10  # last N queries kept per session

_client: AsyncIOMotorClient | None = None


def _db():
    global _client
    if _client is None:
        from src.config.settings import settings

        kwargs = {"serverSelectionTimeoutMS": 5000}
        if getattr(settings, "mongodb_tls_skip_verify", False):
            kwargs["tlsAllowInvalidCertificates"] = True
        _client = AsyncIOMotorClient(settings.mongodb_uri, **kwargs)
    return _client.get_default_database()


# ── Follow-up intent detection ─────────────────────────────────────────

# Refinement keywords — when the raw query is dominated by these and lacks
# fresh signal (new area / dish / cuisine), it's a follow-up.
CHEAPER_PATTERN = re.compile(
    r"\b(?:cheap(?:er|est)?|less\s+expensive|under\s+budget|lower\s+price|"
    r"affordable|budget(?:[- ]friendly)?|cheaper\s+please|pocket[- ]?friendly|"
    r"saste|sasta)\b",
    re.IGNORECASE,
)
FANCIER_PATTERN = re.compile(
    r"\b(?:more\s+expensive|fancier?|fancy(?:\s+place)?|premium|upscale|"
    r"high[- ]?end|luxe|luxurious|bougie|boujee|splurge|nicer)\b",
    re.IGNORECASE,
)
COZIER_PATTERN = re.compile(
    r"\b(?:cozy|cozier|cosy|cosier|quiet(?:er)?|intimate|calm(?:er)?|chill(?:er)?|"
    r"peaceful|low[- ]?key|relaxed)\b",
    re.IGNORECASE,
)
LIVELIER_PATTERN = re.compile(
    r"\b(?:lively|livelier|happening|buzz(?:ing|y)?|energetic|vibrant|loud(?:er)?|"
    r"party|pumping|more\s+lively)\b",
    re.IGNORECASE,
)
DIFFERENT_PATTERN = re.compile(
    r"\b(?:different(?:\s+one)?|another(?:\s+option)?|next|something\s+else|"
    r"show\s+me\s+more|more\s+options?|alternatives?|other\s+options?|"
    r"any\s+other|next\s+one)\b",
    re.IGNORECASE,
)
AREA_OVERRIDE_PATTERN = re.compile(
    # "in X instead", "but in X", "switch to X", "change (the) area to X"
    # (the last one is what the ContextBar's tap-to-edit prefills — it must
    # ride the follow-up path so the food intent carries over).
    r"\b(?:in\s+([a-z][a-z\s]{2,25}?)\s+instead\b|"
    r"but\s+in\s+([a-z][a-z\s]{2,25}?)\b|"
    r"switch\s+to\s+([a-z][a-z\s]{2,25}?)\b|"
    r"change\s+(?:the\s+)?area\s+to\s+([a-z][a-z\s]{2,25}?)$)",
    re.IGNORECASE,
)
EXCLUDE_PATTERN = re.compile(
    r"\bwithout\s+([a-z][a-z\s]{2,20}?)\b",
    re.IGNORECASE,
)


def detect_followup_signals(raw: str) -> dict:
    """Parse follow-up signals from raw text.

    Returns a dict with keys:
      cheaper: bool — budget should shrink
      fancier: bool — budget should grow / price band → premium
      different: bool — exclude previous pick(s)
      override_area: str | None — new area to switch to
      exclude_terms: list[str] — dish/ingredient to exclude
    """
    return {
        "cheaper": bool(CHEAPER_PATTERN.search(raw)),
        "fancier": bool(FANCIER_PATTERN.search(raw)),
        "different": bool(DIFFERENT_PATTERN.search(raw)),
        "override_area": _extract_area_override(raw),
        "exclude_terms": _extract_excludes(raw),
        "cozier": bool(COZIER_PATTERN.search(raw)),
        "livelier": bool(LIVELIER_PATTERN.search(raw)),
    }


def _extract_area_override(raw: str) -> Optional[str]:
    m = AREA_OVERRIDE_PATTERN.search(raw)
    if not m:
        return None
    # First non-None group is the area
    for g in m.groups():
        if g:
            return g.strip()
    return None


def _extract_excludes(raw: str) -> list[str]:
    out: list[str] = []
    for m in EXCLUDE_PATTERN.finditer(raw):
        term = m.group(1).strip().lower()
        if term and term not in out:
            out.append(term)
    return out


def is_followup(raw: str, signals: dict | None = None) -> bool:
    """True when the raw query reads like a refinement of a previous query.

    Heuristic:
      - At least one refinement signal present (cheaper/fancier/different/
        override_area/exclude)
      - AND the query is short (< 6 words) OR contains no fresh signals
        (no specific dish/cuisine/area outside the override)
    """
    if signals is None:
        signals = detect_followup_signals(raw)
    any_signal = (
        signals["cheaper"] or signals["fancier"] or signals["different"]
        or signals.get("cozier") or signals.get("livelier")
        or signals["override_area"] or signals["exclude_terms"]
    )
    if not any_signal:
        return False
    # A genuine refinement is SHORT — "cheaper", "more lively", "a different one",
    # "show me more options" (≤4 words). A LONGER self-contained query that merely
    # CONTAINS a mood/price word ('cheap good food under 500', 'lively place for
    # friends tonight under 1500') is a FRESH search, not a follow-up — and must
    # NOT inherit the previous turn's area. Cap at 4 words (was ≤8, which wrongly
    # treated whole vibe-tile queries as refinements and stuck them to the prior
    # search's neighbourhood).
    #
    # EXCEPTION: an explicit area override ("change area to mira road", "in
    # lower parel instead") is a follow-up at ANY length — it names ONLY a
    # place, so the previous turn's food intent MUST carry over (the ContextBar
    # tap-to-edit sends exactly this phrasing; without the carry-over a 'sushi'
    # session degraded to a trust-ranked banquet hall).
    if signals["override_area"]:
        return True
    return len(raw.split()) <= 4


# ── Query merging ──────────────────────────────────────────────────────


def merge_with_previous(
    fresh: StructuredQuery,
    previous: StructuredQuery,
    signals: dict,
) -> StructuredQuery:
    """Merge a follow-up's fresh-parsed query with the previous turn's query.

    Strategy: previous wins on inherited fields (area, dish, specialty,
    occasion) unless the follow-up explicitly overrides them. Then signal-
    specific tweaks apply (budget shrink/grow, exclusions, area override).
    """
    merged = previous.model_copy(deep=True)

    # 1. Inherit raw + sentinel fields from fresh, keep dish/area/etc from previous
    merged.raw = fresh.raw
    merged.language = fresh.language or previous.language

    # 2. If fresh parsed any meaningful tokens (e.g. user explicitly named
    #    a new dish or cuisine), those WIN over the previous values
    if fresh.signature_dish_tokens:
        merged.signature_dish_tokens = fresh.signature_dish_tokens
    if fresh.specialty_cuisine_token:
        merged.specialty_cuisine_token = fresh.specialty_cuisine_token
    if fresh.dietary_strict:
        # Append rather than replace — "without garlic" + previously "jain"
        new_diet = list(dict.fromkeys(previous.dietary_strict + fresh.dietary_strict))
        merged.dietary_strict = new_diet
    if fresh.activity_tokens:
        merged.activity_tokens = fresh.activity_tokens
    if fresh.audience_tokens:
        merged.audience_tokens = fresh.audience_tokens
    if fresh.indian_occasion:
        merged.indian_occasion = fresh.indian_occasion
    if fresh.bar_required:
        merged.bar_required = True
    if fresh.must_be_open_now:
        merged.must_be_open_now = True
    if fresh.festival_token:
        merged.festival_token = fresh.festival_token
    if fresh.seating_required:
        merged.seating_required = fresh.seating_required
    if fresh.group_size_exact:
        merged.group_size_exact = fresh.group_size_exact

    # 3. Apply refinement signals — these override even previous values
    if signals.get("cheaper") and previous.budget_max_per_head_inr:
        merged.budget_max_per_head_inr = int(previous.budget_max_per_head_inr * 0.6)
    elif signals.get("cheaper"):
        # No prior budget — assume 800 as a reasonable "cheaper" ceiling
        merged.budget_max_per_head_inr = 800

    if signals.get("fancier"):
        if previous.budget_max_per_head_inr:
            merged.budget_max_per_head_inr = int(previous.budget_max_per_head_inr * 1.8)
        else:
            merged.budget_max_per_head_inr = 2500
        merged.budget_band = "premium"

    # cozier / livelier — steer the VIBE. Setting mood does two jobs: the search
    # actually gets cozier/livelier, AND the intent becomes "known" (mood counts
    # via is_experiential) so the turn ANSWERS instead of re-asking the vibe.
    # Mutually exclusive (the diner is picking a direction); use valid mood vocab.
    if signals.get("cozier"):
        merged.mood = ["cozy", "quiet", "chill"]
    elif signals.get("livelier"):
        merged.mood = ["lively", "fun"]

    if signals.get("override_area"):
        merged.area = signals["override_area"].title()

    # 4. Recompute strict_mode based on the merged content
    merged.strict_mode = bool(
        merged.signature_dish_tokens or merged.activity_tokens
        or merged.specialty_cuisine_token
        or merged.budget_max_per_head_inr is not None
        or merged.seating_required
        or merged.group_size_exact is not None
        or merged.dietary_strict
        or merged.indian_occasion
        or merged.bar_required
    )

    return merged


# ── Band / seed state helpers ─────────────────────────────────────────


def next_band_seed(
    prev_band: int,
    prev_seed: int,
    *,
    is_more: bool,
    is_different: bool,
    intent_changed: bool,
) -> tuple[int, int]:
    """Plan 6 — evolve the (resultBand, rotateSeed) for the next answer.
    A materially-new intent resets both; 'more' walks the band; 'different'
    rotates the hero (new seed) back at band 0; else keep state."""
    if intent_changed:
        return 0, 0
    if is_different:
        return 0, prev_seed + 1
    if is_more:
        return prev_band + 1, prev_seed
    return prev_band, prev_seed


async def record_shown_slugs(session_id: str | None, slugs: list[str], keep: int = 24) -> None:
    """Accumulate the slugs shown to this session (capped at `keep`) so the next
    search can exclude them — stops the same few popular places repeating across
    different queries in one browsing session. Best-effort."""
    if not session_id:
        return
    clean = [s for s in (slugs or []) if s][:keep]
    if not clean:
        return
    try:
        await _db().finder_sessions.update_one(
            {"sessionId": session_id},
            {"$push": {"shownSlugs": {"$each": clean, "$slice": -keep}}},
            upsert=True,
        )
    except Exception as e:
        import logging
        logging.getLogger("finder.session").warning("record_shown_slugs failed: %s", e)


async def update_session_state(session_id: str | None, **fields) -> None:
    """$set top-level state keys (clarifyCount/resultBand/rotateSeed) on the
    session doc. Best-effort — session state is a nice-to-have, never blocks."""
    if not session_id or not fields:
        return
    try:
        await _db().finder_sessions.update_one(
            {"sessionId": session_id}, {"$set": fields}, upsert=True,
        )
    except Exception as e:
        import logging
        logging.getLogger("finder.session").warning("update_session_state failed: %s", e)


# ── Session persistence ────────────────────────────────────────────────


async def get_session(session_id: str | None) -> Optional[dict]:
    """Fetch the most recent session by id. Returns None if not found or expired.

    Mongo strips tzinfo on roundtrip (stored as BSON UTC datetime, returned
    as naive UTC). We normalise both sides to naive UTC for comparison so
    we don't raise "can't compare offset-naive and offset-aware datetimes".
    """
    if not session_id:
        return None
    cutoff_naive = datetime.utcnow() - timedelta(hours=SESSION_TTL_HOURS)
    try:
        doc = await _db().finder_sessions.find_one({"sessionId": session_id})
        if not doc:
            return None
        last = doc.get("updatedAt")
        if last is not None:
            # Strip tz if present to match cutoff_naive (naive UTC).
            last_naive = last.replace(tzinfo=None) if last.tzinfo else last
            if last_naive < cutoff_naive:
                return None
        return doc
    except Exception as e:
        # Log but don't crash — session is a nice-to-have, never block.
        import logging
        logging.getLogger("finder.session").warning("get_session failed: %s", e)
        return None


async def get_last_query(session_id: str | None) -> Optional[StructuredQuery]:
    """Return the most recent StructuredQuery from the session, or None."""
    doc = await get_session(session_id)
    if not doc or not doc.get("queries"):
        return None
    last_entry = doc["queries"][-1]
    parsed = last_entry.get("parsed")
    if not parsed:
        return None
    try:
        return StructuredQuery.model_validate(parsed)
    except Exception:
        return None


async def get_recent_picks(session_id: str | None, n: int = 3) -> list[str]:
    """Return the last N picked slugs from the session — used to exclude
    when the user asks 'different one'."""
    doc = await get_session(session_id)
    if not doc:
        return []
    out: list[str] = []
    for entry in reversed(doc.get("queries") or []):
        slug = entry.get("pickedSlug")
        if slug and slug not in out:
            out.append(slug)
            if len(out) >= n:
                break
    return out


_indexes_ensured = False


async def _ensure_indexes() -> None:
    """Create the finder_sessions TTL index once (audit L2). Auto-purges
    abandoned sessions 7 days after last activity — well beyond the 24h
    follow-up window, so it never interferes with active conversations; it
    just bounds unbounded growth. Idempotent + best-effort."""
    global _indexes_ensured
    if _indexes_ensured:
        return
    try:
        await _db().finder_sessions.create_index(
            "updatedAt", expireAfterSeconds=7 * 24 * 3600,
        )
    except Exception:
        pass
    _indexes_ensured = True


async def append_to_session(
    session_id: str,
    device_id: str,
    raw: str,
    parsed: StructuredQuery,
    picked_slug: str | None,
) -> None:
    """Append the current turn to the session (or create the session).
    Trims to SESSION_HISTORY_MAX entries to keep document size bounded."""
    if not session_id:
        return
    await _ensure_indexes()
    entry = {
        "ts": datetime.now(timezone.utc),
        "raw": raw,
        "parsed": parsed.model_dump(),
        "pickedSlug": picked_slug,
    }
    try:
        await _db().finder_sessions.update_one(
            {"sessionId": session_id},
            {
                "$set": {
                    "sessionId": session_id,
                    "deviceId": device_id,
                    "updatedAt": entry["ts"],
                },
                "$push": {
                    "queries": {"$each": [entry], "$slice": -SESSION_HISTORY_MAX},
                },
            },
            upsert=True,
        )
    except Exception:
        # Session persistence is a nice-to-have, never block on failure
        pass


# ── Conversation ledger (spec §6.2) ───────────────────────────────────────────
# One per-session state object the LLM-first concierge reads+writes every turn:
# area/coords/dietary/mood/budget/register + the shown rail as a NUMBERED list
# with slugs + rejected slugs. Pure merge/resolve cores (unit-testable, no DB)
# with thin async Mongo wrappers on the session doc's `ledger` key.

_LEDGER_AXES = ("area", "coords", "dietary", "mood", "budget", "register", "hero")

# Ordinal references — English + Hinglish — to a numbered rail position.
_ORDINALS: list[tuple[re.Pattern, int]] = [
    (re.compile(r"\b(1st|first|pehl[ae]|number\s*1|#1)\b", re.I), 0),
    (re.compile(r"\b(2nd|second|doosr[ae]|dusr[ae]|number\s*2|#2)\b", re.I), 1),
    (re.compile(r"\b(3rd|third|teesr[ae]|tisr[ae]|number\s*3|#3)\b", re.I), 2),
    (re.compile(r"\b(4th|fourth|chauth[ae]|number\s*4|#4)\b", re.I), 3),
    (re.compile(r"\b(5th|fifth|paanchv[ae]|number\s*5|#5)\b", re.I), 4),
]


def merge_ledger(prev: dict | None, **fields) -> dict:
    """Pure ledger merge: None/empty never erases a set axis; `rail` replaces;
    `rejected` appends-dedup. Returns a NEW dict."""
    led = dict(prev or {})
    for k, v in fields.items():
        if k == "rail":
            if v is not None:
                led["rail"] = list(v)
        elif k == "rejected":
            if v:
                seen = list(led.get("rejected") or [])
                for s in v:
                    if s and s not in seen:
                        seen.append(s)
                led["rejected"] = seen
        elif v is not None and v != "" and v != []:
            led[k] = v
    return led


def resolve_position(ledger: dict | None, text: str) -> str | None:
    """'what's best in the 1st spot' / '2nd wala kaisa hai' / 'woh pehla one'
    -> the slug at that position in the ledger's numbered rail; None when no
    rail or no ordinal reference."""
    rail = (ledger or {}).get("rail") or []
    if not rail or not text:
        return None
    for pat, idx in _ORDINALS:
        if pat.search(text):
            if idx < len(rail):
                entry = rail[idx]
                return entry.get("slug") if isinstance(entry, dict) else entry
            return None
    return None


async def get_ledger(session_id: str | None) -> dict:
    doc = await get_session(session_id)
    return (doc or {}).get("ledger") or {}


async def update_ledger(session_id: str | None, **fields) -> dict:
    """Merge fields into the session ledger (best-effort persistence; the
    merged dict is returned either way so the turn can proceed)."""
    led = merge_ledger(await get_ledger(session_id), **fields)
    if session_id:
        try:
            await _db().finder_sessions.update_one(
                {"sessionId": session_id},
                {"$set": {"ledger": led, "updatedAt": datetime.utcnow()}},
                upsert=True,
            )
        except Exception as e:
            import logging
            logging.getLogger("finder.session").warning("update_ledger failed: %s", e)
    return led
