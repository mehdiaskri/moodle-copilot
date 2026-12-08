"""
Moodle Mobile Client & Ingestion Engine for AcademiaOS / MoodleCopilot.

Provides native Moodle Mobile App Token-based authentication and downloading
(as utilized by `moodle-dl`), syncing enrolled courses, syllabus PDFs,
and assignment specifications directly into the local SQLite database.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock
from typing import Any, Dict, List, Optional, Set
from urllib.parse import urljoin

import requests

from phase2_db.database import (
    compute_sha256,
    create_notification,
    get_connection,
    get_course,
    get_material_by_id,
    get_material_by_url,
    has_unread_notification,
    record_material,
    upsert_course,
)

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = PROJECT_ROOT / "moodle_config.json"
DOWNLOADS_DIR = PROJECT_ROOT / "downloads"
MATERIAL_SYNC_LOCK = Lock()

# Skip auto-downloading huge files (e.g. lecture videos / huge archives); users can still download on demand
MAX_AUTO_DOWNLOAD_BYTES = 50 * 1024 * 1024  # 50 MB
# Grace period after a course's Moodle enddate before auto-unmonitoring it (covers exam/grading weeks)
PAST_SEMESTER_GRACE_SECONDS = 21 * 86400
# Include upcoming courses starting within 14 days (covers Add/Drop week before official startdate)
FUTURE_COURSE_LOOKAHEAD_SECONDS = 14 * 86400
MAX_EXTRACTED_TEXT_CHARS = 24000
SEMESTER_TAG_RE = re.compile(r"\b(20\d{2})/?(0[1-9]|1[0-2])\b")


def record_moodle_assignment(
    course_id: str,
    title: str,
    deadline_iso: Optional[str],
    status: str = "pending",
    weight_percent: float = 20.0,
    required_formats: str = '[".pdf", ".zip"]',
    rubric_json: str = "[]",
    milestones_json: str = "[]",
    summary: str = "",
    file_path: str = "moodle_mobile_ws",
) -> int:
    """Record or update an assignment row in moodle_copilot.db."""
    with get_connection() as conn:
        cursor = conn.execute(
            "SELECT id FROM assignments WHERE course_id = ? AND title = ? LIMIT 1;",
            (course_id, title),
        )
        existing = cursor.fetchone()
        if existing:
            conn.execute(
                """
                UPDATE assignments SET
                    deadline_iso = COALESCE(?, deadline_iso),
                    status = ?,
                    weightage_percent = ?,
                    submission_formats = ?,
                    rubric_json = ?,
                    milestones_json = ?,
                    summary = ?,
                    file_path = ?
                WHERE id = ?;
                """,
                (
                    deadline_iso,
                    status,
                    weight_percent,
                    required_formats,
                    rubric_json,
                    milestones_json,
                    summary,
                    file_path,
                    existing["id"],
                ),
            )
            conn.commit()
            return existing["id"]
        else:
            cur = conn.execute(
                """
                INSERT INTO assignments (
                    course_id, title, deadline_iso, status,
                    weightage_percent, submission_formats, rubric_json,
                    milestones_json, summary, file_path
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    course_id,
                    title,
                    deadline_iso,
                    status,
                    weight_percent,
                    required_formats,
                    rubric_json,
                    milestones_json,
                    summary,
                    file_path,
                ),
            )
            conn.commit()
            return cur.lastrowid


def get_moodle_config() -> Dict[str, Any]:
    """Load cached Moodle Mobile configuration or fallback to defaults."""
    if CONFIG_PATH.exists():
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception as exc:
            logger.warning(f"Failed to read moodle_config.json: {exc}")

    try:
        from dotenv import load_dotenv

        load_dotenv()
    except ImportError:
        pass

    return {
        "moodle_url": os.getenv("MOODLE_URL", "https://l.xmu.edu.my"),
        "username": os.getenv("MOODLE_USERNAME", ""),
        "token": os.getenv("MOODLE_TOKEN", ""),
        "service": os.getenv("MOODLE_SERVICE", "moodle_mobile_app"),
    }


def save_moodle_config(config: Dict[str, Any]) -> None:
    """Save Moodle credentials and token to local configuration."""
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(config, f, indent=2)


def authenticate_moodle(
    username: str,
    password: Optional[str] = None,
    moodle_url: str = "https://l.xmu.edu.my",
    service: str = "moodle_mobile_app",
) -> Dict[str, Any]:
    """
    Authenticate against Moodle login/token.php (mobile app service)
    to obtain a valid WebService token.
    """
    token_url = urljoin(moodle_url.rstrip("/") + "/", "login/token.php")
    payload = {
        "username": username,
        "service": service,
    }
    if password:
        payload["password"] = password

    res = requests.post(token_url, data=payload, timeout=15)
    data = res.json()
    if "token" in data:
        cfg = {
            "moodle_url": moodle_url,
            "username": username,
            "token": data["token"],
            "privatetoken": data.get("privatetoken", ""),
            "service": service,
        }
        save_moodle_config(cfg)
        return {"success": True, "token": data["token"], "config": cfg}
    else:
        error_msg = data.get("error", "Failed to retrieve Moodle mobile token.")
        return {"success": False, "error": error_msg}


class MoodleClient:
    """Native Moodle Mobile WebService Client."""

    def __init__(self, moodle_url: Optional[str] = None, token: Optional[str] = None):
        cfg = get_moodle_config()
        self.moodle_url = (moodle_url or cfg.get("moodle_url", "https://l.xmu.edu.my")).rstrip("/")
        self.token = token or cfg.get("token")
        self.ws_url = f"{self.moodle_url}/webservice/rest/server.php"

    def call(self, wsfunction: str, params: Optional[Dict[str, Any]] = None) -> Any:
        """Call a Moodle WebService REST function."""
        if not self.token:
            raise RuntimeError("Configure a Moodle Mobile token before syncing.")
        req_params = {
            "wstoken": self.token,
            "wsfunction": wsfunction,
            "moodlewsrestformat": "json",
        }
        if params:
            req_params.update(params)

        res = requests.get(self.ws_url, params=req_params, timeout=25)
        if not res.ok:
            raise RuntimeError(f"Moodle returned HTTP {res.status_code}.")
        data = res.json()
        if isinstance(data, dict) and (data.get("exception") or data.get("errorcode")):
            raise RuntimeError(data.get("message") or "Moodle rejected the request.")
        return data

    def get_site_info(self) -> Dict[str, Any]:
        """Fetch current authenticated student profile and site information."""
        return self.call("core_webservice_get_site_info")

    def get_enrolled_courses(self) -> List[Dict[str, Any]]:
        """Fetch all courses the student is currently enrolled in."""
        site_info = self.get_site_info()
        user_id = site_info.get("userid")
        if not user_id:
            return []
        return self.call("core_enrol_get_users_courses", {"userid": user_id})

    def get_course_assignments(self, course_id: Optional[int] = None) -> List[Dict[str, Any]]:
        """Fetch assignments across all courses or for a specific course."""
        params = {}
        if course_id:
            params["courseids[0]"] = course_id
        res = self.call("mod_assign_get_assignments", params)
        courses = res.get("courses", [])
        assignments = []
        for c in courses:
            for a in c.get("assignments", []):
                a["course_shortname"] = c.get("shortname")
                a["course_fullname"] = c.get("fullname")
                assignments.append(a)
        return assignments

    def get_course_contents(self, course_id: int) -> List[Dict[str, Any]]:
        """Fetch sections, modules, and file resources for a course."""
        return self.call("core_course_get_contents", {"courseid": course_id})

    def download_file(self, fileurl: str, destination_path: Path) -> Path:
        """Download a file with the mobile wstoken and save it to disk."""
        destination_path.parent.mkdir(parents=True, exist_ok=True)
        with requests.get(fileurl, params={"token": self.token}, stream=True, timeout=60) as response:
            if not response.ok or "text/html" in response.headers.get("Content-Type", "").lower():
                raise RuntimeError("Moodle did not return a downloadable file.")
            with destination_path.open("wb") as output:
                for chunk in response.iter_content(chunk_size=16384):
                    output.write(chunk)
        return destination_path


def _safe_unlink_in_downloads(file_path_str: Optional[str], downloads_dir: Path) -> bool:
    """Safely delete a file only if it resolves inside downloads_dir."""
    if not file_path_str:
        return False
    try:
        target = Path(file_path_str).resolve()
        root = downloads_dir.resolve()
        if target.is_file() and root in target.parents:
            target.unlink()
            return True
    except Exception:
        pass
    return False


def _extract_searchable_text(file_path: Path, filename: str) -> Optional[str]:
    """Extract lightweight searchable text from PDFs, notebooks, and text/code files for SQLite FTS."""
    ext = Path(filename).suffix.lower()
    try:
        if ext == ".pdf":
            import pymupdf
            doc = pymupdf.open(str(file_path))
            chunks: List[str] = []
            total = 0
            for page in doc[:20]:
                txt = (page.get_text() or "").strip()
                if txt:
                    chunks.append(txt)
                    total += len(txt)
                    if total >= MAX_EXTRACTED_TEXT_CHARS:
                        break
            doc.close()
            combined = "\n".join(chunks).strip()
            return combined[:MAX_EXTRACTED_TEXT_CHARS] if combined else None

        if ext == ".ipynb":
            raw = json.loads(file_path.read_text(encoding="utf-8", errors="ignore"))
            cells = raw.get("cells", []) if isinstance(raw, dict) else []
            chunks = []
            total = 0
            for cell in cells:
                src = cell.get("source", [])
                txt = "".join(src) if isinstance(src, list) else str(src)
                txt = txt.strip()
                if txt:
                    chunks.append(txt)
                    total += len(txt)
                    if total >= MAX_EXTRACTED_TEXT_CHARS:
                        break
            combined = "\n".join(chunks).strip()
            return combined[:MAX_EXTRACTED_TEXT_CHARS] if combined else None

        if ext in {".txt", ".md", ".py", ".r", ".csv", ".sql", ".json", ".html", ".htm"}:
            txt = file_path.read_text(encoding="utf-8", errors="ignore").strip()
            return txt[:MAX_EXTRACTED_TEXT_CHARS] if txt else None
    except Exception as exc:
        logger.debug("Text extraction skipped for %r: %s", filename, exc)
    return None


def _is_auth_error_message(msg: str) -> bool:
    """Detect expired/invalid Moodle token or unauthorized responses."""
    lower = (msg or "").lower()
    return any(
        needle in lower
        for needle in (
            "invalidtoken",
            "invalid token",
            "token has expired",
            "accessexception",
            "http 401",
            "http 403",
            "configure a moodle mobile token",
        )
    )


def download_single_material(material_id: int, downloads_dir: Path = DOWNLOADS_DIR) -> Dict[str, Any]:
    """Re-download a single material on demand (e.g. after storage cleanup or size-cap skip)."""
    record = get_material_by_id(material_id)
    if not record:
        raise ValueError("Material not found.")

    url = record["resource_url"]
    filename = record["file_name"]
    course_id = str(record["course_id"])

    with MATERIAL_SYNC_LOCK:
        client = MoodleClient()
        downloads_dir.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=downloads_dir) as staging_dir:
            staged_file = Path(staging_dir) / "download"
            client.download_file(url, staged_file)
            file_size = staged_file.stat().st_size
            with staged_file.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()

            url_digest = compute_sha256(url.encode())[:16]
            suffix = Path(filename).suffix
            if len(suffix) > 12 or not suffix[1:].isalnum():
                suffix = ""
            destination = downloads_dir / f"{course_id}_{url_digest}_{digest}{suffix}"
            staged_file.replace(destination)

            if record.get("file_path") and str(destination) != record.get("file_path"):
                _safe_unlink_in_downloads(record.get("file_path"), downloads_dir)

            extracted_text = _extract_searchable_text(destination, filename)
            record_material(
                course_id,
                url,
                filename,
                str(destination),
                digest,
                section_name=record.get("section_name"),
                module_name=record.get("module_name"),
                file_size=file_size,
                timemodified=record.get("timemodified"),
                is_cached=1,
                evicted_at=None,
                text_content=extracted_text,
            )

        return get_material_by_id(material_id) or record


def sync_course_materials(course_id: str, downloads_dir: Path = DOWNLOADS_DIR) -> Dict[str, Any]:
    """Record new or changed Moodle files, skip unchanged/evicted files, and emit notifications."""
    if not course_id.isascii() or not course_id.isdecimal():
        raise ValueError("Select a course with a numeric Moodle ID.")

    with MATERIAL_SYNC_LOCK:
        client = MoodleClient()
        sections = client.get_course_contents(int(course_id))
        if not isinstance(sections, list):
            raise RuntimeError("Moodle returned an invalid course contents response.")

        course_row = get_course(course_id)
        course_label = (course_row or {}).get("title") or f"Course {course_id}"

        downloads_dir.mkdir(parents=True, exist_ok=True)
        result: Dict[str, Any] = {
            "added": 0,
            "updated": 0,
            "unchanged": 0,
            "restored": 0,
            "skipped_evicted": 0,
            "skipped_large": 0,
            "failed": 0,
        }
        seen_urls = set()
        with TemporaryDirectory(dir=downloads_dir) as staging_dir:
            staged_file = Path(staging_dir) / "download"
            for section in sections:
                section_name = (section.get("name") or "General").strip() or "General"
                for module in section.get("modules", []):
                    module_name = (module.get("name") or "").strip() or None
                    for item in module.get("contents", []):
                        filename = item.get("filename")
                        url = item.get("fileurl")
                        if item.get("type") != "file" or not filename or not url or url in seen_urls:
                            continue
                        seen_urls.add(url)

                        remote_mtime = item.get("timemodified")
                        remote_size = item.get("filesize")
                        try:
                            remote_mtime_int = int(remote_mtime) if remote_mtime is not None else None
                        except (TypeError, ValueError):
                            remote_mtime_int = None
                        try:
                            remote_size_int = int(remote_size) if remote_size is not None else None
                        except (TypeError, ValueError):
                            remote_size_int = None

                        try:
                            previous = get_material_by_url(url)

                            # 1. Respect storage cleanup: don't re-download evicted files unless Moodle updated them
                            if previous and previous.get("is_cached") == 0:
                                prev_mtime = previous.get("timemodified")
                                if remote_mtime_int is None or prev_mtime == remote_mtime_int:
                                    # Keep section/module metadata fresh without re-downloading
                                    if (
                                        previous.get("section_name") != section_name
                                        or previous.get("module_name") != module_name
                                    ):
                                        with get_connection() as conn:
                                            conn.execute(
                                                "UPDATE materials SET section_name = ?, module_name = ? WHERE id = ?;",
                                                (section_name, module_name, previous["id"]),
                                            )
                                            conn.commit()
                                    result["skipped_evicted"] += 1
                                    continue

                            # 1b. Size cap guard: index oversized files as non-cached so users can download on demand
                            if (
                                remote_size_int is not None
                                and remote_size_int > MAX_AUTO_DOWNLOAD_BYTES
                                and not (previous and previous.get("is_cached", 0) == 1 and Path(previous["file_path"]).is_file())
                            ):
                                record_material(
                                    course_id,
                                    url,
                                    filename,
                                    (previous or {}).get("file_path") or "",
                                    (previous or {}).get("sha256_hash") or f"deferred:{remote_size_int}",
                                    section_name=section_name,
                                    module_name=module_name,
                                    file_size=remote_size_int,
                                    timemodified=remote_mtime_int,
                                    is_cached=0,
                                    evicted_at=None,
                                )
                                result["skipped_large"] += 1
                                continue

                            # 2. Fast-path skip when file is cached on disk and timemodified + size match
                            if (
                                previous
                                and previous.get("is_cached", 1) == 1
                                and previous.get("course_id") == course_id
                                and previous.get("file_name") == filename
                                and Path(previous["file_path"]).is_file()
                                and remote_mtime_int is not None
                                and previous.get("timemodified") == remote_mtime_int
                                and (remote_size_int is None or previous.get("file_size") == remote_size_int)
                            ):
                                # Backfill searchable text once for already-cached files
                                if not previous.get("text_content"):
                                    extracted = _extract_searchable_text(Path(previous["file_path"]), filename)
                                    if extracted:
                                        record_material(
                                            course_id,
                                            url,
                                            filename,
                                            previous["file_path"],
                                            previous["sha256_hash"],
                                            section_name=section_name,
                                            module_name=module_name,
                                            file_size=remote_size_int or previous.get("file_size"),
                                            timemodified=remote_mtime_int,
                                            is_cached=1,
                                            evicted_at=None,
                                            text_content=extracted,
                                        )
                                elif (
                                    previous.get("section_name") != section_name
                                    or previous.get("module_name") != module_name
                                ):
                                    with get_connection() as conn:
                                        conn.execute(
                                            "UPDATE materials SET section_name = ?, module_name = ? WHERE id = ?;",
                                            (section_name, module_name, previous["id"]),
                                        )
                                        conn.commit()
                                result["unchanged"] += 1
                                continue

                            # 3. Download to staging and verify content hash
                            client.download_file(url, staged_file)
                            actual_size = staged_file.stat().st_size
                            with staged_file.open("rb") as stream:
                                digest = hashlib.file_digest(stream, "sha256").hexdigest()

                            same_file = bool(previous and previous["sha256_hash"] == digest)
                            if (
                                same_file
                                and previous["course_id"] == course_id
                                and previous["file_name"] == filename
                                and Path(previous["file_path"]).is_file()
                            ):
                                extracted_text = previous.get("text_content") or _extract_searchable_text(
                                    Path(previous["file_path"]), filename
                                )
                                # Backfill metadata (timemodified, section, size, text) so future syncs hit fast-path
                                record_material(
                                    course_id,
                                    url,
                                    filename,
                                    previous["file_path"],
                                    digest,
                                    section_name=section_name,
                                    module_name=module_name,
                                    file_size=remote_size_int or actual_size,
                                    timemodified=remote_mtime_int,
                                    is_cached=1,
                                    evicted_at=None,
                                    text_content=extracted_text,
                                )
                                result["unchanged"] += 1
                                continue

                            url_digest = compute_sha256(url.encode())[:16]
                            suffix = Path(filename).suffix
                            if len(suffix) > 12 or not suffix[1:].isalnum():
                                suffix = ""
                            destination = downloads_dir / f"{course_id}_{url_digest}_{digest}{suffix}"
                            staged_file.replace(destination)

                            # Clean up orphaned previous file version when content changed
                            if previous and previous.get("file_path") and str(destination) != previous.get("file_path"):
                                _safe_unlink_in_downloads(previous.get("file_path"), downloads_dir)

                            extracted_text = _extract_searchable_text(destination, filename)
                            mat_id = record_material(
                                course_id,
                                url,
                                filename,
                                str(destination),
                                digest,
                                section_name=section_name,
                                module_name=module_name,
                                file_size=remote_size_int or actual_size,
                                timemodified=remote_mtime_int,
                                is_cached=1,
                                evicted_at=None,
                                text_content=extracted_text,
                            )
                            change = "restored" if same_file else "updated" if previous else "added"
                            result[change] += 1

                            if change in ("added", "updated"):
                                create_notification(
                                    kind="new_material" if change == "added" else "updated_material",
                                    title=f"{'New' if change == 'added' else 'Updated'} file: {filename}",
                                    body=f"{course_label} • {section_name}",
                                    course_id=course_id,
                                    resource_url=url,
                                    material_id=mat_id,
                                )
                        except Exception:
                            result["failed"] += 1
                            logger.warning("Could not sync Moodle file %r for course %s", filename, course_id)

        if not result["failed"]:
            with get_connection() as conn:
                conn.execute(
                    "UPDATE courses SET last_scraped_at = ? WHERE id = ?",
                    (datetime.now(timezone.utc).isoformat(), course_id),
                )
                conn.commit()
        return result


def _extract_semester_tag(title: str) -> Optional[str]:
    """Extract normalized semester tag 'YYYY/MM' from a course title if present."""
    match = SEMESTER_TAG_RE.search(title or "")
    if not match:
        return None
    return f"{match.group(1)}/{match.group(2)}"


def _detect_active_course_ids(
    client: MoodleClient,
    courses: List[Dict[str, Any]],
    now_ts: Optional[float] = None,
) -> Set[str]:
    """
    Determine which enrolled Moodle courses belong to the active semester:
    1. Moodle 'inprogress' timeline classification.
    2. Moodle 'future' courses starting within 14 days (covers Add/Drop week).
    3. Dynamic fallback to the latest YYYY/MM semester tag present in enrolled courses
       (never a hardcoded semester string).
    """
    now_epoch = now_ts if now_ts is not None else time.time()
    active_ids: Set[str] = set()

    try:
        ip_res = client.call(
            "core_course_get_enrolled_courses_by_timeline_classification",
            {"classification": "inprogress"},
        )
        if isinstance(ip_res, dict) and "courses" in ip_res:
            active_ids.update(str(c["id"]) for c in ip_res["courses"] if c.get("id") is not None)
    except Exception as exc:
        logger.warning(f"Could not fetch inprogress classification: {exc}")

    # Include near-term future courses (e.g., published during Add/Drop week before official startdate)
    try:
        fut_res = client.call(
            "core_course_get_enrolled_courses_by_timeline_classification",
            {"classification": "future"},
        )
        if isinstance(fut_res, dict) and "courses" in fut_res:
            for c in fut_res["courses"]:
                cid = c.get("id")
                start_ts = c.get("startdate") or 0
                if cid is not None and start_ts and (start_ts - now_epoch) <= FUTURE_COURSE_LOOKAHEAD_SECONDS:
                    active_ids.add(str(cid))
    except Exception as exc:
        logger.debug(f"Could not fetch future classification: {exc}")

    # Dynamic semester tag fallback if Moodle classification returned nothing
    if not active_ids and courses:
        tagged: List[tuple[str, str]] = []
        for c in courses:
            tag = _extract_semester_tag(c.get("fullname", "") or c.get("shortname", ""))
            if tag and c.get("id") is not None:
                tagged.append((tag, str(c["id"])))
        if tagged:
            latest_tag = max(tag for tag, _ in tagged)
            active_ids.update(cid for tag, cid in tagged if tag == latest_tag)
        else:
            # Final fallback: courses whose enddate is unset or in the future
            for c in courses:
                cid = c.get("id")
                end_ts = c.get("enddate") or 0
                if cid is not None and (end_ts == 0 or end_ts >= now_epoch):
                    active_ids.add(str(cid))

    return active_ids


def refresh_moodle_enrollment(
    client: Optional[MoodleClient] = None,
    sync_assignments: bool = True,
) -> Dict[str, Any]:
    """
    Lightweight Moodle enrollment & assignment sync used by both manual sync and
    the background daily/startup scheduler:
    - Discovers newly enrolled courses for a new semester automatically.
    - Resets is_inprogress = 0 for finished or dropped courses.
    - Auto-unmonitors past courses (respecting manual_monitor_override and a 21-day
      grace period unless a new semester has started).
    - Emits an in-app notification on token expiration or new semester transitions.
    - Syncs assignments only for active (in-progress) courses.
    """
    active_client = client or MoodleClient()
    now_epoch = time.time()

    try:
        site_info = active_client.get_site_info()
        student_name = site_info.get("fullname", "Student")
        university = site_info.get("sitename", "Moodle LMS")
        courses = active_client.get_enrolled_courses()
    except Exception as exc:
        if _is_auth_error_message(str(exc)) and not has_unread_notification("auth_expired"):
            create_notification(
                kind="auth_expired",
                title="Moodle session expired — re-authentication needed",
                body="Background course sync could not connect to Moodle. Open Settings to refresh your Moodle Mobile token.",
            )
        raise

    # Snapshot previous active courses before updating
    with get_connection() as conn:
        prev_rows = conn.execute("SELECT id FROM courses WHERE is_inprogress = 1;").fetchall()
        previous_inprogress: Set[str] = {str(r["id"]) for r in prev_rows}

    active_ids = _detect_active_course_ids(active_client, courses, now_ts=now_epoch)
    course_enddates: Dict[str, int] = {}
    enrolled_ids: Set[str] = set()

    synced_courses = 0
    for c in courses:
        c_id = str(c.get("id"))
        enrolled_ids.add(c_id)
        try:
            course_enddates[c_id] = int(c.get("enddate") or 0)
        except (TypeError, ValueError):
            course_enddates[c_id] = 0

        title = c.get("fullname", f"Course {c_id}")
        url = f"{active_client.moodle_url}/course/view.php?id={c_id}"
        is_ip = c_id in active_ids
        upsert_course(course_id=c_id, title=title, url=url, is_inprogress=is_ip)
        synced_courses += 1

    # Demote courses no longer active (including dropped courses not returned by Moodle)
    new_active_courses = active_ids - previous_inprogress
    new_semester_detected = bool(previous_inprogress) and bool(new_active_courses)
    archived_course_ids: List[str] = []

    with get_connection() as conn:
        if active_ids:
            placeholders = ",".join("?" for _ in active_ids)
            conn.execute(
                f"UPDATE courses SET is_inprogress = 0 WHERE is_inprogress = 1 AND id NOT IN ({placeholders});",
                list(active_ids),
            )
        elif enrolled_ids:
            conn.execute("UPDATE courses SET is_inprogress = 0 WHERE is_inprogress = 1;")

        # Auto-unmonitor past courses only when not manually overridden and either:
        # (a) a new semester has started, or (b) Moodle enddate is > 21 days in the past.
        candidate_rows = conn.execute(
            "SELECT id FROM courses WHERE is_inprogress = 0 AND is_monitored = 1 AND COALESCE(manual_monitor_override, 0) = 0;"
        ).fetchall()
        for r in candidate_rows:
            cid = str(r["id"])
            end_ts = course_enddates.get(cid, 0)
            past_grace = end_ts > 0 and (now_epoch - end_ts) > PAST_SEMESTER_GRACE_SECONDS
            if new_semester_detected or past_grace or cid not in enrolled_ids:
                conn.execute("UPDATE courses SET is_monitored = 0 WHERE id = ?;", (cid,))
                archived_course_ids.append(cid)

        # Ensure newly discovered active courses are monitored unless manually disabled
        for cid in new_active_courses:
            conn.execute(
                "UPDATE courses SET is_monitored = 1 WHERE id = ? AND COALESCE(manual_monitor_override, 0) = 0;",
                (cid,),
            )
        conn.commit()

    if new_semester_detected and (new_active_courses or archived_course_ids):
        create_notification(
            kind="new_semester",
            title=f"New semester detected ({len(new_active_courses)} new subject{'s' if len(new_active_courses) != 1 else ''})",
            body=(
                f"Started monitoring {len(new_active_courses)} new course(s) and archived "
                f"{len(archived_course_ids)} previous course(s). You can free disk space anytime in Settings → Clean Past Semester Courses."
            ),
        )

    synced_assignments = 0
    if sync_assignments:
        try:
            raw_assignments = active_client.get_course_assignments()
            for a in raw_assignments:
                course_id = str(a.get("course"))
                # Only sync assignments for active semester courses (avoid resurrecting past semesters)
                if active_ids and course_id not in active_ids:
                    continue
                title = a.get("name", "Assignment")
                due_ts = a.get("duedate")
                due_iso = (
                    datetime.fromtimestamp(due_ts, tz=timezone.utc).isoformat()
                    if due_ts
                    else None
                )

                rubric_items = [
                    {
                        "id": f"chk-moodle-{a.get('id')}-1",
                        "criterion": "Assignment Deliverable & Implementation",
                        "max_points": 50.0,
                        "earned_pts": 0.0,
                        "checked": False,
                        "description": a.get("intro", "Complete coursework according to specification.")[:200],
                    },
                    {
                        "id": f"chk-moodle-{a.get('id')}-2",
                        "criterion": "Formatting, Documentation & Invariants",
                        "max_points": 50.0,
                        "earned_pts": 0.0,
                        "checked": False,
                        "description": "Verification of submission integrity and format guidelines.",
                    },
                ]

                record_moodle_assignment(
                    course_id=course_id,
                    title=title,
                    deadline_iso=due_iso,
                    status="pending",
                    weight_percent=20.0,
                    required_formats=json.dumps([".pdf", ".zip", ".py"]),
                    rubric_json=json.dumps(rubric_items),
                    milestones_json=json.dumps([
                        {"title": "Initial Scaffolding", "target_offset_days": 3, "description": "Review specification."},
                        {"title": "Final Submission", "target_offset_days": 7, "description": "Submit via LMS."},
                    ]),
                    summary=a.get("intro", f"Coursework assignment for {a.get('course_shortname')}"),
                    file_path="moodle_mobile_ws",
                )
                synced_assignments += 1
        except Exception as exc:
            logger.warning(f"Assignment sync warning: {exc}")

    return {
        "success": True,
        "student_name": student_name,
        "university": university,
        "synced_courses": synced_courses,
        "active_course_ids": sorted(active_ids),
        "new_active_courses": sorted(new_active_courses),
        "archived_courses": archived_course_ids,
        "synced_assignments": synced_assignments,
    }


def sync_moodle_to_sqlite(
    download_files: bool = True,
    course_limit: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Complete synchronization workflow:
    1. Refreshes enrolled courses, active semester flags, and active assignments.
    2. Downloads course syllabus/resource files for all active (in-progress) courses
       (respecting the 50 MB auto-download cap and SHA-256 deduplication).
    """
    client = MoodleClient()
    enrollment = refresh_moodle_enrollment(client=client, sync_assignments=True)

    downloaded_materials = 0
    skipped_large_materials = 0
    material_failures = 0

    if download_files:
        target_ids = list(enrollment.get("active_course_ids") or [])
        if course_limit is not None:
            target_ids = target_ids[:course_limit]

        for course_id in target_ids:
            try:
                counts = sync_course_materials(course_id)
                downloaded_materials += counts["added"] + counts["updated"] + counts["restored"]
                skipped_large_materials += counts.get("skipped_large", 0)
                material_failures += counts["failed"]
            except Exception as exc:
                material_failures += 1
                logger.warning("Could not sync materials for course %s (%s)", course_id, type(exc).__name__)

    return {
        "success": True,
        "student_name": enrollment["student_name"],
        "university": enrollment["university"],
        "synced_courses": enrollment["synced_courses"],
        "active_courses": len(enrollment["active_course_ids"]),
        "new_active_courses": len(enrollment["new_active_courses"]),
        "archived_courses": len(enrollment["archived_courses"]),
        "synced_assignments": enrollment["synced_assignments"],
        "downloaded_materials": downloaded_materials,
        "skipped_large_materials": skipped_large_materials,
        "material_failures": material_failures,
    }
