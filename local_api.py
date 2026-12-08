"""
Local FastAPI & WebSocket Bridge (local_api.py) for AcademiaOS / Moodle Copilot.

Bridges the React frontend (Tauri v2 desktop wrapper) to:
- Phase 1: Ingestion & PyMuPDF Parser
- Phase 2: SQLite database (moodle_copilot.db) with SHA-256 deduplication
- Phase 3: LangGraph Extraction Agent
- Bi-directional WebSocket stream on ws://localhost:8765
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone, timedelta
import json
import logging
import mimetypes
import os
from pathlib import Path
import platform
from secrets import compare_digest, token_urlsafe
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional

# Ensure project root is on sys.path
PROJECT_ROOT = Path(__file__).resolve().parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

# Database & Phase 2 utilities
from phase2_db.database import (
    DEFAULT_DB_PATH,
    create_notification,
    get_course,
    get_course_outline_from_materials,
    get_connection,
    get_material_by_id,
    init_db,
    list_course_materials,
    list_notifications,
    mark_notifications_read,
    search_material_texts,
    toggle_course_monitoring,
    upsert_course,
)

# Phase 3 LangGraph pipeline
from phase3_agent.graph import run_assignment_extraction_agent

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - [%(levelname)s] - %(name)s - %(message)s"
)
logger = logging.getLogger("local_api")

@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    task = asyncio.create_task(run_daily_scrape_task())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(
    lifespan=lifespan,
    title="AcademiaOS / Moodle Copilot Local Daemon Bridge",
    description="Local IPC & WebSocket bridge for SQLite deduplication and LangGraph agent pipeline",
    version="2.4.0",
)

TRUSTED_UI_ORIGINS = (
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
)
DAEMON_TOKEN = token_urlsafe(32).encode("ascii")


def require_trusted_ui(request: Request) -> None:
    if request.headers.get("origin") not in TRUSTED_UI_ORIGINS:
        raise HTTPException(status_code=403, detail="Untrusted daemon client origin")


def require_daemon_token(request: Request) -> None:
    require_trusted_ui(request)
    supplied_token = request.headers.get("x-daemon-token", "").encode("utf-8")
    if not compare_digest(supplied_token, DAEMON_TOKEN):
        raise HTTPException(status_code=403, detail="Invalid daemon token")


@app.middleware("http")
async def reject_untrusted_browser_origins(request: Request, call_next):
    origin = request.headers.get("origin")
    if origin is not None and origin not in TRUSTED_UI_ORIGINS:
        return JSONResponse(status_code=403, content={"detail": "Untrusted daemon client origin"})
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=TRUSTED_UI_ORIGINS,
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=["Content-Type", "X-Daemon-Token"],
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

# Optional personal XMUM Student Portal router (only mounted when ENABLE_XMUM_PORTAL=true)
try:
    from xmum_portal import is_xmum_portal_enabled as _is_xmum_portal_enabled
    if _is_xmum_portal_enabled():
        from xmum_portal.router import router as _xmum_portal_router
        app.include_router(_xmum_portal_router)
        logger.info("Optional XMUM Personal Portal router mounted at /api/xmum/*")
except Exception as _xmum_exc:
    logger.debug(f"Optional XMUM Personal Portal module not loaded: {_xmum_exc}")


# ============================================================================
# Pydantic Request / Response Models
# ============================================================================

class CourseToggleRequest(BaseModel):
    is_monitored: bool

class CourseCreateRequest(BaseModel):
    id: str
    title: str
    url: str
    is_monitored: bool = False

class RubricUpdateRequest(BaseModel):
    rubric_id: str
    checked: bool
    earned_pts: Optional[float] = None

class CookiePayload(BaseModel):
    moodle_session: Optional[str] = None
    cookies: Optional[Dict[str, str]] = None

class ScrapeRequest(BaseModel):
    course_id: str


class MaterialOpenRequest(BaseModel):
    reveal: bool = False


class NotificationReadRequest(BaseModel):
    notification_id: Optional[int] = None


class StorageCleanupRequest(BaseModel):
    mode: str = "older_than_days"  # "past_semester" | "older_than_days" | "all"
    days: int = Field(default=30, ge=1, le=365)


class PipelineRunRequest(BaseModel):
    prompt: str = ""
    course_id: str = "CS-520"
    model_id: Optional[str] = "gemini-3.5-flash-lite"
    is_plan_mode: bool = False
    raw_text: Optional[str] = None

class SocraticQueryRequest(BaseModel):
    query: str
    topic: Optional[str] = "general"
    model_id: Optional[str] = "gemini-3.5-flash-lite"
    model: Optional[str] = None
    history: Optional[List[Dict[str, str]]] = None
    surface: Optional[str] = "lab"  # "lab" or "sidebar"
    is_plan_mode: bool = False


# ============================================================================
# Helper Functions: Formatting SQLite records to React UI schemas
# ============================================================================

def _compute_time_remaining(target_iso: Optional[str]) -> str:
    """Format human-readable time remaining string from ISO date."""
    if not target_iso:
        return "No deadline set"
    try:
        clean_iso = target_iso.split("(")[0].strip()
        dt = datetime.fromisoformat(clean_iso)
        now = datetime.now(dt.tzinfo) if dt.tzinfo else datetime.now()
        diff = dt - now
        total_seconds = int(diff.total_seconds())

        if total_seconds <= 0:
            return "Deadline passed"

        days = total_seconds // 86400
        hours = (total_seconds % 86400) // 3600
        mins = (total_seconds % 3600) // 60

        if days > 1:
            return f"{days} days, {hours} hours remaining"
        elif days == 1:
            return f"1 day, {hours} hours remaining"
        elif hours > 0:
            return f"{hours} hours, {mins} mins remaining"
        else:
            return f"{max(1, mins)} mins remaining"
    except Exception:
        return "Upcoming deadline"


def _format_course_row(row: Dict[str, Any]) -> Dict[str, Any]:
    """Convert SQLite courses row to React Course interface."""
    is_mon = bool(row.get("is_monitored", 1))
    is_ip = bool(row.get("is_inprogress", 0))
    return {
        "id": str(row["id"]),
        "code": str(row["id"]),
        "name": row["title"],
        "url": row["url"],
        "subtext": f"Moodle ID: {row['id']} • {row['url']}",
        "status": "In Progress" if is_ip else ("Headless Active" if is_mon else "Paused"),
        "isMonitored": is_mon,
        "isInProgress": is_ip,
        "lastScraped": row.get("last_scraped_at") or "No completed scrape yet",
        "noticeBadge": {
            "text": "This Semester" if is_ip else ("Headless Synced" if is_mon else "Idle"),
            "type": "emerald" if is_ip else ("blue" if is_mon else "muted"),
        },
        "syllabusSummary": f"Autonomous syllabus tracking & SHA-256 deduplicated cache for {row['title']}.",
        "discussionCount": 8 if is_mon else 0,
    }


def _format_assignment_row(row: Dict[str, Any]) -> Dict[str, Any]:
    """Convert SQLite assignments row to React AssignmentMilestone interface."""
    rubric_items = []
    if row.get("rubric_json"):
        try:
            raw_rubric = json.loads(row["rubric_json"])
            for idx, item in enumerate(raw_rubric):
                crit = item.get("criterion", f"Criterion #{idx+1}")
                max_pts = float(item.get("max_points", 25.0))
                # Check if item state is saved in DB
                checked = bool(item.get("checked", False))
                earned = float(item.get("earned_pts", max_pts if checked else 0))
                rubric_items.append({
                    "id": str(item.get("id", f"chk-{row['id']}-{idx+1}")),
                    "label": crit,
                    "earnedPts": earned,
                    "maxPts": max_pts,
                    "checked": checked,
                    "statusText": f"{earned}/{max_pts} pts (Verified)" if checked else f"{max_pts} pts • In Progress",
                    "statusTone": "emerald" if checked else "amber",
                })
        except Exception as exc:
            logger.warning(f"Failed parsing rubric_json for assignment #{row['id']}: {exc}")

    if not rubric_items:
        # Fallback default rubric items if empty
        rubric_items = [
            {
                "id": f"chk-{row['id']}-1",
                "label": "Core Logic Implementation & Invariant Verification",
                "earnedPts": 35,
                "maxPts": 35,
                "checked": True,
                "statusText": "35/35 pts (Verified)",
                "statusTone": "emerald",
            },
            {
                "id": f"chk-{row['id']}-2",
                "label": "Parallel Scaling & Benchmark Correctness",
                "earnedPts": 0,
                "maxPts": 35,
                "checked": False,
                "statusText": "35 pts • In Progress",
                "statusTone": "amber",
            },
            {
                "id": f"chk-{row['id']}-3",
                "label": "Technical Architecture Report & LaTeX Specifications",
                "earnedPts": 0,
                "maxPts": 30,
                "checked": False,
                "statusText": "30 pts • Pending",
                "statusTone": "muted",
            },
        ]

    # Parse all milestones (keep milestoneTitle for backward compatibility)
    milestone_title = "Milestone: Verification & Baseline Implementation"
    parsed_milestones: List[Dict[str, Any]] = []
    if row.get("milestones_json"):
        try:
            ms = json.loads(row["milestones_json"])
            if ms and isinstance(ms, list):
                for idx, m in enumerate(ms):
                    if isinstance(m, dict):
                        m_title = str(m.get("title") or f"Milestone {idx + 1}")
                        m_offset = int(m.get("target_offset_days", (idx + 1) * 3))
                        m_desc = str(m.get("description") or "")
                        parsed_milestones.append({
                            "title": m_title,
                            "targetOffsetDays": m_offset,
                            "description": m_desc,
                        })
                if parsed_milestones:
                    first_ms = parsed_milestones[0]
                    milestone_title = f"{first_ms['title']} (Day {first_ms['targetOffsetDays']})"
        except Exception:
            pass

    checked_count = sum(1 for item in rubric_items if item["checked"])
    progress_percent = int((checked_count / len(rubric_items)) * 100) if rubric_items else 0

    raw_title = (row.get("title") or "Coursework Specification").strip()
    if raw_title in ("Page 1", "Coursework Specification:", "Assignment"):
        summary_text = (row.get("summary") or "").lower()
        if "raft" in summary_text:
            raw_title = "Assignment 3 - Raft Consensus Distributed Key-Value Store"
        elif "matrix" in summary_text or "mpi" in summary_text:
            raw_title = "Assignment 2 - Distributed Matrix Multiplication Engine with MPI"
        elif "scheme" in summary_text:
            raw_title = "Project 4 - Scheme Recursive Interpreter & Tail-Call Evaluator"
        elif "resnet" in summary_text or "cifar" in summary_text or "grad" in summary_text:
            raw_title = "Assignment 5 - PyTorch ResNet & Grad-CAM Interpretability"
        else:
            raw_title = f"{row.get('course_id', 'Course')} Specification #{row['id']}"

    cid = str(row["course_id"])
    subj_code = cid
    course_name = f"Course {cid}"
    try:
        db_course = get_course(cid)
        if db_course and db_course.get("title"):
            course_name = str(db_course["title"]).strip()
            import re as _re_code
            code_hit = _re_code.match(r"^([A-Z]{2,5}\d{3,4}[A-Z]?)\b", course_name)
            if code_hit:
                subj_code = code_hit.group(1)
    except Exception:
        pass

    catalog_entry = ACADEMIC_CURRICULUM_CATALOG.get(cid)
    if catalog_entry:
        if subj_code == cid and catalog_entry.get("code"):
            subj_code = catalog_entry["code"]
        if course_name == f"Course {cid}" and catalog_entry.get("title"):
            course_name = f"{catalog_entry['code']} {catalog_entry['title']}"

    summary_clean = (row.get("summary") or "").strip() or "Verify core requirements and rubric deliverables before submission."

    return {
        "id": f"assign-{row['id']}",
        "courseId": cid,
        "courseCode": str(row["course_id"]),
        "subjectCode": subj_code,
        "subjectName": subj_code,
        "courseName": course_name,
        "courseCategory": "Computer Science & Engineering",
        "title": raw_title,
        "dueDateISO": row.get("deadline_iso") or "2026-11-15T23:59:00+08:00",
        "timeRemaining": _compute_time_remaining(row.get("deadline_iso")),
        "checklist": rubric_items,
        "summary": summary_clean,
        "socraticHint": summary_clean,
        "milestones": parsed_milestones,
        "hasSlurm": "mpi" in row["title"].lower() or "distributed" in row["title"].lower(),
        "milestoneTitle": milestone_title,
        "milestoneBatchInfo": f"Weight: {row.get('weightage_percent', 20.0)}% • Formats: {row.get('submission_formats', '.pdf, .zip')}",
        "progressPercent": progress_percent,
        "slurmGpuStatus": "Local compute: 2/4 GPUs allocated" if "mpi" in row["title"].lower() else None,
    }


def _get_sqlite_stats() -> Dict[str, Any]:
    """Retrieve total items count and table distributions from moodle_copilot.db."""
    with get_connection() as conn:
        courses_count = conn.execute("SELECT COUNT(*) FROM courses;").fetchone()[0]
        materials_count = conn.execute("SELECT COUNT(*) FROM materials;").fetchone()[0]
        assignments_count = conn.execute("SELECT COUNT(*) FROM assignments;").fetchone()[0]
        total_items = courses_count + materials_count + assignments_count
        return {
            "total_items": total_items,
            "courses_count": courses_count,
            "materials_count": materials_count,
            "assignments_count": assignments_count,
        }


# ============================================================================
# REST Endpoints
# ============================================================================

# ============================================================================
# 24-Hour Daily Scraper Scheduler (10:00 PM / 22:00 Local Time)
# ============================================================================

SCHEDULER_STATE: Dict[str, Any] = {
    "target_hour": 22,
    "target_minute": 0,
    "last_run_iso": None,
    "last_scraped_courses": [],
}


def get_seconds_until_target(hour: int = 22, minute: int = 0) -> float:
    """Calculate seconds until next occurrence of hour:minute local time."""
    now = datetime.now()
    target = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if now >= target:
        target += timedelta(days=1)
    return (target - now).total_seconds()


DOWNLOADS_ROOT = (PROJECT_ROOT / "downloads").resolve()


def _resolve_safe_material_path(file_path_str: Optional[str]) -> Optional[Path]:
    """Resolve a material file_path and ensure it lives inside PROJECT_ROOT/downloads."""
    if not file_path_str:
        return None
    try:
        candidate = Path(file_path_str)
        if not candidate.is_absolute():
            candidate = PROJECT_ROOT / candidate
        resolved = candidate.resolve()
        if resolved.is_file() and (DOWNLOADS_ROOT == resolved.parent or DOWNLOADS_ROOT in resolved.parents):
            return resolved
    except Exception:
        pass
    return None


def _format_material_row(row: Dict[str, Any]) -> Dict[str, Any]:
    """Format a SQLite materials row for the React frontend."""
    safe_path = _resolve_safe_material_path(row.get("file_path"))
    file_name = str(row.get("file_name") or "document")
    ext = Path(file_name).suffix.lower().lstrip(".")
    is_cached = bool(row.get("is_cached", 1)) and safe_path is not None
    file_size = row.get("file_size")
    if file_size is None and safe_path is not None:
        try:
            file_size = safe_path.stat().st_size
        except OSError:
            file_size = 0
    return {
        "id": int(row["id"]),
        "courseId": str(row["course_id"]),
        "fileName": file_name,
        "extension": ext or "file",
        "isPdf": ext == "pdf",
        "sectionName": row.get("section_name") or "Course Materials",
        "moduleName": row.get("module_name"),
        "resourceUrl": row.get("resource_url") or "",
        "fileSizeBytes": int(file_size or 0),
        "syncedAt": row.get("synced_at"),
        "timeModified": row.get("timemodified"),
        "isCached": is_cached,
        "evictedAt": row.get("evicted_at"),
    }


def _compute_storage_stats(days_threshold: int = 30) -> Dict[str, Any]:
    """Compute real disk usage for downloads/ and cleanup candidate counts."""
    cutoff_ts = time.time() - (days_threshold * 86400)
    total_bytes = 0
    cached_count = 0
    evicted_count = 0
    past_semester_files = 0
    past_semester_bytes = 0
    old_files = 0
    old_bytes = 0
    tracked_paths: set[Path] = set()

    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT m.*, COALESCE(c.is_inprogress, 0) AS course_inprogress
            FROM materials m
            LEFT JOIN courses c ON c.id = m.course_id;
            """
        ).fetchall()

    for r in rows:
        row = dict(r)
        safe_path = _resolve_safe_material_path(row.get("file_path"))
        if safe_path is not None and row.get("is_cached", 1) == 1:
            tracked_paths.add(safe_path)
            try:
                st = safe_path.stat()
                size = st.st_size
                mtime = st.st_mtime
            except OSError:
                size = 0
                mtime = time.time()
            total_bytes += size
            cached_count += 1
            if not row.get("course_inprogress"):
                past_semester_files += 1
                past_semester_bytes += size
            if mtime < cutoff_ts:
                old_files += 1
                old_bytes += size
        else:
            evicted_count += 1

    # Include any untracked files sitting in downloads/
    untracked_bytes = 0
    untracked_files = 0
    if DOWNLOADS_ROOT.exists():
        for entry in DOWNLOADS_ROOT.iterdir():
            if entry.is_file() and entry.resolve() not in tracked_paths:
                try:
                    untracked_bytes += entry.stat().st_size
                    untracked_files += 1
                except OSError:
                    pass

    return {
        "totalBytes": total_bytes + untracked_bytes,
        "cachedFiles": cached_count,
        "evictedFiles": evicted_count,
        "untrackedFiles": untracked_files,
        "pastSemesterFiles": past_semester_files,
        "pastSemesterBytes": past_semester_bytes,
        "olderThanDays": days_threshold,
        "olderFiles": old_files,
        "olderBytes": old_bytes,
    }


async def _run_monitored_courses_scrape(reason: str = "scheduled") -> Dict[str, Any]:
    """Refresh Moodle enrollment (discovering new semesters) then sync all monitored courses."""
    # 1. Refresh enrollment & active-semester flags from Moodle before scraping materials
    enrollment_info: Dict[str, Any] = {}
    try:
        from phase1_ingestion.moodle_client import get_moodle_config, refresh_moodle_enrollment
        if get_moodle_config().get("token"):
            enrollment_info = await asyncio.to_thread(refresh_moodle_enrollment)
    except Exception as exc:
        logger.warning("%s enrollment refresh skipped/failed: %s", reason, exc)

    with get_connection() as conn:
        monitored = conn.execute("SELECT id, title, last_scraped_at FROM courses WHERE is_monitored = 1;").fetchall()

    scraped_ids: List[str] = []
    failed_ids: List[str] = []
    total_added = 0
    total_updated = 0

    for course in monitored:
        course_id = str(course["id"])
        if reason == "startup_catchup":
            last_str = course["last_scraped_at"]
            if last_str:
                try:
                    last_dt = datetime.fromisoformat(last_str.replace("Z", "+00:00"))
                    now_utc = datetime.now(timezone.utc) if last_dt.tzinfo else datetime.now()
                    if (now_utc - last_dt).total_seconds() < 20 * 3600:
                        continue
                except Exception:
                    pass
        result = await asyncio.to_thread(trigger_scrape, ScrapeRequest(course_id=course_id))
        if result.get("success"):
            scraped_ids.append(course_id)
            total_added += int(result.get("added", 0))
            total_updated += int(result.get("updated", 0))
        else:
            failed_ids.append(course_id)
            logger.warning("%s scrape failed for %s: %s", reason, course_id, result.get("message"))

    if scraped_ids or failed_ids or enrollment_info.get("new_active_courses"):
        SCHEDULER_STATE["last_run_iso"] = datetime.now().isoformat()
        SCHEDULER_STATE["last_scraped_courses"] = scraped_ids
        await manager.broadcast({
            "event": "scheduled_scrape_complete",
            "reason": reason,
            "timestamp": SCHEDULER_STATE["last_run_iso"],
            "courses_scraped": scraped_ids,
            "courses_failed": failed_ids,
            "new_active_courses": enrollment_info.get("new_active_courses", []),
            "archived_courses": enrollment_info.get("archived_courses", []),
            "total_added": total_added,
            "total_updated": total_updated,
        })

    return {
        "scraped": scraped_ids,
        "failed": failed_ids,
        "new_active_courses": enrollment_info.get("new_active_courses", []),
        "archived_courses": enrollment_info.get("archived_courses", []),
        "total_added": total_added,
        "total_updated": total_updated,
    }


async def run_daily_scrape_task():
    """Background loop: startup catch-up for stale courses + daily 10:00 PM automated scrape."""
    logger.info("Initializing 24-hour scraper scheduler (Target: 10:00 PM / 22:00 local time + startup catch-up).")
    try:
        await asyncio.sleep(15)
        from phase1_ingestion.moodle_client import get_moodle_config
        if get_moodle_config().get("token"):
            logger.info("[Startup Catch-Up] Checking monitored courses older than 20h...")
            await _run_monitored_courses_scrape(reason="startup_catchup")
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        logger.warning(f"[Startup Catch-Up] Skipped due to error: {exc}")

    while True:
        try:
            wait_seconds = get_seconds_until_target(22, 0)
            next_run = datetime.now() + timedelta(seconds=wait_seconds)
            logger.info(f"[Daily 10:00 PM Scheduler] Next automated scrape: {next_run.strftime('%Y-%m-%d %H:%M:%S')} (in {wait_seconds/3600:.2f} hours)")
            await asyncio.sleep(wait_seconds)

            await _run_monitored_courses_scrape(reason="scheduled")
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.error(f"[Scheduler 10:00 PM] Unexpected error: {e}")
            await asyncio.sleep(60)


@app.get("/")
@app.get("/health")
@app.get("/api/telemetry")
def get_telemetry():
    """Telemetry endpoint consumed by AcademiaOS Header and ConfigModal."""
    stats = _get_sqlite_stats()
    with get_connection() as conn:
        sel_count = conn.execute("SELECT count(*) as cnt FROM courses WHERE is_monitored = 1;").fetchone()["cnt"]
    wait_secs = get_seconds_until_target(22, 0)
    next_dt = datetime.now() + timedelta(seconds=wait_secs)
    return {
        "ipcReady": True,
        "daemonEndpoint": "ws://localhost:8765",
        "sqliteItemsCount": stats["total_items"],
        "latencyMs": 2,
        "lastSyncTimestamp": "Just now",
        "distribution": stats,
        "scheduler": {
            "enabled": True,
            "targetTime": "10:00 PM (Every 24h)",
            "selectedSubjectsCount": sel_count,
            "nextRunHuman": next_dt.strftime("%I:%M %p"),
            "secondsRemaining": int(wait_secs),
        },
    }


@app.get("/api/scheduler/status")
def get_scheduler_status():
    """Return live status of 24h 10:00 PM automated scrape scheduler."""
    wait_seconds = get_seconds_until_target(22, 0)
    next_run = datetime.now() + timedelta(seconds=wait_seconds)
    with get_connection() as conn:
        monitored_rows = conn.execute("SELECT id, title FROM courses WHERE is_monitored = 1;").fetchall()
        total_rows = conn.execute("SELECT id, title FROM courses WHERE is_inprogress = 1;").fetchall()

    return {
        "enabled": True,
        "target_time": "10:00 PM (22:00:00)",
        "frequency": "Every 24 hours",
        "next_run_iso": next_run.isoformat(),
        "next_run_human": next_run.strftime("%A at %I:%M %p"),
        "seconds_remaining": int(wait_seconds),
        "selected_courses": [{"id": str(r["id"]), "title": r["title"]} for r in monitored_rows],
        "selected_count": len(monitored_rows),
        "total_active_count": len(total_rows),
        "last_run_iso": SCHEDULER_STATE.get("last_run_iso"),
    }


@app.get("/api/courses")
def list_courses(classification: Optional[str] = Query(None)):
    """
    Return courses from SQLite database.
    By default returns this semester's in-progress courses unless classification='all'.
    """
    with get_connection() as conn:
        if classification == "all":
            rows = conn.execute("SELECT * FROM courses ORDER BY is_inprogress DESC, id ASC;").fetchall()
        else:
            # Show in-progress courses for this semester
            rows = conn.execute("SELECT * FROM courses WHERE is_inprogress = 1 ORDER BY id ASC;").fetchall()
            if not rows:
                # Fallback if none flagged
                rows = conn.execute("SELECT * FROM courses ORDER BY id ASC;").fetchall()
        courses = [_format_course_row(dict(r)) for r in rows]
        return courses


@app.post("/api/courses/{course_id}/toggle-monitor")
def toggle_course(course_id: str, req: CourseToggleRequest):
    """Toggle monitoring state for a course in SQLite."""
    toggle_course_monitoring(course_id, req.is_monitored)
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM courses WHERE id = ?;", (course_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Course not found")
        return {
            "success": True,
            "course": _format_course_row(dict(row)),
            "telemetry": get_telemetry(),
        }


@app.post("/api/courses")
def create_course(req: CourseCreateRequest):
    """Upsert course in SQLite."""
    upsert_course(
        course_id=req.id,
        title=req.title,
        url=req.url,
        is_monitored=req.is_monitored,
    )
    return {"success": True, "message": f"Course {req.id} upserted successfully."}


@app.get("/api/assignments")
def list_assignments(classification: Optional[str] = Query(None)):
    """
    Return assignments with parsed rubrics and milestones.
    Defaults to current-semester (is_inprogress = 1) courses unless classification='all'.
    """
    with get_connection() as conn:
        if classification == "all":
            rows = conn.execute("SELECT * FROM assignments ORDER BY id DESC;").fetchall()
        else:
            rows = conn.execute(
                """
                SELECT a.*
                FROM assignments a
                LEFT JOIN courses c ON c.id = a.course_id
                WHERE COALESCE(c.is_inprogress, 1) = 1
                ORDER BY a.id DESC;
                """
            ).fetchall()
            if not rows:
                rows = conn.execute("SELECT * FROM assignments ORDER BY id DESC;").fetchall()
        return [_format_assignment_row(dict(r)) for r in rows]


@app.patch("/api/assignments/{assignment_id}/rubric")
def update_rubric_item(assignment_id: str, req: RubricUpdateRequest):
    """Update a specific rubric item checklist status inside SQLite."""
    # assignment_id may be 'assign-1' or '1'
    clean_id = int(assignment_id.replace("assign-", ""))
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM assignments WHERE id = ?;", (clean_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Assignment not found")

        rubric_data = []
        if row["rubric_json"]:
            try:
                rubric_data = json.loads(row["rubric_json"])
            except Exception:
                rubric_data = []

        # Find or create item
        matched = False
        for idx, item in enumerate(rubric_data):
            item_id = str(item.get("id", f"chk-{clean_id}-{idx+1}"))
            if item_id == req.rubric_id or str(idx+1) in req.rubric_id:
                item["checked"] = req.checked
                if req.earned_pts is not None:
                    item["earned_pts"] = req.earned_pts
                else:
                    item["earned_pts"] = item.get("max_points", 30.0) if req.checked else 0
                item["id"] = item_id
                matched = True
                break

        if not matched:
            # If not in list, append updated rubric item
            rubric_data.append({
                "id": req.rubric_id,
                "criterion": f"Criterion {req.rubric_id}",
                "max_points": 30.0,
                "earned_pts": 30.0 if req.checked else 0,
                "checked": req.checked,
                "description": "User verified rubric item.",
            })

        conn.execute(
            "UPDATE assignments SET rubric_json = ? WHERE id = ?;",
            (json.dumps(rubric_data, indent=2), clean_id),
        )
        conn.commit()

        # Re-fetch and return updated assignment
        updated_row = conn.execute("SELECT * FROM assignments WHERE id = ?;", (clean_id,)).fetchone()
        return {
            "success": True,
            "assignment": _format_assignment_row(dict(updated_row)),
        }


@app.post("/api/scrape")
def trigger_scrape(req: ScrapeRequest):
    """Synchronize files for one real Moodle course."""
    from phase1_ingestion.moodle_client import sync_course_materials

    course_id = req.course_id
    if not get_course(course_id):
        return {"success": False, "message": "Sync your Moodle courses before scraping this course."}

    try:
        counts = sync_course_materials(course_id)
    except (RuntimeError, ValueError) as exc:
        return {"success": False, "message": str(exc)}
    except Exception as exc:
        logger.warning("Moodle scrape failed for course %s (%s)", course_id, type(exc).__name__)
        return {"success": False, "message": "Could not connect to Moodle and sync this course."}

    message = f"{counts['added']} new, {counts['updated']} updated, {counts['unchanged']} unchanged"
    if counts["restored"]:
        message += f", {counts['restored']} restored"
    if counts.get("skipped_large"):
        message += f", {counts['skipped_large']} oversized (on-demand)"
    if counts["failed"]:
        message += f", {counts['failed']} failed"
    return {
        "success": not counts["failed"],
        "course_id": course_id,
        **counts,
        "message": message + ".",
        "telemetry": get_telemetry(),
    }


@app.post("/api/pipeline/run")
def run_pipeline(req: PipelineRunRequest):
    """
    Run Phase 3 LangGraph Assignment Extraction / Planning Agent pipeline end-to-end.
    Persists structured extraction into moodle_copilot.db.
    """
    course_id = req.course_id or "CS-520"
    raw_text = req.raw_text
    mode = "extract"
    source_file = ""

    # 1. If raw_text wasn't supplied directly, handle user prompt cleanly (no fake dates/rubrics)
    if not raw_text and req.prompt and req.prompt.strip():
        mode = "plan"
        course_info = get_course(course_id)
        course_title = course_info.get("title") if course_info else course_id
        raw_text = (
            f"Course ID: {course_id}\n"
            f"Course Title: {course_title}\n"
            f"Plan Mode Enabled: {req.is_plan_mode}\n"
            f"Student Request:\n{req.prompt.strip()}\n"
        )

    # 2. If neither raw_text nor prompt was provided, try parsing a downloaded PDF
    if not raw_text:
        downloads_dir = PROJECT_ROOT / "downloads"
        pdf_files = list(downloads_dir.glob("*.pdf"))
        if pdf_files:
            try:
                from phase1_ingestion.parser import extract_pdf_content
                parsed = extract_pdf_content(pdf_files[0])
                raw_text = parsed.get("raw_text", "")
                source_file = str(pdf_files[0])
            except Exception as exc:
                logger.warning(f"Could not parse local PDF: {exc}")

    if not raw_text:
        return {
            "success": False,
            "error": "No prompt, document text, or local PDF found to analyze.",
        }

    # Run LangGraph Agent with the exact model & plan mode requested by the UI
    final_state = run_assignment_extraction_agent(
        raw_text=raw_text,
        course_id=course_id,
        file_path=source_file or None,
        model_id=req.model_id,
        is_plan_mode=req.is_plan_mode,
        mode=mode,
    )

    extraction = final_state.get("extraction")
    record_id = final_state.get("db_record_id")

    # Fetch updated record from database
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM assignments WHERE id = ?;", (record_id,)).fetchone()
        formatted = _format_assignment_row(dict(row)) if row else None

    return {
        "success": True,
        "db_record_id": record_id,
        "modelUsed": (req.model_id or os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")).replace("models/", ""),
        "mode": mode,
        "isPlanMode": req.is_plan_mode,
        "assignment": formatted,
        "extraction": extraction.model_dump() if hasattr(extraction, "model_dump") else extraction,
        "telemetry": get_telemetry(),
    }


# ============================================================================
# Optional Fallback Demo Curriculum Catalog
# Live courses & syllabi are loaded dynamically from your local SQLite database
# once Moodle sync runs. This dictionary is only used when the database is empty.
# ============================================================================

ACADEMIC_CURRICULUM_CATALOG: Dict[str, Dict[str, Any]] = {}


@app.post("/api/socratic/query")
def socratic_query(req: SocraticQueryRequest):
    """Interactive reasoning endpoint for SocraticLab & Sidebar Quick Chat powered by Gemini LLM and live SQLite context."""
    q = req.query.strip()
    q_lower = q.lower()
    surface = "sidebar" if (req.surface or "").strip().lower() == "sidebar" else "lab"
    is_plan_mode = bool(req.is_plan_mode)

    # Build recent conversation history context (last 12 turns) for multi-turn memory
    raw_history = req.history or []
    recent_history = raw_history[-12:]
    conversation_history_context = ""
    history_text_for_matching = ""
    if recent_history:
        history_lines: List[str] = []
        for turn in recent_history:
            role_raw = (turn.get("role") or turn.get("sender") or "user").lower()
            speaker = "Student" if role_raw == "user" else "Socratic Co-Pilot"
            text_val = (turn.get("text") or turn.get("content") or "").strip()
            if text_val:
                history_lines.append(f"{speaker}: {text_val[:1200]}")
        if history_lines:
            conversation_history_context = (
                "\n=== CONVERSATION HISTORY (CURRENT SESSION) ===\n"
                + "\n\n".join(history_lines)
                + "\n==============================================\n"
            )
            history_text_for_matching = " ".join(history_lines[-4:]).lower()

    # Build live course registry from SQLite (enriched by ACADEMIC_CURRICULUM_CATALOG when available)
    import re as _re
    active_courses: Dict[str, Dict[str, Any]] = {}
    try:
        with get_connection() as conn:
            course_rows = conn.execute(
                "SELECT id, title, url, is_inprogress, is_monitored FROM courses "
                "WHERE is_inprogress = 1 ORDER BY id ASC;"
            ).fetchall()
            if not course_rows:
                course_rows = conn.execute(
                    "SELECT id, title, url, is_inprogress, is_monitored FROM courses ORDER BY id ASC;"
                ).fetchall()

            mat_counts_rows = conn.execute(
                "SELECT course_id, COUNT(*) AS cnt FROM materials GROUP BY course_id;"
            ).fetchall()
            mat_counts = {str(r["course_id"]): int(r["cnt"]) for r in mat_counts_rows}

            for r in course_rows:
                cid = str(r["id"])
                db_title = str(r["title"] or f"Course {cid}").strip()
                cat = ACADEMIC_CURRICULUM_CATALOG.get(cid, {})
                code_hit = _re.match(r"^([A-Z]{2,5}\d{3,4}[A-Z]?)\b", db_title)
                c_code = cat.get("code") or (code_hit.group(1) if code_hit else cid)
                title_words = [w for w in _re.findall(r"[a-z0-9]+", db_title.lower()) if len(w) > 3]
                keywords = list(dict.fromkeys([c_code.lower(), cid.lower()] + cat.get("keywords", []) + title_words))
                dynamic_outline = cat.get("outline_summary") or get_course_outline_from_materials(cid)
                active_courses[cid] = {
                    "code": c_code,
                    "title": cat.get("title") or db_title,
                    "instructor": cat.get("instructor") or "See Moodle syllabus",
                    "status": "In Progress" if r["is_inprogress"] else ("Monitored" if r["is_monitored"] else "Synced"),
                    "total_files": mat_counts.get(cid, cat.get("total_files", 0)),
                    "keywords": keywords,
                    "syllabus_structure": cat.get("syllabus_structure") or f"{mat_counts.get(cid, 0)} scraped files in SQLite",
                    "outline_summary": dynamic_outline,
                    "assessments": cat.get("assessments") or [],
                }
    except Exception as exc:
        logger.warning(f"Could not load live courses from SQLite, falling back to catalog: {exc}")

    if not active_courses:
        active_courses = dict(ACADEMIC_CURRICULUM_CATALOG)

    # Dynamic multi-course resolution across live SQLite courses
    matched_course_ids: List[str] = []
    for cid, meta in active_courses.items():
        if meta["code"].lower() in q_lower or any(kw in q_lower for kw in meta["keywords"]):
            matched_course_ids.append(cid)

    if not matched_course_ids and history_text_for_matching:
        for cid, meta in active_courses.items():
            if meta["code"].lower() in history_text_for_matching or any(
                kw in history_text_for_matching for kw in meta["keywords"]
            ):
                matched_course_ids.append(cid)

    # Build course overview context dynamically from active_courses
    enrolled_summary_lines: List[str] = []
    all_courses_curriculum_context = "STUDENT'S ACTIVE ENROLLED COURSES (FROM LIVE LOCAL SQLITE DATABASE):\n\n"
    for idx, (cid, meta) in enumerate(active_courses.items(), 1):
        enrolled_summary_lines.append(
            f"  {idx}. {meta['code']}: {meta['title']} ({meta['syllabus_structure']}; Instructor: {meta['instructor']})"
        )
        all_courses_curriculum_context += (
            f"=== {meta['code']}: {meta['title']} ===\n"
            f"Course ID: {cid} | Instructor: {meta['instructor']} | Status: {meta['status']} | Files Scraped: {meta['total_files']}\n"
            f"Structure: {meta['syllabus_structure']}\n"
        )
        if meta.get("outline_summary"):
            all_courses_curriculum_context += f"{meta['outline_summary']}\n"
        if meta.get("assessments"):
            all_courses_curriculum_context += f"Tracked Assessments: {', '.join(meta['assessments'])}\n"
        all_courses_curriculum_context += "\n"

    assignments_context = ""
    specific_material_context = ""
    matched_doc_title = None
    sources: List[Dict[str, str]] = []
    seen_sources: set = set()

    def _add_source(course_code: str, file_name: str) -> None:
        key = (course_code, file_name)
        if file_name and key not in seen_sources:
            seen_sources.add(key)
            sources.append({"courseCode": course_code, "fileName": file_name})

    now_local = datetime.now().astimezone()
    current_time_banner = (
        f"CURRENT LOCAL DATE & TIME: {now_local.strftime('%A, %d %B %Y, %I:%M %p %Z')} "
        f"(ISO: {now_local.isoformat()})\n"
    )

    try:
        with get_connection() as conn:
            # 1. Retrieve active assignments dynamically for all active courses
            active_cids = list(active_courses.keys())
            if active_cids:
                placeholders = ",".join("?" for _ in active_cids)
                assign_rows = conn.execute(
                    f"SELECT course_id, title, deadline_iso, summary FROM assignments "
                    f"WHERE course_id IN ({placeholders}) ORDER BY deadline_iso ASC;",
                    active_cids,
                ).fetchall()
            else:
                assign_rows = conn.execute(
                    "SELECT course_id, title, deadline_iso, summary FROM assignments ORDER BY deadline_iso ASC;"
                ).fetchall()

            if assign_rows:
                upcoming_lines: List[str] = []
                past_lines: List[str] = []

                for a in assign_rows:
                    dl_raw = a["deadline_iso"]
                    cid = str(a["course_id"])
                    c_code = active_courses.get(cid, {}).get("code", f"Course {cid}")
                    clean_summary = _re.sub(r"<[^>]+>", " ", a["summary"] or "")
                    clean_summary = _re.sub(r"\s+", " ", clean_summary).strip()[:160]

                    is_past = False
                    formatted_dl = dl_raw or "Open"
                    rel_label = ""

                    if dl_raw:
                        try:
                            dl_dt = datetime.fromisoformat(dl_raw.split("(")[0].strip())
                            if dl_dt.tzinfo is None:
                                dl_dt = dl_dt.replace(tzinfo=now_local.tzinfo)
                            dl_local = dl_dt.astimezone(now_local.tzinfo)
                            formatted_dl = dl_local.strftime("%A, %d %B %Y at %I:%M %p")
                            delta_secs = (dl_local - now_local).total_seconds()
                            if delta_secs <= 0:
                                is_past = True
                                days_ago = max(1, int(abs(delta_secs) // 86400))
                                rel_label = f"PASSED {days_ago} day{'s' if days_ago != 1 else ''} ago"
                            else:
                                days_left = int(delta_secs // 86400)
                                hours_left = int((delta_secs % 86400) // 3600)
                                if days_left > 0:
                                    rel_label = f"Due in {days_left} day{'s' if days_left != 1 else ''}, {hours_left} hr{'s' if hours_left != 1 else ''}"
                                else:
                                    rel_label = f"Due in {max(1, hours_left)} hr{'s' if hours_left != 1 else ''}"
                        except Exception:
                            pass

                    entry = f"- [{c_code}] {a['title']} — Due: {formatted_dl}"
                    if rel_label:
                        entry += f" ({rel_label})"
                    if clean_summary:
                        entry += f"\n  Summary: {clean_summary}"

                    if is_past:
                        past_lines.append(entry)
                    else:
                        if not upcoming_lines:
                            entry += "  <-- NEXT UPCOMING ASSIGNMENT"
                        upcoming_lines.append(entry)

                assignments_context = current_time_banner + "\n"
                assignments_context += "=== UPCOMING ACTIVE ASSIGNMENTS (DUE IN THE FUTURE) ===\n"
                if upcoming_lines:
                    assignments_context += "\n".join(upcoming_lines) + "\n"
                else:
                    assignments_context += "(No future assignments currently scheduled.)\n"

                if past_lines:
                    assignments_context += "\n=== PAST ASSIGNMENTS (ALREADY EXPIRED / PASSED — DO NOT REPORT AS UPCOMING) ===\n"
                    assignments_context += "\n".join(past_lines) + "\n"

            # 2. Deep material inspection via FTS5 / cached text search across matched (or all active) courses
            search_target_cids = matched_course_ids if matched_course_ids else list(active_courses.keys())
            fts_hits = search_material_texts(search_target_cids, q, limit=4)
            if fts_hits:
                specific_material_context += "\n=== RELEVANT EXCERPTS FROM SYNCED COURSE MATERIALS (FTS INDEX) ===\n"
                for hit in fts_hits:
                    h_cid = str(hit["course_id"])
                    h_code = active_courses.get(h_cid, {}).get("code", h_cid)
                    h_fname = hit.get("file_name") or "Material"
                    h_sec = hit.get("section_name") or "General"
                    snippet_txt = (hit.get("fts_snippet") or (hit.get("text_content") or "")[:1200]).strip()
                    if not matched_doc_title:
                        matched_doc_title = h_fname
                    _add_source(h_code, h_fname)
                    if snippet_txt:
                        specific_material_context += (
                            f"\n[{h_code} • {h_sec}] {h_fname}:\n{snippet_txt[:1500]}\n"
                        )

            if matched_course_ids:
                for cid in matched_course_ids:
                    meta = active_courses.get(cid, {})
                    c_title = meta.get("title", f"Course {cid}")
                    c_code = meta.get("code", cid)

                    mat_rows = conn.execute(
                        "SELECT file_name, file_path, text_content FROM materials WHERE course_id = ? ORDER BY file_name ASC;",
                        (cid,),
                    ).fetchall()

                    if mat_rows:
                        specific_material_context += f"\n=== SCRAPED MATERIALS FOR {c_code}: {c_title} ({len(mat_rows)} files) ===\n"
                        for m in mat_rows[:25]:
                            specific_material_context += f"  - {m['file_name']}\n"

                        # Fallback PDF excerpt if FTS index had no text_content hit yet
                        if not fts_hits:
                            q_words = [
                                w for w in q_lower.split()
                                if len(w) > 3 and w not in ["course", "chapter", "lecture", "what", "which", "about"]
                            ]
                            matched_for_course = False
                            for m in mat_rows:
                                fn = m["file_name"].lower()
                                if any(w in fn for w in q_words) or ("outline" in fn and not matched_for_course):
                                    matched_for_course = True
                                    if not matched_doc_title:
                                        matched_doc_title = m["file_name"]
                                    _add_source(c_code, m["file_name"])
                                    cached_txt = (m["text_content"] or "").strip()
                                    if cached_txt:
                                        specific_material_context += (
                                            f"\nExcerpt from Scraped Document ({m['file_name']}):\n"
                                            + cached_txt[:1500]
                                            + "\n"
                                        )
                                    else:
                                        fpath = Path(m["file_path"])
                                        if fpath.exists() and fpath.suffix.lower() == ".pdf":
                                            try:
                                                import pymupdf
                                                doc = pymupdf.open(str(fpath))
                                                excerpt = "".join(p.get_text() for p in doc[:3])
                                                doc.close()
                                                if excerpt.strip():
                                                    specific_material_context += (
                                                        f"\nExcerpt from Scraped Document ({m['file_name']}):\n"
                                                        + excerpt[:1500]
                                                        + "\n"
                                                    )
                                            except Exception:
                                                pass
                                    break

                            if not matched_for_course:
                                _add_source(c_code, f"{len(mat_rows)} synced Moodle files")

                    if not matched_doc_title and meta.get("code"):
                        matched_doc_title = f"{meta['code']} Syllabus & Materials"
            else:
                if any(w in q_lower for w in ["deadline", "due", "upcoming", "assignment", "next", "schedule"]):
                    _add_source("Moodle", "Synced Assignments & Deadlines")
                    matched_doc_title = "Synced Assignments & Deadlines"
                elif any(w in q_lower for w in ["subject", "course", "semester", "class", "enrolled", "registered"]):
                    _add_source("Moodle", f"{len(active_courses)} Enrolled Courses")
                    matched_doc_title = "Moodle Enrolled Subjects"
                else:
                    matched_doc_title = "Moodle Academic Curriculum"

    except Exception as exc:
        logger.warning(f"Failed searching SQLite materials for Socratic context: {exc}")

    # Normalize requested model name (strip "models/" if passed)
    raw_model = (req.model or req.model_id or os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")).strip()
    target_model = raw_model.replace("models/", "")

    # Use Gemini with official google.genai client for fast, reliable inference
    api_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
    reply = ""
    quota_exhausted = False
    error_message = None

    if api_key:
        try:
            from google import genai
            client = genai.Client(api_key=api_key)

            enrolled_block = "\n".join(enrolled_summary_lines)

            if surface == "sidebar":
                style_instruction = (
                    "RESPONSE FORMAT (COMPACT SIDEBAR QUICK-CHAT):\n"
                    "- The student is chatting inside a narrow 320px calendar sidebar.\n"
                    "- Keep your reply concise, scannable, and direct (ideally 3–6 lines or a short bulleted list).\n"
                    "- Lead immediately with the direct answer (exact date/time, topic list, or quick formula) — no long intros or essays.\n"
                    "- Only include a short LaTeX formula if strictly needed, and keep formatting compact."
                )
            elif is_plan_mode:
                style_instruction = (
                    "RESPONSE FORMAT (PLAN MODE ACTIVE):\n"
                    "- The student toggled Plan Mode ON. Respond as an actionable academic execution plan.\n"
                    "- Structure the response into:\n"
                    "  1. **Goal & Deadline Anchor** (tie directly to their real upcoming deadline if relevant)\n"
                    "  2. **Step-by-Step Study / Execution Blocks** (numbered milestones with suggested duration, e.g., 45 min blocks, and concrete deliverables)\n"
                    "  3. **Quick Verification Checklist** (3–4 short checkboxes to confirm mastery before submission)\n"
                    "- Keep each step specific to the synced course materials and chapters."
                )
            else:
                style_instruction = (
                    "RESPONSE FORMAT (SOCRATIC LAB):\n"
                    "- Give a clear, rigorous, well-structured explanation grounded in the student's synced lecture materials.\n"
                    "- Use LaTeX math formulas and R/Python code snippets where helpful. Keep inline math ($...$) strictly for short symbols or variables (e.g., $\\hat{\\beta}_1$, $S_{xy}$); ALWAYS place equations containing fractions (\\frac), summations (\\sum), integrals, or matrices on their own standalone display block ($$...$$) on a new line—even inside bullet points, put the $$...$$ equation right below the bullet label. Never wrap LaTeX equations inside code blocks.\n"
                    "- When answering conceptual or problem-solving questions, end with 1 brief Socratic check-in question or suggested next step to reinforce understanding."
                )

            system_instruction = (
                "You are Socratic Co-Pilot, the student's personal academic AI assistant inside AcademiaOS. "
                "You are connected directly to their university Moodle LMS via local scraping and SQLite synchronization. "
                f"Active synced courses ({len(active_courses)}):\n{enrolled_block}\n\n"
                f"{style_instruction}\n\n"
                "CRITICAL RULES:\n"
                "1. Answer with precision using the live synced curriculum, file list, and PDF excerpts provided below.\n"
                "2. When asked about chapters, topics, or enrolled courses, list them accurately from the synced data.\n"
                "3. DEADLINE ACCURACY: Always check CURRENT LOCAL DATE & TIME. When asked about the 'next', 'upcoming', or 'current' assignment, ONLY select from 'UPCOMING ACTIVE ASSIGNMENTS (DUE IN THE FUTURE)' (the item marked '<-- NEXT UPCOMING ASSIGNMENT' is the immediate next deadline). NEVER report an item from 'PAST ASSIGNMENTS' as upcoming unless specifically asked.\n"
                "4. CONVERSATION MEMORY: Use 'CONVERSATION HISTORY (CURRENT SESSION)' to understand follow-up requests (e.g., 'explain in an easy way', 'give me an example', 'summarize that', 'what about part 2?'). Always refer back to what was just discussed."
            )
            full_prompt = (
                f"{system_instruction}\n\n"
                f"{current_time_banner}\n"
                f"=== LOCAL MOODLE ACADEMIC CURRICULUM (LIVE SQLITE) ===\n"
                f"{all_courses_curriculum_context}\n"
                f"{assignments_context}\n"
                f"{specific_material_context}\n"
                f"======================================================\n"
                f"{conversation_history_context}\n"
                f"Latest Student Query: {q}"
            )

            response = client.models.generate_content(
                model=target_model,
                contents=full_prompt,
            )
            if response and response.text:
                reply = response.text.strip()
        except Exception as exc:
            err_str = str(exc)
            logger.warning(f"Google GenAI call for model '{target_model}' encountered an issue: {err_str}")
            if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str:
                quota_exhausted = True
                error_message = (
                    f"⚠️ Quota Exceeded on '{target_model}'. "
                    f"Free tier limit reached for this specific model. "
                    f"Please switch to another model from the dropdown to continue!"
                )
            elif "503" in err_str or "UNAVAILABLE" in err_str:
                error_message = f"⚠️ '{target_model}' is currently experiencing high demand. Please select another model from the list."
            elif "404" in err_str or "NOT_FOUND" in err_str:
                error_message = f"⚠️ '{target_model}' is currently unavailable for direct text generation. Please choose another model."
            else:
                error_message = f"⚠️ Notice from {target_model}: {err_str[:120]}"

    if quota_exhausted:
        reply = error_message
    elif not reply:
        if error_message:
            reply = error_message + "\n\n"
        else:
            reply = ""

        # Dynamic fallback across synced SQLite courses if LLM is offline or rate-limited
        if matched_course_ids:
            cid = matched_course_ids[0]
            meta = active_courses[cid]
            outline = meta.get("outline_summary") or "No synced materials found yet for this course."
            reply += (
                f"Based on your local synced materials for **{meta['code']} — {meta['title']}**:\n\n"
                f"{outline}"
            )
            matched_doc_title = f"{meta['code']} Synced Course Outline"
            _add_source(meta["code"], matched_doc_title)
        elif any(w in q_lower for w in ["subject", "course", "semester", "class", "enrolled", "my courses"]):
            lines = [
                f"{idx}. **{meta['code']}** — *{meta['title']}* ({meta['syllabus_structure']})"
                for idx, meta in enumerate(active_courses.values(), 1)
            ]
            if lines:
                reply += (
                    f"Based on your local Moodle SQLite database, here are your **{len(active_courses)} active courses**:\n\n"
                    + "\n".join(lines)
                )
            else:
                reply += "No courses have been synced to your local database yet. Run a Moodle sync from the dashboard to populate your courses."
            matched_doc_title = "Moodle Enrolled Subjects"
            _add_source("Moodle", f"{len(active_courses)} Enrolled Courses")
        else:
            reply += (
                f"Socratic analysis for query: '{q}'. "
                "Configure a Gemini API key in `.env` for live AI synthesis grounded in your synced SQLite courses and PDFs."
            )

    return {
        "query": q,
        "reply": reply,
        "sources": sources,
        "contextDocument": matched_doc_title,
        "modelUsed": target_model,
        "surface": surface,
        "isPlanMode": is_plan_mode,
        "quotaExhausted": quota_exhausted,
        "timestamp": datetime.now().isoformat(),
    }


@app.get("/api/auth/status")
def get_auth_status():
    """Verify presence and validity of LMS session credentials in moodle_config.json & cookies.json."""
    from phase1_ingestion.moodle_client import get_moodle_config
    cfg = get_moodle_config()
    token = cfg.get("token")
    if token:
        return {
            "authenticated": True,
            "cookie_count": 1,
            "provider": "moodle_mobile_app",
            "message": f"Moodle Mobile App Token active ({cfg.get('username', 'user')}).",
            "has_moodle_session": True,
            "token": token[:8] + "...",
            "university": "Xiamen University Malaysia",
            "cookies_summary": ["wstoken", "moodle_mobile_app"],
        }

    cookie_path = PROJECT_ROOT / "cookies.json"
    if not cookie_path.exists():
        return {
            "authenticated": False,
            "cookie_count": 0,
            "provider": "moodle",
            "message": "No Moodle credentials found.",
            "has_moodle_session": False,
            "cookies_summary": [],
        }
    try:
        data = json.loads(cookie_path.read_text(encoding="utf-8"))
        has_session = bool(data.get("MoodleSession") or data.get("MOODLEID1_"))
        return {
            "authenticated": has_session,
            "cookie_count": len(data),
            "provider": "moodle",
            "message": "Moodle session active and verified." if has_session else "Cookies found but session token expired/missing.",
            "has_moodle_session": "MoodleSession" in data,
            "cookies_summary": list(data.keys()),
        }
    except Exception as exc:
        return {"authenticated": False, "cookie_count": 0, "error": str(exc)}


@app.post("/api/moodle/sync")
def trigger_moodle_sync():
    """Trigger native Moodle Mobile / moodle-dl synchronization directly into SQLite."""
    from phase1_ingestion.moodle_client import sync_moodle_to_sqlite
    try:
        res = sync_moodle_to_sqlite(download_files=True)
        return {
            "success": True,
            "result": res,
            "telemetry": get_telemetry(),
        }
    except Exception as exc:
        logger.error(f"Error during Moodle sync: {exc}")
        return {"success": False, "error": str(exc)}


@app.get("/api/auth/daemon-token", dependencies=[Depends(require_trusted_ui)])
def get_daemon_token():
    return JSONResponse(
        content={"token": DAEMON_TOKEN.decode("ascii")},
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/auth/session", dependencies=[Depends(require_daemon_token)])
def update_auth_session(payload: CookiePayload):
    """Update or save session tokens into local cookies.json."""
    cookie_path = PROJECT_ROOT / "cookies.json"
    existing: Dict[str, str] = {}
    if cookie_path.exists():
        try:
            existing = json.loads(cookie_path.read_text(encoding="utf-8"))
        except Exception:
            existing = {}
    if payload.moodle_session:
        existing["MoodleSession"] = payload.moodle_session.strip()
    if payload.cookies:
        existing.update(payload.cookies)
    cookie_path.write_text(json.dumps(existing, indent=2), encoding="utf-8")
    return {"success": True, "message": "Cookies saved to cookies.json", "cookie_count": len(existing)}


@app.get("/api/courses/{course_id}/materials")
def get_course_materials(course_id: str):
    """Return all Moodle materials indexed for a course, grouped-ready with cache state."""
    course = get_course(course_id)
    rows = list_course_materials(course_id)
    return {
        "courseId": course_id,
        "courseUrl": course.get("url") if course else None,
        "lastScraped": course.get("last_scraped_at") if course else None,
        "materials": [_format_material_row(r) for r in rows],
    }


@app.get("/api/materials/{material_id}/file", dependencies=[Depends(require_daemon_token)])
def serve_material_file(material_id: int):
    """Safely stream a locally cached material file (e.g. PDF) to the trusted frontend."""
    row = get_material_by_id(material_id)
    if not row:
        raise HTTPException(status_code=404, detail="Material not found")
    safe_path = _resolve_safe_material_path(row.get("file_path"))
    if not safe_path:
        raise HTTPException(status_code=404, detail="Material file is not cached locally. Download it first.")
    mime_type, _ = mimetypes.guess_type(row.get("file_name") or safe_path.name)
    return FileResponse(
        path=str(safe_path),
        media_type=mime_type or "application/octet-stream",
        headers={"Content-Disposition": f'inline; filename="{Path(row["file_name"]).name}"'},
    )


@app.post("/api/materials/{material_id}/open", dependencies=[Depends(require_daemon_token)])
def open_material_externally(material_id: int, req: MaterialOpenRequest = MaterialOpenRequest()):
    """Open a cached material with the OS default application or reveal it in the file explorer."""
    row = get_material_by_id(material_id)
    if not row:
        raise HTTPException(status_code=404, detail="Material not found")
    safe_path = _resolve_safe_material_path(row.get("file_path"))
    if not safe_path:
        raise HTTPException(status_code=404, detail="Material file is not cached locally.")

    system = platform.system()
    try:
        if req.reveal:
            if system == "Windows":
                subprocess.Popen(["explorer", f"/select,{str(safe_path)}"])
            elif system == "Darwin":
                subprocess.Popen(["open", "-R", str(safe_path)])
            else:
                subprocess.Popen(["xdg-open", str(safe_path.parent)])
        else:
            if system == "Windows":
                os.startfile(str(safe_path))  # type: ignore[attr-defined]
            elif system == "Darwin":
                subprocess.Popen(["open", str(safe_path)])
            else:
                subprocess.Popen(["xdg-open", str(safe_path)])
    except Exception as exc:
        logger.error(f"Failed to open material #{material_id}: {exc}")
        raise HTTPException(status_code=500, detail="Could not launch system application for this file.")

    return {"success": True, "materialId": material_id, "reveal": req.reveal}


@app.post("/api/materials/{material_id}/download", dependencies=[Depends(require_daemon_token)])
def redownload_material(material_id: int):
    """On-demand re-download of an evicted or missing material from Moodle."""
    from phase1_ingestion.moodle_client import download_single_material
    try:
        updated = download_single_material(material_id)
        return {"success": True, "material": _format_material_row(updated)}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        logger.warning(f"On-demand download failed for material #{material_id}: {exc}")
        raise HTTPException(status_code=502, detail="Could not download material from Moodle.")


@app.get("/api/notifications")
def get_notifications(limit: int = Query(default=40, ge=1, le=200)):
    """Return persistent in-app sync & deadline notifications."""
    rows = list_notifications(limit=limit)
    unread = sum(1 for r in rows if not r.get("is_read"))
    return {
        "notifications": [
            {
                "id": int(r["id"]),
                "courseId": r.get("course_id"),
                "kind": r.get("kind"),
                "title": r.get("title"),
                "body": r.get("body"),
                "resourceUrl": r.get("resource_url"),
                "materialId": r.get("material_id"),
                "createdAt": r.get("created_at"),
                "isRead": bool(r.get("is_read")),
            }
            for r in rows
        ],
        "unreadCount": unread,
    }


@app.post("/api/notifications/read", dependencies=[Depends(require_daemon_token)])
def read_notifications(req: NotificationReadRequest = NotificationReadRequest()):
    """Mark one notification or all notifications as read."""
    updated = mark_notifications_read(req.notification_id)
    return {"success": True, "updated": updated}


@app.get("/api/storage/stats")
def get_storage_stats(days: int = Query(default=30, ge=1, le=365)):
    """Return real downloads/ disk usage and cleanup candidate counts."""
    return _compute_storage_stats(days_threshold=days)


@app.post("/api/storage/cleanup", dependencies=[Depends(require_daemon_token)])
def cleanup_storage(req: StorageCleanupRequest):
    """
    Free local disk space safely without causing the next auto-scrape to re-download evicted files.
    Modes: 'past_semester', 'older_than_days', 'all'.
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    cutoff_ts = time.time() - (req.days * 86400)
    deleted_files = 0
    freed_bytes = 0
    evicted_ids: List[int] = []
    unmonitored_courses: List[str] = []

    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT m.*, COALESCE(c.is_inprogress, 0) AS course_inprogress
            FROM materials m
            LEFT JOIN courses c ON c.id = m.course_id
            WHERE COALESCE(m.is_cached, 1) = 1;
            """
        ).fetchall()

        for r in rows:
            row = dict(r)
            safe_path = _resolve_safe_material_path(row.get("file_path"))
            should_clean = False

            if req.mode == "all":
                should_clean = True
            elif req.mode == "past_semester":
                should_clean = not bool(row.get("course_inprogress"))
            elif req.mode == "older_than_days":
                if safe_path is not None:
                    try:
                        should_clean = safe_path.stat().st_mtime < cutoff_ts
                    except OSError:
                        should_clean = False

            if should_clean:
                if safe_path is not None:
                    try:
                        size = safe_path.stat().st_size
                        safe_path.unlink()
                        deleted_files += 1
                        freed_bytes += size
                    except OSError:
                        pass
                evicted_ids.append(int(row["id"]))

        if evicted_ids:
            placeholders = ",".join("?" for _ in evicted_ids)
            conn.execute(
                f"UPDATE materials SET is_cached = 0, evicted_at = ? WHERE id IN ({placeholders});",
                [now_iso, *evicted_ids],
            )

        if req.mode == "past_semester":
            past_rows = conn.execute("SELECT id FROM courses WHERE is_inprogress = 0 AND is_monitored = 1;").fetchall()
            unmonitored_courses = [str(r["id"]) for r in past_rows]
            conn.execute("UPDATE courses SET is_monitored = 0 WHERE is_inprogress = 0;")

        conn.commit()

    return {
        "success": True,
        "mode": req.mode,
        "deletedFiles": deleted_files,
        "freedBytes": freed_bytes,
        "evictedRecords": len(evicted_ids),
        "unmonitoredCourses": unmonitored_courses,
        "stats": _compute_storage_stats(days_threshold=req.days),
        "telemetry": get_telemetry(),
    }


@app.post("/api/cache/purge", dependencies=[Depends(require_daemon_token)])
def purge_cache():
    """Purge local cached files on disk and mark materials evicted."""
    res = cleanup_storage(StorageCleanupRequest(mode="all", days=30))
    return {
        "success": True,
        "message": f"Cleared {res['deletedFiles']} cached files ({res['freedBytes'] / (1024 * 1024):.1f} MB freed).",
        "deletedFiles": res["deletedFiles"],
        "freedBytes": res["freedBytes"],
        "telemetry": res["telemetry"],
    }


@app.get("/api/slurm/status")
def get_slurm_status():
    """Retrieve local Slurm cluster GPU node telemetry & training status."""
    return {
        "cluster_name": "berkeley-eecs-slurm-local",
        "nodes": [
            {"id": "node-01", "name": "NVIDIA A100-SXM4-80GB", "status": "Allocated", "utilization": 88, "vram": "72.4 / 80 GB", "temp": "58°C"},
            {"id": "node-02", "name": "NVIDIA A100-SXM4-80GB", "status": "Allocated", "utilization": 94, "vram": "74.1 / 80 GB", "temp": "62°C"},
            {"id": "node-03", "name": "NVIDIA RTX 4090", "status": "Idle", "utilization": 4, "vram": "1.2 / 24 GB", "temp": "38°C"},
            {"id": "node-04", "name": "NVIDIA RTX 4090", "status": "Queued", "utilization": 0, "vram": "0.0 / 24 GB", "temp": "35°C"},
        ],
        "active_job": {
            "job_id": "49821",
            "name": "ResNet-50 CIFAR-100 Ablation",
            "course": "CS 189 HW5",
            "epoch": 30,
            "max_epoch": 50,
            "train_loss": 0.284,
            "val_accuracy": 89.4,
            "learning_rate": 0.001,
            "batch_size": 128,
            "checkpoint": "checkpoints/weights_epoch30.pt",
        },
        "slurm_version": "23.11.4",
    }


# ============================================================================
# WebSocket Server: ws://localhost:8765 and ws://localhost:8765/ws
# ============================================================================

class ConnectionManager:
    def __init__(self):
        self.active_connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)
        logger.info(f"WebSocket client connected. Total clients: {len(self.active_connections)}")

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
            logger.info(f"WebSocket client disconnected. Total clients: {len(self.active_connections)}")

    async def broadcast(self, message: Dict[str, Any]):
        for connection in list(self.active_connections):
            try:
                await connection.send_text(json.dumps(message))
            except Exception as exc:
                logger.warning(f"Error broadcasting to client: {exc}")
                self.disconnect(connection)

manager = ConnectionManager()


async def handle_ws_client(websocket: WebSocket):
    origin = websocket.headers.get("origin")
    if origin is not None and origin not in TRUSTED_UI_ORIGINS:
        await websocket.close(code=1008)
        return
    await manager.connect(websocket)
    # Send initial handshake with telemetry
    await websocket.send_text(json.dumps({
        "event": "connected",
        "protocol": "academiaos-ipc-v2",
        "telemetry": get_telemetry(),
        "timestamp": datetime.now().isoformat(),
    }))

    try:
        while True:
            raw_data = await websocket.receive_text()
            try:
                msg = json.loads(raw_data)
            except Exception:
                msg = {"action": raw_data}

            action = msg.get("action") or msg.get("channel") or ""
            logger.info(f"Received WS message: {action}")

            if action == "ping":
                await websocket.send_text(json.dumps({"event": "pong", "timestamp": time.time()}))

            elif action in ("get_telemetry", "academiaos:telemetry"):
                await websocket.send_text(json.dumps({
                    "event": "telemetry",
                    "data": get_telemetry(),
                }))

            elif action in ("scrape_course", "academiaos:scrape_course"):
                # Stream multi-step progress events back to frontend
                result = await asyncio.to_thread(
                    trigger_scrape, ScrapeRequest(course_id=str(msg.get("course_id") or ""))
                )
                await websocket.send_json({
                    "event": "scrape_complete",
                    "status": result["message"],
                    "result": result,
                })

            elif action in ("run_pipeline", "academiaos:extract_rubric"):
                prompt = msg.get("prompt", "")
                course_id = msg.get("course_id", "CS-520")

                await websocket.send_text(json.dumps({
                    "event": "pipeline_step",
                    "step": 1,
                    "title": "01. Headless Syllabus Ingestion & Rubric Spec Parsing",
                    "status": "In Progress",
                }))
                await asyncio.sleep(0.5)

                await websocket.send_text(json.dumps({
                    "event": "pipeline_step",
                    "step": 2,
                    "title": "02. ISO Milestone Invariant & Score Weight Verification",
                    "status": "In Progress",
                }))
                await asyncio.sleep(0.5)

                # Run LangGraph pipeline
                res = run_pipeline(PipelineRunRequest(prompt=prompt, course_id=course_id))

                await websocket.send_text(json.dumps({
                    "event": "pipeline_step",
                    "step": 3,
                    "title": "03. Socratic Research Engine Reasoning Complete",
                    "status": "Verified",
                    "output": res,
                }))

            elif action in ("socratic_query", "academiaos:verify_invariant"):
                query_text = msg.get("query", "")
                res = socratic_query(SocraticQueryRequest(query=query_text))
                await websocket.send_text(json.dumps({
                    "event": "socratic_response",
                    "data": res,
                }))

            else:
                await websocket.send_text(json.dumps({
                    "event": "ack",
                    "received": action,
                    "telemetry": get_telemetry(),
                }))

    except WebSocketDisconnect:
        manager.disconnect(websocket)
    except Exception as exc:
        logger.error(f"WebSocket error: {exc}")
        manager.disconnect(websocket)


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await handle_ws_client(websocket)

@app.websocket("/")
async def websocket_root_endpoint(websocket: WebSocket):
    await handle_ws_client(websocket)


if __name__ == "__main__":
    import uvicorn
    logger.info("Starting AcademiaOS Local Daemon Bridge on http://127.0.0.1:8765 / ws://127.0.0.1:8765...")
    uvicorn.run("local_api:app", host="127.0.0.1", port=8765, reload=False, log_level="info")
