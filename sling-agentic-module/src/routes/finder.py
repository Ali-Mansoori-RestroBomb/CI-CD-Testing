import asyncio
import hmac
import io
import csv
import os
from collections import Counter
from datetime import date, datetime, timezone
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import RedirectResponse, Response
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse
from src.models.finder import (
    CoverageCheckRequest, CoverageCheckResponse,
    WaitlistRequest, WaitlistResponse,
    RecommendRequest, RecommendResponse,
    FeedbackRequest, FeedbackResponse, ScoreResponse,
    EventBatch, EventAck,
    ConciergeRequest,
)
from src.services.finder import coverage as coverage_svc
from src.services.finder.orchestrator import recommend as recommend_svc
from src.services.finder.feedback import submit_feedback as feedback_svc, get_score as score_svc
from src.services.finder.restaurant_detail import get_restaurant as get_restaurant_svc
from src.services.finder.admin import kpi_summary
from src.services.finder import insights as _insights
from src.services.finder.trending import get_trending as trending_svc
from src.services.finder.response_utils import public_recommend_dict
from src.models.finder_group import CreateGroupReq, JoinReq
from src.services.finder import group_store as gstore
from src.services.finder import name_search
from src.services.finder import group_solve as gsolve
from src.services.finder.poll_events import (
    build_poll_vote_row, build_poll_won_row, build_poll_option_impression_rows,
    emit_poll_events,
)


def _group_db():
    from src.services.finder.orchestrator import _db
    return _db()


def _require_admin(x_finder_admin_token: str | None = Header(default=None)):
    expected = os.environ.get("FINDER_ADMIN_TOKEN")
    # Constant-time compare to avoid a timing oracle on the token (audit M7).
    # Fails closed when the env var is unset.
    if not expected or not hmac.compare_digest(x_finder_admin_token or "", expected):
        raise HTTPException(status_code=403, detail="admin only")

router = APIRouter(prefix="/finder", tags=["finder"])


@router.get("/healthz")
async def healthz():
    return {"status": "ok", "service": "finder"}


@router.post("/coverage/check", response_model=CoverageCheckResponse)
async def coverage_check(req: CoverageCheckRequest):
    if req.lat is not None and req.lng is not None:
        city = coverage_svc.detect_city_from_geo(req.lat, req.lng)
    else:
        city = coverage_svc.normalise_city_hint(req.cityHint)
    return coverage_svc.coverage_response(city)


@router.post("/waitlist", response_model=WaitlistResponse)
async def waitlist(
    req: WaitlistRequest,
    x_finder_device_id: str | None = Header(default=None),
):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    pos = await coverage_svc.add_to_waitlist(
        city=req.city,
        device_id=x_finder_device_id,
        phone=req.phone,
        email=req.email,
        source_query=req.sourceQuery,
        lat=req.lat,
        lng=req.lng,
    )
    return WaitlistResponse(ok=True, position=pos)



@router.post("/recommend")
async def recommend(
    req: RecommendRequest,
    x_finder_device_id: str | None = Header(default=None),
    x_finder_no_llm: str | None = Header(default=None),
):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    no_llm = (x_finder_no_llm == "1")
    try:
        full = await recommend_svc(req, x_finder_device_id, no_llm=no_llm)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    # Strip internal fields before sending to the client (EXPOSURE-1).
    # response_model is intentionally removed so FastAPI doesn't re-add the
    # excluded keys during response validation.
    return public_recommend_dict(full)


@router.post("/feedback", response_model=FeedbackResponse)
async def feedback(
    req: FeedbackRequest,
    x_finder_device_id: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    from src.services.finder.auth_verify import verify_supabase_jwt, bearer_from_header
    user_id = verify_supabase_jwt(bearer_from_header(authorization))
    if not user_id:
        raise HTTPException(status_code=401, detail="login required to rate a place")
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "mongo":
        from src.services.finder.feedback import submit_feedback_async
        resp = await submit_feedback_async(req, x_finder_device_id, user_id=user_id)
    else:
        resp = feedback_svc(req, x_finder_device_id, user_id=user_id)
    # taste memory — every feedback type (tag/share/return) is a POSITIVE signal → loved.
    try:
        from src.services.finder import taste as _taste
        if _taste.taste_enabled():
            await _taste.record_feedback(x_finder_device_id, req.restaurantId, "loved")
    except Exception:  # noqa: BLE001 — never block feedback on memory
        pass
    return resp


@router.get("/score", response_model=ScoreResponse)
async def score(x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "mongo":
        from src.services.finder.feedback import get_score_async
        return await get_score_async(x_finder_device_id)
    return score_svc(x_finder_device_id)


@router.post("/events", response_model=EventAck)
async def events(batch: EventBatch, x_finder_device_id: str | None = Header(default=None)):
    """Phase D1 — batched behavioural events from the PWA (fire-and-forget).
    Validated against the closed EventType vocab; written to finder_events.
    Device id is anonymous; rate-limited at the Node proxy."""
    from src.services.finder.event_area import strip_coords, coarse_area, area_for_restaurant
    now = datetime.now(timezone.utc).isoformat()
    device_id = x_finder_device_id or batch.deviceId
    rows = []
    for e in batch.events:
        # Open registry: unknown types are accepted + tagged by analytics_store
        # (never dropped) so new events don't need a code change to start flowing.
        rows.append({
            "device_id": device_id,
            "session_id": e.sessionId,
            "event_type": e.type,
            "restaurant_id": e.restaurantId,
            "area": (await area_for_restaurant(e.restaurantId)) or coarse_area(e.area),
            "cuisines": e.cuisines,
            "query": e.query,
            "props": strip_coords(e.props or {}),
            "source": e.source,
            "created_at": now,
            "viewer_id": e.viewerId,
            "poll_id": e.pollId,
            "result_position": e.resultPosition,
        })
    from src.services.finder import analytics_store
    accepted = await analytics_store.record_events(rows)
    return {"ok": True, "accepted": accepted}


@router.post("/concierge")
async def concierge(req: ConciergeRequest, request: Request,
                    x_finder_device_id: str | None = Header(default=None)):
    """Streaming AI concierge (SSE). Anonymous, device-id scoped. New engine."""
    device_id = x_finder_device_id or "anon"
    ctx = req.context.model_dump(exclude_none=True) if req.context else {}
    # Coarse IP location — ONLY when the diner sent no GPS (don't spend a lookup otherwise).
    # The engine uses it as the LAST-resort anchor (after GPS / named area / saved area).
    if ctx.get("lat") is None or ctx.get("lng") is None:
        try:
            from src.services.finder.ip_geo import coarse_location, client_ip
            loc = await coarse_location(client_ip(request))
            if loc:
                ctx["ip_lat"], ctx["ip_lng"], ctx["ip_city"] = loc["lat"], loc["lng"], loc.get("city")
        except Exception:  # noqa: BLE001 — never block a turn on IP geo
            pass
    history = [t.model_dump() for t in req.history]
    from src.services.finder.engine.orchestrator import run_turn
    return EventSourceResponse(
        run_turn(req.message, history, ctx, device_id, req.sessionId)
    )


@router.get("/restaurant/{slug}")
async def restaurant_detail(slug: str):
    doc = await get_restaurant_svc(slug)
    if not doc:
        raise HTTPException(status_code=404, detail="not found")
    return doc


@router.get("/trending")
async def trending(
    area: str | None = None,
    limit: int = 10,
    lat: float | None = None,
    lng: float | None = None,
):
    """Cold-start landing data. Returns top `limit` (default 10) trending
    picks weighted by community tags + cross-source presence + freshness +
    enrichment quality + festival calendar.

    Query params:
      area  — optional area filter (Bandra, Andheri, etc.)
      limit — max picks to return (default 10, cap 50)
      lat   — user latitude for proximity-aware ordering
      lng   — user longitude for proximity-aware ordering

    Cached for 1 hour per (area or "ALL") when lat/lng absent.
    """
    limit = max(1, min(limit, 50))
    return {
        "picks": await trending_svc(
            area=area, limit=limit, user_lat=lat, user_lng=lng,
        ),
    }


@router.get("/search")
async def search(q: str = "", limit: int = 8):
    """Anonymous name-prefix search over Google-sourced restaurants.

    Returns up to `limit` (floor 0, cap 20) public-shape results.
    Empty for queries shorter than 2 chars (handled by name_search).
    No auth, no LLM.
    """
    db = _group_db()
    results = await name_search.search_restaurants(
        db.finderrestaurants, q, limit=min(max(limit, 0), 20),
    )
    return {"results": results}


@router.get("/admin/kpi", dependencies=[Depends(_require_admin)])
async def admin_kpi():
    return await kpi_summary()


def _days(days: int) -> int:
    return max(1, min(90, days))

@router.get("/admin/overview", dependencies=[Depends(_require_admin)])
async def admin_overview(days: int = 30):
    return await _insights.overview(_days(days))

@router.get("/admin/demand-gap", dependencies=[Depends(_require_admin)])
async def admin_demand_gap(days: int = 30):
    return {"rows": await _insights.demand_gap(_days(days))}

@router.get("/admin/restaurant-demand", dependencies=[Depends(_require_admin)])
async def admin_restaurant_demand(days: int = 30):
    return {"rows": await _insights.restaurant_demand(_days(days))}

@router.get("/admin/search-intel", dependencies=[Depends(_require_admin)])
async def admin_search_intel(days: int = 30):
    return await _insights.search_intel(_days(days))

@router.get("/admin/concierge-group", dependencies=[Depends(_require_admin)])
async def admin_concierge_group(days: int = 30):
    return await _insights.concierge_group(_days(days))


@router.get("/admin/funnel", dependencies=[Depends(_require_admin)])
async def admin_funnel(days: int = 30):
    """The visit funnel: viewed → going → went → tagged, with conversion rates.
    going/went/tagged from the Mongo intent lifecycle; viewed from finder_events."""
    from src.services.finder import intents
    d = _days(days)
    counts = await intents.funnel_totals(d)
    counts["viewed"] = await _insights.view_count(d)
    v, g, w, t = counts["viewed"], counts["going"], counts["went"], counts["tagged"]
    counts["rates"] = {
        "view_to_going": round(g / v, 4) if v else 0.0,
        "going_to_went": round(w / g, 4) if g else 0.0,
        "went_to_tagged": round(t / w, 4) if w else 0.0,
    }
    return counts


# ── Demand-receipt dashboard RPCs (Phase 4) ──────────────────────────────────


@router.get("/admin/receipt-funnel", dependencies=[Depends(_require_admin)])
async def admin_receipt_funnel(week_start: str | None = None):
    """Receipt funnel for a given week (sent → clicked → claim_started → claimed).

    ``week_start`` is an ISO date string (YYYY-MM-DD, must be a Monday).
    When omitted, defaults to the previous complete IST Mon–Sun week.
    Numbers come directly from the ``finder_fn_receipt_funnel`` RPC so they
    match the owner-facing receipt rows exactly.
    """
    from src.services.finder.weekly_rollup import previous_ist_week_start
    from src.services.finder.admin import _sb

    if week_start:
        try:
            ws = date.fromisoformat(week_start)
        except ValueError:
            raise HTTPException(status_code=400, detail="week_start must be an ISO date string (YYYY-MM-DD)")
        if ws.weekday() != 0:
            raise HTTPException(status_code=400, detail="week_start must be a Monday")
    else:
        ws = previous_ist_week_start()

    def _fetch():
        sb = _sb()
        res = sb.rpc("finder_fn_receipt_funnel", {"p_week_start": ws.isoformat()}).execute()
        return res.data

    result = await asyncio.to_thread(_fetch)
    # RPC returns a single JSON object; Supabase wraps scalar RPC returns in a list
    if isinstance(result, list):
        result = result[0] if result else {}
    return result or {}


@router.get("/admin/area-trend", dependencies=[Depends(_require_admin)])
async def admin_area_trend(weeks: int = 8):
    """Per-area weekly trend for the last N weeks (1–26, default 8).

    Aggregated directly from ``finder_events`` (the catalog lives in MongoDB,
    not Postgres).  Returns RAW directional event counts — not the deduped
    owner-facing rollup numbers.
    """
    from src.services.finder.admin import _sb

    p_weeks = max(1, min(26, weeks))

    def _fetch():
        sb = _sb()
        res = sb.rpc("finder_fn_area_weekly_trend", {"p_weeks": p_weeks}).execute()
        return res.data

    result = await asyncio.to_thread(_fetch)
    # RPC returns a JSON array; Supabase may wrap in a list-of-one
    if isinstance(result, list) and len(result) == 1 and not isinstance(result[0], dict):
        result = result[0]
    if result is None:
        result = []
    return {"weeks": p_weeks, "rows": result}


# ── Web push (Phase 2 notifications) ─────────────────────────────────────────


class _PushSub(BaseModel):
    subscription: dict
    topics: list[str] | None = None


class _PushUnsub(BaseModel):
    endpoint: str


class _Broadcast(BaseModel):
    title: str
    body: str = ""
    url: str = "/"
    icon: str | None = None
    topic: str | None = None   # segment filter (group|reengage|activity|place); None = everyone
    tag: str | None = None     # collapse key so repeats replace, not stack


@router.get("/push/public-key")
async def push_public_key():
    """The browser needs the VAPID public key to create a subscription."""
    from src.services.finder import push_sender as ps
    return {"publicKey": ps.public_key(), "configured": ps.is_configured()}


@router.post("/push/subscribe")
async def push_subscribe(body: _PushSub,
                         x_finder_device_id: str | None = Header(default=None),
                         user_agent: str | None = Header(default=None)):
    from src.services.finder import push_sender as ps
    try:
        await ps.store_subscription(x_finder_device_id or "anon",
                                    body.subscription, user_agent, body.topics)
    except ValueError:
        raise HTTPException(400, "invalid subscription")
    return {"ok": True}


@router.post("/push/unsubscribe")
async def push_unsubscribe(body: _PushUnsub):
    from src.services.finder import push_sender as ps
    await ps.delete_subscription(body.endpoint)
    return {"ok": True}


@router.get("/admin/push/stats", dependencies=[Depends(_require_admin)])
async def admin_push_stats():
    from src.services.finder import push_sender as ps
    return {"configured": ps.is_configured(),
            "subscribers": await ps.subscriber_count()}


@router.post("/admin/push/broadcast", dependencies=[Depends(_require_admin)])
async def admin_push_broadcast(body: _Broadcast):
    """The marketing 'send' command — push a notification to all subscribers
    (optionally a topic segment). Prunes expired endpoints. Returns counts."""
    from src.services.finder import push_sender as ps
    if not (body.title or "").strip():
        raise HTTPException(400, "title required")
    return await ps.send_broadcast(body.title, body.body,
                                   body.url, body.icon, body.topic, body.tag)


# ── Weekly demand-receipt rollup (admin) ─────────────────────────────────────


class _WeeklyRollupBody(BaseModel):
    week_start: str | None = None  # ISO date string "YYYY-MM-DD"; omit → last complete week


@router.post("/admin/weekly-rollup", dependencies=[Depends(_require_admin)])
async def admin_weekly_rollup(body: _WeeklyRollupBody = _WeeklyRollupBody()):
    """Trigger an idempotent rollup of finder_events → restaurant_weekly_stats.

    Accepts an optional ``week_start`` ISO date (must be a Monday).  When
    omitted the previous complete IST Mon-Sun week is used.  Re-running for
    the same week_start produces identical rows (upsert).
    """
    from src.services.finder.weekly_rollup import run_weekly_rollup, previous_ist_week_start

    ws: date | None = None
    if body.week_start:
        try:
            ws = date.fromisoformat(body.week_start)
        except ValueError:
            raise HTTPException(status_code=400, detail="week_start must be an ISO date string (YYYY-MM-DD)")
        if ws.weekday() != 0:
            raise HTTPException(status_code=400, detail="week_start must be a Monday")

    return await run_weekly_rollup(ws)


# ── Demand-receipt admin endpoints ────────────────────────────────────────────


class _ReceiptGenerateBody(BaseModel):
    week_start: str  # ISO date "YYYY-MM-DD", must be a Monday


@router.post("/admin/receipts/generate", dependencies=[Depends(_require_admin)])
async def admin_receipts_generate(body: _ReceiptGenerateBody):
    """Generate (or re-generate idempotently) demand receipts for a week.

    Reads restaurant_weekly_stats, filters by threshold, looks up names from
    Mongo, and upserts finder_receipts rows.  Re-running is safe: the
    receipt_id (and therefore the claim URL) is stable once created.
    """
    try:
        ws = date.fromisoformat(body.week_start)
    except ValueError:
        raise HTTPException(status_code=400, detail="week_start must be an ISO date string (YYYY-MM-DD)")
    if ws.weekday() != 0:
        raise HTTPException(status_code=400, detail="week_start must be a Monday")

    from src.services.finder.receipts import generate_demand_receipts
    return await generate_demand_receipts(ws)


@router.get("/admin/receipts", dependencies=[Depends(_require_admin)])
async def admin_receipts_list(
    week_start: str = Query(..., description="ISO date YYYY-MM-DD (Monday)"),
    format: str = Query("json", description="json or csv"),
):
    """Return stored finder_receipts for the given week.

    ``format=csv`` returns CSV text with columns:
      restaurant_id, week_start, status, claim_url, message_text
    """
    try:
        date.fromisoformat(week_start)  # validate format only
    except ValueError:
        raise HTTPException(status_code=400, detail="week_start must be an ISO date string (YYYY-MM-DD)")

    def _fetch() -> list[dict]:
        from src.services.finder.admin import _sb
        sb = _sb()
        res = (
            sb.from_("finder_receipts")
            .select("*")
            .eq("week_start", week_start)
            .execute()
        )
        return res.data or []

    rows = await asyncio.to_thread(_fetch)

    if format == "csv":
        output = io.StringIO()
        writer = csv.DictWriter(
            output,
            fieldnames=["restaurant_id", "week_start", "status", "claim_url", "message_text"],
            extrasaction="ignore",
            quoting=csv.QUOTE_ALL,
        )
        writer.writeheader()
        writer.writerows(rows)
        return Response(content=output.getvalue(), media_type="text/csv")

    return {"week_start": week_start, "count": len(rows), "receipts": rows}


# ── Claim attribution hop (PUBLIC) ────────────────────────────────────────────


@router.get("/claim/{receipt_id}")
async def claim_link_click(
    receipt_id: str,
    r: str = Query(default="", description="restaurant_id from the claim URL"),
):
    """Attribution hop — records claim_link_clicked, bumps receipt status, then
    302-redirects to the PWA claim page.  Never 500s: the redirect always fires.
    """
    _app_base = os.environ.get("RECEIPT_APP_BASE", "https://app.restrofinder.com")
    redirect_url = f"{_app_base}/claim/{receipt_id}?r={r}"

    restaurant_id = r or None

    # Fire-and-forget: record the click event (best-effort, never blocks redirect)
    async def _record_click():
        try:
            from src.services.finder import analytics_store
            now = datetime.now(timezone.utc).isoformat()
            await analytics_store.record_events([{
                    "device_id":       None,
                    "session_id":      None,
                    "viewer_id":       None,
                    "event_type":      "claim_link_clicked",
                    "restaurant_id":   restaurant_id,
                    "area":            None,
                    "cuisines":        None,
                    "query":           None,
                    "result_position": None,
                    "poll_id":         None,
                    "props":           {"receipt_id": receipt_id},
                    "source":          "claim",
                    "created_at":      now,
                }])
        except Exception:
            pass  # analytics must never break the redirect

    # Bump receipt status pending/sent → clicked (never downgrade)
    async def _bump_status():
        try:
            from src.services.finder.admin import _sb
            def _do():
                sb = _sb()
                # Fetch first so we don't downgrade claim_started / claimed
                res = (
                    sb.from_("finder_receipts")
                    .select("status")
                    .eq("receipt_id", receipt_id)
                    .limit(1)
                    .execute()
                )
                row = (res.data or [None])[0]
                if row and row["status"] in ("pending", "sent"):
                    sb.from_("finder_receipts").update(
                        {"status": "clicked", "updated_at": datetime.now(timezone.utc).isoformat()}
                    ).eq("receipt_id", receipt_id).execute()
            await asyncio.to_thread(_do)
        except Exception:
            pass

    # Launch both tasks concurrently but do NOT await — fire and forget
    asyncio.create_task(_record_click())
    asyncio.create_task(_bump_status())

    return RedirectResponse(url=redirect_url, status_code=302)


# ── Claim flow endpoints (PUBLIC) ─────────────────────────────────────────────


@router.post("/claim/{receipt_id}/start")
async def claim_start(receipt_id: str):
    """Record profile_claim_started and advance receipt status → claim_started."""

    def _fetch_and_advance():
        from src.services.finder.admin import _sb
        sb = _sb()
        res = (
            sb.from_("finder_receipts")
            .select("receipt_id, restaurant_id, status")
            .eq("receipt_id", receipt_id)
            .limit(1)
            .execute()
        )
        row = (res.data or [None])[0]
        if not row:
            return None, None
        rid = row["restaurant_id"]
        current_status = row["status"]
        # Only advance forward; don't downgrade 'claimed'
        if current_status in ("pending", "sent", "clicked"):
            sb.from_("finder_receipts").update(
                {"status": "claim_started", "updated_at": datetime.now(timezone.utc).isoformat()}
            ).eq("receipt_id", receipt_id).execute()
        return rid, current_status

    try:
        restaurant_id, _status = await asyncio.to_thread(_fetch_and_advance)
    except Exception:
        restaurant_id = None

    if restaurant_id is None:
        raise HTTPException(status_code=404, detail="receipt not found")

    # Emit event fire-and-forget
    async def _emit():
        try:
            from src.services.finder import analytics_store
            now = datetime.now(timezone.utc).isoformat()
            await analytics_store.record_events([{
                    "device_id":       None,
                    "session_id":      None,
                    "viewer_id":       None,
                    "event_type":      "profile_claim_started",
                    "restaurant_id":   restaurant_id,
                    "area":            None,
                    "cuisines":        None,
                    "query":           None,
                    "result_position": None,
                    "poll_id":         None,
                    "props":           {"receipt_id": receipt_id},
                    "source":          "claim",
                    "created_at":      now,
                }])
        except Exception:
            pass

    asyncio.create_task(_emit())

    # Attempt to look up the restaurant name from Mongo
    name: str | None = None
    try:
        from src.services.finder.orchestrator import _db as _motor_db
        doc = await _motor_db().finderrestaurants.find_one(
            {"finderSlug": restaurant_id}, {"name": 1, "_id": 0}
        )
        if doc:
            name = doc.get("name")
    except Exception:
        pass

    return {"ok": True, "restaurant_id": restaurant_id, "name": name}


class _ClaimCompleteBody(BaseModel):
    ownerPhone: str


@router.post("/claim/{receipt_id}/complete")
async def claim_complete(receipt_id: str, body: _ClaimCompleteBody):
    """Store owner phone, emit profile_claim_completed, set status → claimed."""
    if not body.ownerPhone or not body.ownerPhone.strip():
        raise HTTPException(status_code=400, detail="ownerPhone is required")

    def _complete():
        from src.services.finder.admin import _sb
        sb = _sb()
        res = (
            sb.from_("finder_receipts")
            .select("restaurant_id, status")
            .eq("receipt_id", receipt_id)
            .limit(1)
            .execute()
        )
        row = (res.data or [None])[0]
        if not row:
            return None
        # Advance to claimed regardless of current status (any forward step is fine)
        sb.from_("finder_receipts").update({
            "status":      "claimed",
            "owner_phone": body.ownerPhone.strip(),
            "updated_at":  datetime.now(timezone.utc).isoformat(),
        }).eq("receipt_id", receipt_id).execute()
        return row["restaurant_id"]

    try:
        restaurant_id = await asyncio.to_thread(_complete)
    except Exception:
        raise HTTPException(status_code=500, detail="could not complete claim")

    if restaurant_id is None:
        raise HTTPException(status_code=404, detail="receipt not found")

    # Emit event fire-and-forget (no PII in props — DPDP)
    async def _emit():
        try:
            from src.services.finder import analytics_store
            now = datetime.now(timezone.utc).isoformat()
            await analytics_store.record_events([{
                    "device_id":       None,
                    "session_id":      None,
                    "viewer_id":       None,
                    "event_type":      "profile_claim_completed",
                    "restaurant_id":   restaurant_id,
                    "area":            None,
                    "cuisines":        None,
                    "query":           None,
                    "result_position": None,
                    "poll_id":         None,
                    "props":           {
                        "receipt_id":         receipt_id,
                        "owner_phone_present": True,
                    },
                    "source":          "claim",
                    "created_at":      datetime.now(timezone.utc).isoformat(),
                }])
        except Exception:
            pass

    asyncio.create_task(_emit())

    return {"ok": True}


# ── Visit intent loop (i'm going → did you go? → went + tag) ──────────────────


class _Intent(BaseModel):
    slug: str
    name: str | None = None
    area: str | None = None


class _IntentConfirm(BaseModel):
    slug: str
    went: bool = True
    vibeTag: str | None = None
    name: str | None = None


@router.post("/intent")
async def create_intent(body: _Intent, x_finder_device_id: str | None = Header(default=None)):
    """'I'm going' — record intent to visit (anonymous, device-scoped)."""
    if not x_finder_device_id:
        raise HTTPException(400, "X-Finder-Device-Id required")
    from src.services.finder import intents
    return await intents.create_going(x_finder_device_id, body.slug, body.name, body.area)


@router.post("/intent/confirm")
async def confirm_intent(body: _IntentConfirm, x_finder_device_id: str | None = Header(default=None)):
    """Close the loop — went (optionally with a vibe tag) or skipped."""
    if not x_finder_device_id:
        raise HTTPException(400, "X-Finder-Device-Id required")
    from src.services.finder import intents
    return await intents.confirm(x_finder_device_id, body.slug, body.went, body.vibeTag, body.name)


@router.get("/intent/pending")
async def pending_intents(x_finder_device_id: str | None = Header(default=None)):
    """In-app check-in fallback — going-intents old enough to ask about."""
    if not x_finder_device_id:
        return {"pending": []}
    from src.services.finder import intents
    return {"pending": await intents.pending_for_device(x_finder_device_id)}


# ── DPDP data-subject rights (DPDP-3) ────────────────────────────────────────


@router.post("/me/export")
async def me_export(x_finder_device_id: str | None = Header(default=None)):
    """Return all Supabase rows tied to this device_id (DPDP right of access)."""
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    from src.services.finder import data_rights as dr
    return await dr.export_device_data(x_finder_device_id)


@router.post("/me/delete")
async def me_delete(x_finder_device_id: str | None = Header(default=None)):
    """Erase all data tied to this device_id (DPDP right to erasure)."""
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    from src.services.finder import data_rights as dr
    return await dr.delete_device_data(x_finder_device_id)


# ── B3 Group Decision endpoints ──────────────────────────────────────────────


@router.post("/group")
async def create_group(req: CreateGroupReq, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(400, "X-Finder-Device-Id required")
    db = _group_db()
    await gstore.ensure_indexes(db.finder_groups)
    g = await gstore.create_group(db.finder_groups, area=req.area, occasion=req.occasion,
                                  creator_device=x_finder_device_id, creator=req.creator.model_dump())
    return {"shortCode": g["shortCode"], "status": g["status"]}


@router.get("/group/{code}")
async def get_group(code: str):
    g = await gstore.get_group(_group_db().finder_groups, code)
    if not g:
        raise HTTPException(404, "group not found")
    g.pop("_id", None)
    return g


@router.post("/group/{code}/join")
async def join_group(code: str, req: JoinReq, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(400, "X-Finder-Device-Id required")
    db = _group_db()
    g = await gstore.get_group(db.finder_groups, code)
    if not g:
        raise HTTPException(404, "group not found")
    if g["status"] == "decided":
        raise HTTPException(409, "group already decided")
    updated = await gstore.add_member(db.finder_groups, code, device=x_finder_device_id, join=req.model_dump())
    if len([m for m in updated["members"] if m["deviceId"] == x_finder_device_id]) == 0:
        raise HTTPException(409, "group is full")
    updated.pop("_id", None)
    return updated


class _Relax(BaseModel):
    relax: list[str] = []


class _Vote(BaseModel):
    slug: str


class _Nudge(BaseModel):
    type: str


async def _require_creator(db, code, device):
    g = await gstore.get_group(db.finder_groups, code)
    if not g:
        raise HTTPException(404, "group not found")
    if g["creatorDeviceId"] != device:
        raise HTTPException(403, "only the group creator can do this")
    return g


@router.post("/group/{code}/solve")
async def solve_group(code: str, body: _Relax, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(400, "X-Finder-Device-Id required")
    db = _group_db()
    g = await _require_creator(db, code, x_finder_device_id)
    # Capture status before mutating so we can guard the once-only impression emit.
    was_solved = g.get("status") == "solved"
    merged = gsolve.merge_constraints(g["members"], area=g["area"], occasion=g.get("occasion"))
    res = await gsolve.solve_group(db, merged, relax=body.relax)
    await gstore.set_solved(db.finder_groups, code, pick_slugs=res["pickSlugs"],
                            blocker=res["blocker"], relaxed=res.get("relaxedConstraints", []))
    # Emit poll_option_impression exactly once — on the FIRST transition into
    # solved state.  Re-solves (creator taps again) do NOT re-emit, avoiding
    # the ~125× duplicate problem that existed when this fired on every GET.
    if not was_solved:
        pick_slugs = res.get("pickSlugs", [])
        if pick_slugs:
            await emit_poll_events(
                build_poll_option_impression_rows(code=code, slugs=pick_slugs)
            )
    out = await gstore.get_group(db.finder_groups, code); out.pop("_id", None)
    return out


@router.post("/group/{code}/vote")
async def vote_group(code: str, body: _Vote, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(400, "X-Finder-Device-Id required")
    db = _group_db()
    g = await gstore.get_group(db.finder_groups, code)
    if not g:
        raise HTTPException(404, "group not found")
    if not any(m["deviceId"] == x_finder_device_id for m in g["members"]):
        raise HTTPException(403, "join the group first")
    await gstore.vote(db.finder_groups, code, device=x_finder_device_id, slug=body.slug)
    await emit_poll_events([build_poll_vote_row(code=code, slug=body.slug)])
    out = await gstore.get_group(db.finder_groups, code); out.pop("_id", None)
    return out


@router.post("/group/{code}/decide")
async def decide_group(code: str, x_finder_device_id: str | None = Header(default=None)):
    db = _group_db()
    # Read the group BEFORE decide() clears votes so we can compute margin/losing.
    g_before = await _require_creator(db, code, x_finder_device_id)
    pick = await gstore.decide(db.finder_groups, code)
    if pick:
        votes = list((g_before.get("votes") or {}).values())
        total_votes = len(votes)
        if votes:
            counts = Counter(votes)
            sorted_counts = sorted(counts.values(), reverse=True)
            winner_count = sorted_counts[0]
            second_count = sorted_counts[1] if len(sorted_counts) > 1 else 0
            margin = winner_count - second_count
            losing = [slug for slug in counts if slug != pick]
        else:
            margin = 0
            losing = []
        # Emit poll_won at most once per decided poll.  Guard on the pre-decide
        # status so that a creator double-tapping "Decide" (or a reopen→decide
        # from the same already-decided state) does not emit a duplicate row.
        # A genuine reopen clears status back to "solved", so a real re-decision
        # after a reopen will still emit correctly.
        if g_before.get("status") != "decided":
            await emit_poll_events([build_poll_won_row(
                code=code, winner_slug=pick,
                total_votes=total_votes, margin=margin, losing=losing,
            )])
    return {"finalPick": pick}


@router.post("/group/{code}/reopen")
async def reopen_group(code: str, x_finder_device_id: str | None = Header(default=None)):
    db = _group_db()
    await _require_creator(db, code, x_finder_device_id)
    await gstore.reopen(db.finder_groups, code)
    return {"ok": True}


@router.post("/group/{code}/nudge")
async def nudge_group(code: str, body: _Nudge, x_finder_device_id: str | None = Header(default=None)):
    db = _group_db()
    g = await gstore.get_group(db.finder_groups, code)
    if not g:
        raise HTTPException(404, "group not found")
    me = next((m for m in g["members"] if m["deviceId"] == x_finder_device_id), None)
    if not me:
        raise HTTPException(403, "join the group first")
    await gstore.nudge(db.finder_groups, code, username=me["username"], type_=body.type)
    return {"ok": True}
