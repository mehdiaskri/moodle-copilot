"""
Authenticated multi-page scraper & HTML parsers for XMUM AC Online (`ac.xmu.edu.my`).

Scrapes 4 read-only pages on-demand using saved session cookies (`xmum_cookies.json`):
- Course List (`?c=Default&a=Wdkc`) -> Weekly timetable slots + current semester course credits
- Exam (`?c=Search&a=Ksap`)         -> Upcoming final exams (when published)
- Exam Result (`?c=Search&a=Cj`)    -> Latest GPA, CGPA, and total graded credits across sessions
- Evaluation (`?c=Pj&a=index`)      -> Read-only reminder count & deadline (never submits)
"""

from __future__ import annotations

from datetime import datetime, timezone
import logging
from pathlib import Path
import re
from typing import Dict, List, Optional, Tuple

from bs4 import BeautifulSoup
import requests

from .auth import load_xmum_cookies
from .config import (
    XMUM_COURSE_LIST_URL,
    XMUM_EVALUATION_URL,
    XMUM_EXAM_RESULT_URL,
    XMUM_EXAM_URL,
    XMUM_PORTAL_INFO_URL,
    XMUM_SNAPSHOT_DIR,
)
from .models import (
    EvaluationStatus,
    FinalExam,
    GpaSummary,
    PlannedCourseGrade,
    PortalSnapshot,
    TimetableSlot,
)
from .storage import load_snapshot, save_snapshot

logger = logging.getLogger(__name__)

DAY_NAME_TO_INDEX: Dict[str, int] = {
    "monday": 0,
    "tuesday": 1,
    "wednesday": 2,
    "thursday": 3,
    "friday": 4,
    "saturday": 5,
    "sunday": 6,
}

TIME_VENUE_RE = re.compile(
    r"^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+"
    r"(\d{1,2}[.:]\d{2}\s*(?:am|pm)?)\s*-\s*(\d{1,2}[.:]\d{2}\s*(?:am|pm)?)"
    r"(?:\(([^)]*)\))?",
    re.IGNORECASE,
)


def _to_24h(raw_time: str) -> str:
    """Convert '8.00pm', '12.00pm', '10.00am', or '14:30' into 24h 'HH:MM'."""
    cleaned = raw_time.strip().lower().replace(".", ":")
    m = re.match(r"^(\d{1,2}):(\d{2})\s*(am|pm)?$", cleaned)
    if not m:
        return cleaned
    hour = int(m.group(1))
    minute = int(m.group(2))
    meridiem = m.group(3)
    if meridiem == "pm" and hour != 12:
        hour += 12
    elif meridiem == "am" and hour == 12:
        hour = 0
    return f"{hour:02d}:{minute:02d}"


def _clean_course_base_name(raw_name: str) -> str:
    """Strip '(Lab DSC)', '(Lecture)', '(Group 2)' suffixes for clean credit display."""
    cleaned = re.sub(r"\s*\([^)]*\)", "", raw_name).strip()
    return cleaned or raw_name.strip()


def _detect_class_type(raw_name: str) -> str:
    lower = raw_name.lower()
    if "lab" in lower:
        return "Lab"
    if "tutorial" in lower or "tut" in lower:
        return "Tutorial"
    return "Lecture"


def _build_session(cookies: Optional[Dict[str, str]] = None) -> requests.Session:
    active_cookies = cookies if cookies is not None else load_xmum_cookies()
    if not active_cookies:
        raise RuntimeError(
            "No XMUM portal cookies found. Run `python -m xmum_portal.auth` first."
        )
    session = requests.Session()
    session.cookies.update(active_cookies)
    session.headers.update(
        {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
            )
        }
    )
    return session


def fetch_portal_page(
    url: str = XMUM_PORTAL_INFO_URL,
    cookies: Optional[Dict[str, str]] = None,
    save_snapshot_name: Optional[str] = None,
    session: Optional[requests.Session] = None,
) -> str:
    """Fetch a single authenticated XMUM portal page using saved cookies."""
    active_session = session or _build_session(cookies)
    resp = active_session.get(url, timeout=20, allow_redirects=True)
    resp.raise_for_status()
    resp.encoding = resp.apparent_encoding or "utf-8"
    html = resp.text

    # Detect expired PHP session redirected to login screen
    lower_html = html.lower()
    if (
        ('name="password"' in lower_html or 'type="password"' in lower_html)
        and "logout" not in lower_html
    ):
        raise RuntimeError(
            "XMUM portal session expired. Re-run `python -m xmum_portal.auth`."
        )

    if save_snapshot_name:
        XMUM_SNAPSHOT_DIR.mkdir(parents=True, exist_ok=True)
        (XMUM_SNAPSHOT_DIR / save_snapshot_name).write_text(html, encoding="utf-8")

    return html


def parse_course_list(html: str) -> Tuple[List[TimetableSlot], List[PlannedCourseGrade]]:
    """
    Parse `?c=Default&a=Wdkc` (Course List) into:
    1. Weekly TimetableSlots (with Lecture/Lab type, venue, lecturer, 24h times)
    2. Deduplicated current-semester PlannedCourseGrade list for the GPA calculator
    """
    soup = BeautifulSoup(html, "html.parser")
    table = soup.find("table", id="data_table")
    if not table:
        return [], []

    tbody = table.find("tbody") or table
    slots: List[TimetableSlot] = []
    credits_by_code: Dict[str, PlannedCourseGrade] = {}

    for tr in tbody.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 6:
            continue

        course_code = tds[1].get_text(strip=True)
        raw_course_name = tds[2].get_text(" ", strip=True)
        raw_credit = tds[3].get_text(strip=True)
        lecturer = tds[4].get_text(" ", strip=True)
        time_venue_cell = tds[5]

        if not course_code:
            continue

        # Deduplicate credits by course_code (Lab & Lecture rows repeat the same course credit)
        if course_code not in credits_by_code:
            try:
                credit_val = float(raw_credit)
            except ValueError:
                credit_val = 0.0
            if credit_val > 0:
                credits_by_code[course_code] = PlannedCourseGrade(
                    course_code=course_code,
                    course_name=_clean_course_base_name(raw_course_name),
                    credits=credit_val,
                    expected_grade="A",
                )

        # Parse one or more `<br>`-separated time/venue entries
        class_type = _detect_class_type(raw_course_name)
        lines = [line.strip() for line in time_venue_cell.stripped_strings if line.strip()]
        for line in lines:
            m = TIME_VENUE_RE.match(line)
            if not m:
                continue
            day_idx = DAY_NAME_TO_INDEX[m.group(1).lower()]
            start_time = _to_24h(m.group(2))
            end_time = _to_24h(m.group(3))
            venue = (m.group(4) or "").strip()
            slots.append(
                TimetableSlot(
                    course_code=course_code,
                    course_name=_clean_course_base_name(raw_course_name),
                    day_of_week=day_idx,
                    start_time=start_time,
                    end_time=end_time,
                    venue=venue,
                    lecturer=lecturer,
                    class_type=class_type,
                )
            )

    slots.sort(key=lambda s: (s.day_of_week, s.start_time, s.course_code))
    return slots, list(credits_by_code.values())


def parse_finals(html: str) -> List[FinalExam]:
    """
    Parse `?c=Search&a=Ksap` (Exam) table:
    No. | Exam (Academic Session) | Exam Date | Exam Day | Exam Time |
    Exam Venue | Course Code | Course Name | Exam Type | Status
    """
    soup = BeautifulSoup(html, "html.parser")
    table = soup.find("table", id="data_table")
    if not table:
        return []

    tbody = table.find("tbody") or table
    finals: List[FinalExam] = []

    for tr in tbody.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 8:
            continue

        raw_date = tds[2].get_text(strip=True)
        raw_time = tds[4].get_text(strip=True)
        venue = tds[5].get_text(" ", strip=True)
        course_code = tds[6].get_text(strip=True)
        course_name = tds[7].get_text(" ", strip=True)

        if not course_code or not raw_date:
            continue

        # Normalize date to YYYY-MM-DD
        iso_date = raw_date
        for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%Y/%m/%d"):
            try:
                iso_date = datetime.strptime(raw_date, fmt).strftime("%Y-%m-%d")
                break
            except ValueError:
                continue

        # Split time range e.g. '09:00-11:00' or '9.00am-11.00am'
        time_parts = re.split(r"\s*[-–]\s*", raw_time)
        start_time = _to_24h(time_parts[0]) if len(time_parts) >= 1 and time_parts[0] else "09:00"
        end_time = _to_24h(time_parts[1]) if len(time_parts) >= 2 and time_parts[1] else "11:00"

        # Extract seat number if appended in venue (e.g., "Hall A (Seat 42)")
        seat_match = re.search(r"seat[:\s#]*([A-Za-z0-9-]+)", venue, re.IGNORECASE)
        seat_number = seat_match.group(1) if seat_match else ""

        finals.append(
            FinalExam(
                course_code=course_code,
                course_name=course_name,
                exam_date=iso_date,
                start_time=start_time,
                end_time=end_time,
                venue=venue,
                seat_number=seat_number,
            )
        )

    finals.sort(key=lambda f: (f.exam_date, f.start_time, f.course_code))
    return finals


def parse_exam_result_sessions(html: str) -> List[Tuple[str, str]]:
    """Return list of `(tm_id, label)` pairs from `select#tm_id` on `?c=Search&a=Cj`."""
    soup = BeautifulSoup(html, "html.parser")
    select = soup.find("select", id="tm_id")
    if not select:
        return []
    sessions: List[Tuple[str, str]] = []
    for opt in select.find_all("option"):
        val = (opt.get("value") or "").strip()
        label = opt.get_text(strip=True)
        if val:
            sessions.append((val, label or val))
    return sessions


def parse_single_exam_result(html: str) -> Tuple[Optional[float], Optional[float], float]:
    """
    Parse one semester's Exam Result page (`?c=Search&a=Cj&tm_id=...`).
    Returns `(semester_gpa, cgpa, graded_credits_in_semester)`.
    """
    soup = BeautifulSoup(html, "html.parser")
    table = soup.find("table", id="data_table")
    if not table:
        return None, None, 0.0

    tbody = table.find("tbody") or table
    sem_gpa: Optional[float] = None
    cgpa: Optional[float] = None
    graded_credits = 0.0

    for tr in tbody.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) == 2:
            label = tds[0].get_text(strip=True).upper()
            val_text = tds[1].get_text(strip=True)
            try:
                val = float(val_text)
            except ValueError:
                continue
            if label == "GPA":
                sem_gpa = val
            elif label == "CGPA":
                cgpa = val
        elif len(tds) >= 6:
            credit_text = tds[3].get_text(strip=True)
            gp_text = tds[5].get_text(strip=True)
            try:
                credit_val = float(credit_text)
                float(gp_text)  # Only count courses with a numeric Grade Point toward CGPA credits
                graded_credits += credit_val
            except ValueError:
                continue

    return sem_gpa, cgpa, graded_credits


def parse_evaluation_status(html: str) -> EvaluationStatus:
    """
    Read-only detection of pending lecturer evaluations on `?c=Pj&a=index`.
    Never automates submission — only surfaces pending count, deadline, and portal link.
    """
    soup = BeautifulSoup(html, "html.parser")
    now_iso = datetime.now(timezone.utc).isoformat()

    session_title = ""
    select = soup.find("select", id="pj_id")
    if select:
        selected_opt = select.find("option", selected=True)
        if selected_opt:
            session_title = selected_opt.get_text(strip=True)

    page_nav_text = ""
    page_nav = soup.find("div", id="page-nav")
    if page_nav:
        page_nav_text = page_nav.get_text(" ", strip=True)
    deadline_match = re.search(r"Deadline:\s*([0-9-]+\s*-\s*[0-9-]+)", page_nav_text, re.IGNORECASE)
    deadline_str = deadline_match.group(1) if deadline_match else ""

    pending_count = 0
    table = soup.find("table", id="data_table")
    if table:
        tbody = table.find("tbody") or table
        for tr in tbody.find_all("tr"):
            if tr.find("a", href=re.compile(r"c=Pj&a=add", re.IGNORECASE)):
                pending_count += 1

    if pending_count > 0:
        session_part = f" for {session_title}" if session_title else ""
        deadline_part = f" (Deadline: {deadline_str})" if deadline_str else ""
        msg = f"{pending_count} lecturer evaluation(s) pending{session_part}{deadline_part}."
        return EvaluationStatus(
            is_available=True,
            pending_count=pending_count,
            message=msg,
            portal_url=XMUM_EVALUATION_URL,
            checked_at=now_iso,
        )

    return EvaluationStatus(
        is_available=False,
        pending_count=0,
        message="No pending lecturer evaluations detected.",
        portal_url=XMUM_EVALUATION_URL,
        checked_at=now_iso,
    )


def sync_xmum_portal(
    snapshot_dir: Optional[Path | str] = None,
) -> PortalSnapshot:
    """
    Run an on-demand sync of all 4 XMUM portal sections and persist to `xmum_portal.db`.
    If `snapshot_dir` is provided, parses local saved HTML snapshots instead of hitting the network.
    """
    now_iso = datetime.now(timezone.utc).isoformat()

    if snapshot_dir is not None:
        base = Path(snapshot_dir)
        course_html = (base / "course_list.html").read_text(encoding="utf-8")
        exam_html = (base / "exam.html").read_text(encoding="utf-8")
        eval_html = (base / "teaching_and_learning_evaluation.html").read_text(encoding="utf-8")

        timetable, course_credits = parse_course_list(course_html)
        finals = parse_finals(exam_html)
        evaluation = parse_evaluation_status(eval_html)

        gpa = GpaSummary(updated_at=now_iso)
        sample_result = base / "exam_result_202604.html"
        if sample_result.exists():
            sem_gpa, cgpa, sem_credits = parse_single_exam_result(
                sample_result.read_text(encoding="utf-8")
            )
            gpa = GpaSummary(
                current_cgpa=cgpa or 0.0,
                earned_credits=sem_credits,
                latest_gpa=sem_gpa,
                semester_label="2026/04",
                updated_at=now_iso,
            )
    else:
        session = _build_session()
        course_html = fetch_portal_page(
            XMUM_COURSE_LIST_URL, session=session, save_snapshot_name="course_list.html"
        )
        exam_html = fetch_portal_page(
            XMUM_EXAM_URL, session=session, save_snapshot_name="exam.html"
        )
        eval_html = fetch_portal_page(
            XMUM_EVALUATION_URL,
            session=session,
            save_snapshot_name="teaching_and_learning_evaluation.html",
        )
        result_index_html = fetch_portal_page(
            XMUM_EXAM_RESULT_URL, session=session, save_snapshot_name="exam_result.html"
        )

        timetable, course_credits = parse_course_list(course_html)
        finals = parse_finals(exam_html)
        evaluation = parse_evaluation_status(eval_html)

        # Fetch past academic sessions to get exact latest GPA, CGPA, and total graded credits
        sessions = parse_exam_result_sessions(result_index_html)
        latest_gpa: Optional[float] = None
        current_cgpa = 0.0
        latest_label = ""
        total_earned_credits = 0.0

        for idx, (tm_id, label) in enumerate(sessions):
            res_url = f"{XMUM_EXAM_RESULT_URL}&tm_id={tm_id}"
            try:
                res_html = fetch_portal_page(res_url, session=session)
                sem_gpa, sem_cgpa, sem_credits = parse_single_exam_result(res_html)
                total_earned_credits += sem_credits
                if idx == 0 or (current_cgpa == 0.0 and sem_cgpa is not None):
                    if sem_gpa is not None:
                        latest_gpa = sem_gpa
                    if sem_cgpa is not None:
                        current_cgpa = sem_cgpa
                    latest_label = label
            except Exception as exc:
                logger.warning("Failed to fetch Exam Result for session %s: %s", tm_id, exc)

        gpa = GpaSummary(
            current_cgpa=current_cgpa,
            earned_credits=round(total_earned_credits, 2),
            latest_gpa=latest_gpa,
            semester_label=latest_label,
            updated_at=now_iso,
        )

    save_snapshot(
        timetable=timetable,
        finals=finals,
        gpa=gpa,
        course_credits=course_credits,
        evaluation=evaluation,
    )
    return load_snapshot()
