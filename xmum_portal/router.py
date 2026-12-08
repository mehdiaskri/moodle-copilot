"""
Optional FastAPI router for the personal XMUM Student Portal module.

Mounted in `local_api.py` ONLY when `ENABLE_XMUM_PORTAL=true`.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import PlainTextResponse

from .auth import load_xmum_cookies
from .calculator import (
    build_upcoming_notifications,
    calculate_gpa_forecast,
    generate_ics_calendar,
)
from .config import XMUM_GRADE_POINTS, is_xmum_portal_enabled
from .models import GpaForecastRequest, GpaForecastResponse, PortalSnapshot
from .scraper import sync_xmum_portal
from .storage import load_snapshot

router = APIRouter(prefix="/api/xmum", tags=["XMUM Personal Portal"])


@router.get("/status")
def xmum_status():
    snapshot = load_snapshot()
    return {
        "enabled": is_xmum_portal_enabled(),
        "has_cookies": load_xmum_cookies() is not None,
        "last_synced_at": snapshot.last_synced_at,
        "timetable_count": len(snapshot.timetable),
        "finals_count": len(snapshot.finals),
        "evaluation_open": snapshot.evaluation.is_available,
        "grade_scale": XMUM_GRADE_POINTS,
    }


@router.get("/snapshot", response_model=PortalSnapshot)
def get_xmum_snapshot():
    return load_snapshot()


@router.post("/sync", response_model=PortalSnapshot)
def trigger_xmum_sync():
    try:
        return sync_xmum_portal()
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"XMUM sync failed: {exc}") from exc


@router.post("/gpa/forecast", response_model=GpaForecastResponse)
def forecast_gpa(req: GpaForecastRequest):
    snapshot = load_snapshot()
    try:
        return calculate_gpa_forecast(req, stored_gpa=snapshot.gpa)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/notifications/upcoming")
def get_upcoming_notifications(
    lecture_window_minutes: int = Query(30, ge=5, le=240),
    finals_window_days: int = Query(14, ge=1, le=90),
):
    snapshot = load_snapshot()
    items = build_upcoming_notifications(
        timetable=snapshot.timetable,
        finals=snapshot.finals,
        evaluation=snapshot.evaluation,
        lecture_window_minutes=lecture_window_minutes,
        finals_window_days=finals_window_days,
    )
    return {"notifications": [item.model_dump() for item in items]}


@router.get("/export/ics", response_class=PlainTextResponse)
def export_xmum_ics(semester_weeks: int = Query(14, ge=1, le=20)):
    snapshot = load_snapshot()
    ics_text = generate_ics_calendar(
        timetable=snapshot.timetable,
        finals=snapshot.finals,
        semester_weeks=semester_weeks,
    )
    return PlainTextResponse(
        content=ics_text,
        media_type="text/calendar",
        headers={"Content-Disposition": 'attachment; filename="xmum_schedule.ics"'},
    )
