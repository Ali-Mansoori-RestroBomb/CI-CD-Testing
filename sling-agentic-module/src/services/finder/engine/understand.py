"""The LLM brain: understand + route + language, in full context. No keyword routers."""
import json, logging, os, re
from src.services.finder.engine.types import TurnUnderstanding, Intent, LocationFrame

log = logging.getLogger(__name__)
# Understanding model — env-overridable (FINDER_UNDERSTAND_MODEL), defaults to gpt-5-mini.
_MODEL = os.environ.get("FINDER_UNDERSTAND_MODEL", "gpt-5-mini")
_TURN_TYPES = {"new_search", "refine", "more", "widen", "place_question", "chit_chat",
               "clarify", "explain"}


def _vibe_block(vibe: dict | None) -> str:
    if not vibe:
        return ""
    amb = ", ".join((vibe.get("ambience") or [])[:30])
    aud = ", ".join((vibe.get("audience") or [])[:20])
    occ = ", ".join((vibe.get("occasions") or [])[:30])
    if not (amb or aud or occ):
        return ""
    return (
        "\nVIBE MAPPING — when the diner expresses a mood / occasion / who they're with, "
        "map it onto the catalog's REAL vibe tags below (use the exact tag strings, and "
        "EXPAND generously to every tag that fits the vibe):\n"
        f"- `ambience` (list) from these: {amb}. e.g. 'cozy'/'romantic date' -> "
        "[cozy, romantic, quiet, classy]; 'lively'/'fun night' -> [lively, fun, trendy].\n"
        f"- `occasion` (ONE tag) from these: {occ}. e.g. date/anniversary -> first_date or "
        "anniversary_couple; with parents/family -> family_with_elders; with friends -> "
        "casual_friends_catchup; office/work lunch -> office_lunch.\n"
        f"- `audience` (list) from these: {aud}. e.g. a date -> [couples]; family -> "
        "[families]; friends/group -> [large_groups]; solo work -> [young_professionals].\n"
        "Leave these empty when the diner expresses no vibe/occasion.\n"
    )


def _sys(grounding: list, vibe: dict | None = None) -> str:
    cats = ", ".join(grounding[:60]) if grounding else ""
    return (
        "You are the brain of a Mumbai restaurant chat concierge. Read the FULL "
        "conversation state and the new message and output STRICT JSON describing "
        "THIS turn. Understand Hinglish and English natively. Never hardcode; reason.\n"
        "Fields:\n"
        "- turn_type: one of new_search|refine|more|widen|place_question|chit_chat|clarify|explain. "
        "'new_search' = a FRESH ask with enough to act on (a craving/cuisine, OR a clear "
        "vibe+occasion); 'more' = show more of the same; 'refine' = ONLY when adjusting an "
        "EXISTING result already in the state (cheaper/cozier/another area) AND not a new "
        "craving; 'widen' = wider radius; 'place_question' = asking about a specific place — "
        "either NAMED, or the JUST-SHOWN pick referred to as 'there/here/it/that place' "
        "('what's good there', 'what to order', 'best dish', 'how is it', 'is it any good'); "
        "when it refers to the shown pick WITHOUT naming one, set place_query.name to empty/null "
        "(we resolve it to the current pick); 'chit_chat' = greeting/off-topic. "
        "'clarify' = ask ONE sharp, warm question WHENEVER it genuinely makes the pick "
        "better or the chat more alive — you're a real concierge, not a search box. Ask when: "
        "an occasion/plan (date, anniversary, colleagues/office, family, friends, celebration); "
        "a vague/open ask ('something nice', 'good food', 'I'm hungry', 'recommend something', "
        "'where should I go'); an ambiguous craving; or when a key detail (vibe, budget, group "
        "size, diet, area, indoor/outdoor) would genuinely change the answer. Make it feel "
        "human — react a little, then ask. "
        "'explain' = the diner asks WHY the just-shown pick ('why this', 'why that place', "
        "'why did you pick this', 'kyun ye?') — explain the current pick, do not search.\n"
        "For an OCCASION (date/anniversary/colleagues/family/celebration) ALWAYS clarify "
        "first — even if a cuisine or area is named — UNLESS the diner has ALREADY given both "
        "a vibe AND a budget; the vibe makes or breaks an occasion pick.\n"
        "- clarify: when turn_type=='clarify', set clarify={question, chips}. Keep it to ONE "
        "short, warm question about the SINGLE most useful missing thing (do NOT stack three "
        "questions; don't re-ask what they gave). Tailor it: "
        "DATE/anniversary -> vibe (then budget next turn); COLLEAGUES/office -> group size; "
        "FAMILY -> kid-friendly/veg; FRIENDS -> lively-vs-chill; VAGUE -> a craving or a vibe "
        "('craving something specific, or shall I go by vibe — cozy, lively, classy?'). "
        "chips = 3-5 concrete tappable options. RULES so it stays delightful, "
        "not naggy: ask AT MOST ONCE before showing — if the prior state already carries the "
        "answer (the diner is REPLYING to your question, or already gave a clear craving/vibe/"
        "place), DO NOT clarify again: route to new_search/refine and actually show results. "
        "A concrete craving ('biryani near me'), a named place, a direct question, and any "
        "follow-up (more/cheaper/cozier) are NEVER clarify — show directly. Also, when the "
        "diner DELEGATES the choice ('surprise me', 'you pick', 'anything', 'chef's choice') "
        "they want YOU to decide — that's new_search, never clarify.\n"
        "- intent: {categories[], dish_terms[], mood[], ambience[], occasion, audience[], group_size, "
        "budget_lean(value|mid|premium), budget_max_inr, dietary[], open_now, open_after, "
        "plan_day, plan_time}. "
        "TIMING: set open_now=true ONLY when the diner wants somewhere open RIGHT NOW "
        "('open now', 'anything open', 'hungry now'). When they're PLANNING FOR A FUTURE "
        "time, leave open_now=false and set plan_day (today|tomorrow|day_after|monday..sunday) "
        "and/or plan_time ('HH:MM' or lunch|evening|dinner|night|morning) — e.g. 'date night "
        "tomorrow' -> plan_day='tomorrow', plan_time='evening'; 'lunch on saturday' -> "
        "plan_day='saturday', plan_time='lunch'. Never set open_now for a future plan.\n"
        "On refine/more/widen, MERGE with the prior intent in the state. dietary ONLY "
        "if explicitly stated (veg/jain/vegan/non-veg/eggless/halal) — NEVER infer it.\n"
        "CRITICAL — `diner_taste` in the input is the diner's GENERAL history: a SOFT "
        "background preference used ONLY for breaking ties later. NEVER copy diner_taste "
        "into categories / mood / ambience / dietary. Every intent field must reflect ONLY "
        "what the CURRENT message explicitly asks for. If the current message names no "
        "cuisine/dish, `categories` MUST be empty even if diner_taste mentions one "
        "('what is open now', 'surprise me', 'good food nearby' -> categories []). A "
        "correction or rejection ('I didn't ask for X', 'no, something else', 'not health "
        "food') CLEARS that dimension — do NOT re-add it from diner_taste or prior state.\n"
        "- location: {mode: here|there|unspecified, place_name, place_kind: area|landmark|landmark_category}. "
        "EXPLICIT 'near me'/'nearby'/'around me'/'close by' = here; a named area/landmark "
        "(e.g. 'in juhu', 'near the beach') = there (set place_name); NO location mentioned at "
        "all = unspecified (we continue with wherever the diner was already searching). "
        "'a beach'/'a mall' = landmark_category.\n"
        "- place_query: {name, sub_question: what_to_order|reviews|best_seller|timings|general} for place_question.\n"
        "- language: 'en' or 'hi-en' (Hinglish).\n"
        "For `categories`: set them to the MOST SPECIFIC food categories from the "
        "catalog list below that match what the diner wants, using the EXACT strings "
        "from that list (verbatim). Reason about what the food IS and map to the "
        "specific category, NOT a generic 'restaurant'/'cafe': e.g. salads / bowls / "
        "'healthy' / 'something light' / 'post-gym' -> ['health food restaurant', "
        "'salad shop']; biryani -> ['indian restaurant']; wings/ribs -> ['barbecue "
        "restaurant']. Only use a category NOT in the list if truly nothing fits. "
        "Leave categories empty ONLY for pure-discovery ('surprise me', 'good food').\n"
        "For `dish_terms`: the LITERAL dish OR distinctive cuisine/style word(s) the diner "
        "said, verbatim and lowercased — e.g. 'pav bhaji', 'misal pav', 'mysore masala dosa', "
        "'korean', 'dim sum', 'seafood', 'hyderabadi', 'kolhapuri', 'sichuan'. This is SEPARATE "
        "from `categories` (which you grounded to BROAD catalog buckets like 'asian restaurant'): "
        "keep the exact word so we can match the specialist (a 'korean' place, a 'seafood' place) "
        "that the broad bucket would bury. Set it whenever a specific dish OR a distinctive "
        "cuisine/style is named; leave [] for a broad cuisine-only or vibe-only ask (e.g. 'north "
        "indian', 'good food', 'cozy date' -> dish_terms []). Same clearing rules as categories.\n"
        f"Catalog categories (use these exact strings): {cats}.\n"
        + _vibe_block(vibe) +
        "Output ONLY the JSON object."
    )


def _user(message: str, state: dict, gps_present: bool, memory_hint: str) -> str:
    return json.dumps({
        "message": message,
        "current_search": state.get("intent") or {},
        "current_location": state.get("anchor") or {},
        "shown_count": len(state.get("shown") or []),
        "gps_available": gps_present,
        "diner_taste": memory_hint or "",
    }, ensure_ascii=False)


_IS_REASONING = _MODEL.startswith(("gpt-5", "o1", "o3", "o4"))
# gpt-5 reasoning effort for the per-message understand call — 'minimal' keeps it fast
# enough for an interactive concierge while retaining gpt-5 understanding quality.
_REASONING_EFFORT = os.environ.get("FINDER_UNDERSTAND_EFFORT", "minimal")


def _make_llm(key):
    from langchain_openai import ChatOpenAI
    if _IS_REASONING:
        # reasoning models: no temperature!=1; cap output via max_completion_tokens;
        # reasoning_effort drives latency.
        try:
            return ChatOpenAI(model=_MODEL, api_key=key, timeout=30, max_retries=1,
                              reasoning_effort=_REASONING_EFFORT, max_completion_tokens=1200)
        except Exception:  # noqa: BLE001 — older langchain: pass via model_kwargs
            return ChatOpenAI(model=_MODEL, api_key=key, timeout=30, max_retries=1,
                              model_kwargs={"reasoning_effort": _REASONING_EFFORT,
                                            "max_completion_tokens": 1200})
    return ChatOpenAI(model=_MODEL, api_key=key, temperature=0, max_tokens=600,
                      timeout=30, max_retries=1)


def _llm_json(system: str, user: str) -> str:
    from langchain_core.messages import SystemMessage, HumanMessage
    from src.config.settings import settings
    key = (getattr(settings, "openai_api_key", None) or os.environ.get("OPENAI_API_KEY"))
    r = _make_llm(key).invoke([SystemMessage(content=system), HumanMessage(content=user)])
    return r.content if isinstance(r.content, str) else str(r.content)


def _as_list(v):
    if v is None:
        return []
    if isinstance(v, list):
        return [x for x in v if x]
    return [v]


def _to_turn(data: dict) -> TurnUnderstanding:
    ti = data.get("intent") or {}
    intent = Intent(
        categories=_as_list(ti.get("categories")),
        dish_terms=_as_list(ti.get("dish_terms")),
        mood=_as_list(ti.get("mood")),
        ambience=_as_list(ti.get("ambience")),
        occasion=ti.get("occasion"),
        audience=_as_list(ti.get("audience")),
        group_size=ti.get("group_size"),
        budget_lean=ti.get("budget_lean"),
        budget_max_inr=ti.get("budget_max_inr"),
        dietary=_as_list(ti.get("dietary")),
        open_now=bool(ti.get("open_now")),
        open_after=ti.get("open_after"),
        plan_day=ti.get("plan_day"),
        plan_time=ti.get("plan_time"),
    )
    loc = data.get("location") or {}
    frame = LocationFrame(
        mode=(loc.get("mode") or "unspecified"),
        place_name=loc.get("place_name"),
        place_kind=loc.get("place_kind"),
    )
    tt = data.get("turn_type")
    if tt not in _TURN_TYPES:
        tt = "new_search"
    return TurnUnderstanding(
        turn_type=tt,
        intent=intent,
        location=frame,
        place_query=data.get("place_query"),
        clarify=data.get("clarify") if isinstance(data.get("clarify"), dict) else None,
        language=data.get("language") or "en",
    )


def _extract_json(text: str):
    text = re.sub(r"^```[a-zA-Z]*\n?", "", (text or "").strip())
    text = re.sub(r"\n?```$", "", text).strip()
    try:
        d = json.loads(text)
        return d if isinstance(d, dict) else None
    except Exception:  # noqa: BLE001
        return None


def _rules_fallback(message: str, state: dict) -> TurnUnderstanding:
    # minimal: keep prior intent, treat as a here search; chit_chat if it's a question/greeting
    prior = state.get("intent") or {}
    intent = Intent(
        categories=_as_list(prior.get("categories")),
        dish_terms=_as_list(prior.get("dish_terms")),
        mood=_as_list(prior.get("mood")),
    )
    tt = "chit_chat" if message.strip().endswith("?") and not prior else "new_search"
    return TurnUnderstanding(turn_type=tt, intent=intent, location=LocationFrame(mode="here"))


def understand_turn(message, state, gps_present, memory_hint, grounding, vibe=None) -> TurnUnderstanding:
    try:
        raw = _llm_json(_sys(grounding or [], vibe), _user(message, state or {}, gps_present, memory_hint))
        data = _extract_json(raw)
        if data is None:
            return _rules_fallback(message, state or {})
        return _to_turn(data)
    except Exception as e:  # noqa: BLE001
        log.warning("understand_turn failed -> rules fallback: %s", e)
        return _rules_fallback(message, state or {})
