"""
Isolated SQLite storage for the optional XMUM Student Portal module.

Uses its own database (`xmum_portal.db`) so core `moodle_copilot.db` tables
are never modified or coupled to university-specific data.
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sqlite3
from typing import List, Optional

from .config import XMUM_DB_PATH, XMUM_PORTAL_INFO_URL
from .models import (
    EvaluationStatus,
    FinalExam,
    GpaSummary,
    PlannedCourseGrade,
    PortalSnapshot,
    TimetableSlot,
)


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_xmum_connection(db_path: Optional[Path | str] = None) -> sqlite3.Connection:
    target = Path(db_path) if db_path is not None else XMUM_DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target))
    conn.row_factory = sqlite3.Row
    return conn


def init_xmum_db(db_path: Optional[Path | str] = None) -> None:
    schema_sql = """
    CREATE TABLE IF NOT EXISTS xmum_timetable (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        course_code TEXT NOT NULL,
        course_name TEXT NOT NULL,
        day_of_week INTEGER NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        venue TEXT NOT NULL DEFAULT '',
        lecturer TEXT NOT NULL DEFAULT '',
        class_type TEXT NOT NULL DEFAULT 'Lecture'
    );

    CREATE TABLE IF NOT EXISTS xmum_finals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        course_code TEXT NOT NULL,
        course_name TEXT NOT NULL,
        exam_date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        venue TEXT NOT NULL DEFAULT '',
        seat_number TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS xmum_gpa (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        current_cgpa REAL NOT NULL DEFAULT 0.0,
        earned_credits REAL NOT NULL DEFAULT 0.0,
        latest_gpa REAL,
        semester_label TEXT NOT NULL DEFAULT '',
        updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS xmum_course_credits (
        course_code TEXT PRIMARY KEY,
        course_name TEXT NOT NULL DEFAULT '',
        credits REAL NOT NULL,
        expected_grade TEXT NOT NULL DEFAULT 'A'
    );

    CREATE TABLE IF NOT EXISTS xmum_evaluation_status (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        is_available INTEGER NOT NULL DEFAULT 0,
        pending_count INTEGER NOT NULL DEFAULT 0,
        message TEXT NOT NULL DEFAULT '',
        portal_url TEXT NOT NULL DEFAULT '',
        checked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS xmum_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    """
    with get_xmum_connection(db_path) as conn:
        conn.executescript(schema_sql)
        conn.commit()


def save_snapshot(
    timetable: List[TimetableSlot],
    finals: List[FinalExam],
    gpa: GpaSummary,
    course_credits: List[PlannedCourseGrade],
    evaluation: EvaluationStatus,
    db_path: Optional[Path | str] = None,
) -> str:
    init_xmum_db(db_path)
    synced_at = _utc_now_iso()

    with get_xmum_connection(db_path) as conn:
        conn.execute("DELETE FROM xmum_timetable")
        conn.executemany(
            """
            INSERT INTO xmum_timetable
                (course_code, course_name, day_of_week, start_time, end_time, venue, lecturer, class_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    s.course_code,
                    s.course_name,
                    s.day_of_week,
                    s.start_time,
                    s.end_time,
                    s.venue,
                    s.lecturer,
                    s.class_type,
                )
                for s in timetable
            ],
        )

        conn.execute("DELETE FROM xmum_finals")
        conn.executemany(
            """
            INSERT INTO xmum_finals
                (course_code, course_name, exam_date, start_time, end_time, venue, seat_number)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    f.course_code,
                    f.course_name,
                    f.exam_date,
                    f.start_time,
                    f.end_time,
                    f.venue,
                    f.seat_number,
                )
                for f in finals
            ],
        )

        conn.execute(
            """
            INSERT INTO xmum_gpa (id, current_cgpa, earned_credits, latest_gpa, semester_label, updated_at)
            VALUES (1, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                current_cgpa = excluded.current_cgpa,
                earned_credits = excluded.earned_credits,
                latest_gpa = excluded.latest_gpa,
                semester_label = excluded.semester_label,
                updated_at = excluded.updated_at
            """,
            (
                gpa.current_cgpa,
                gpa.earned_credits,
                gpa.latest_gpa,
                gpa.semester_label,
                gpa.updated_at or synced_at,
            ),
        )

        conn.execute("DELETE FROM xmum_course_credits")
        conn.executemany(
            """
            INSERT INTO xmum_course_credits (course_code, course_name, credits, expected_grade)
            VALUES (?, ?, ?, ?)
            """,
            [
                (c.course_code, c.course_name, c.credits, c.expected_grade)
                for c in course_credits
            ],
        )

        conn.execute(
            """
            INSERT INTO xmum_evaluation_status
                (id, is_available, pending_count, message, portal_url, checked_at)
            VALUES (1, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                is_available = excluded.is_available,
                pending_count = excluded.pending_count,
                message = excluded.message,
                portal_url = excluded.portal_url,
                checked_at = excluded.checked_at
            """,
            (
                1 if evaluation.is_available else 0,
                evaluation.pending_count,
                evaluation.message,
                evaluation.portal_url or XMUM_PORTAL_INFO_URL,
                evaluation.checked_at or synced_at,
            ),
        )

        conn.execute(
            """
            INSERT INTO xmum_meta (key, value) VALUES ('last_synced_at', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            (synced_at,),
        )
        conn.commit()

    return synced_at


def load_snapshot(db_path: Optional[Path | str] = None) -> PortalSnapshot:
    init_xmum_db(db_path)

    with get_xmum_connection(db_path) as conn:
        timetable = [
            TimetableSlot(**dict(r))
            for r in conn.execute(
                "SELECT * FROM xmum_timetable ORDER BY day_of_week ASC, start_time ASC"
            ).fetchall()
        ]
        finals = [
            FinalExam(**dict(r))
            for r in conn.execute(
                "SELECT * FROM xmum_finals ORDER BY exam_date ASC, start_time ASC"
            ).fetchall()
        ]
        gpa_row = conn.execute("SELECT * FROM xmum_gpa WHERE id = 1").fetchone()
        gpa = (
            GpaSummary(
                current_cgpa=gpa_row["current_cgpa"],
                earned_credits=gpa_row["earned_credits"],
                latest_gpa=gpa_row["latest_gpa"],
                semester_label=gpa_row["semester_label"],
                updated_at=gpa_row["updated_at"],
            )
            if gpa_row
            else GpaSummary()
        )
        course_credits = [
            PlannedCourseGrade(**dict(r))
            for r in conn.execute("SELECT * FROM xmum_course_credits ORDER BY course_code ASC").fetchall()
        ]
        eval_row = conn.execute("SELECT * FROM xmum_evaluation_status WHERE id = 1").fetchone()
        evaluation = (
            EvaluationStatus(
                is_available=bool(eval_row["is_available"]),
                pending_count=eval_row["pending_count"],
                message=eval_row["message"],
                portal_url=eval_row["portal_url"] or XMUM_PORTAL_INFO_URL,
                checked_at=eval_row["checked_at"],
            )
            if eval_row
            else EvaluationStatus()
        )
        meta_row = conn.execute(
            "SELECT value FROM xmum_meta WHERE key = 'last_synced_at'"
        ).fetchone()
        last_synced_at = meta_row["value"] if meta_row else None

    return PortalSnapshot(
        enabled=True,
        last_synced_at=last_synced_at,
        timetable=timetable,
        finals=finals,
        gpa=gpa,
        course_credits=course_credits,
        evaluation=evaluation,
    )
