from fastapi import APIRouter, Header, HTTPException
from src.models.finder import (
    CoverageCheckRequest, CoverageCheckResponse,
    WaitlistRequest, WaitlistResponse,
    RecommendRequest, RecommendResponse,
    FeedbackRequest, FeedbackResponse, ScoreResponse,
)
from src.services.finder import coverage as coverage_svc
from src.services.finder.orchestrator import recommend as recommend_svc
from src.services.finder.feedback import submit_feedback as feedback_svc, get_score as score_svc
from src.services.finder.restaurant_detail import get_restaurant as get_restaurant_svc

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
    )
    return WaitlistResponse(ok=True, position=pos)


@router.post("/recommend", response_model=RecommendResponse)
async def recommend(
    req: RecommendRequest,
    x_finder_device_id: str | None = Header(default=None),
):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    try:
        return await recommend_svc(req, x_finder_device_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@router.post("/feedback", response_model=FeedbackResponse)
async def feedback(req: FeedbackRequest, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    return feedback_svc(req, x_finder_device_id)


@router.get("/score", response_model=ScoreResponse)
async def score(x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(status_code=400, detail="X-Finder-Device-Id required")
    return score_svc(x_finder_device_id)


@router.get("/restaurant/{slug}")
async def restaurant_detail(slug: str):
    doc = await get_restaurant_svc(slug)
    if not doc:
        raise HTTPException(status_code=404, detail="not found")
    return doc
