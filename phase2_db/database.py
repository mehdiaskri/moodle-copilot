"""
Database and Deduplication Engine for Moodle Copilot (Phase 2).

Manages local SQLite database operations, schema migrations, and SHA-256
hash-based document deduplication to prevent redundant downloads and parsing.
"""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import logging
from pathlib import Path
import sqlite3
from typing import Any, Dict, List, Optional

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - [%(levelname)s] - %(message)s"
)
logger = logging.getLogger(__name__)

# Default database location in the root project directory
PROJECT_ROOT: Path = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH: Path = PROJECT_ROOT / "moodle_copilot.db"


def get_connection(db_path: Optional[Path | str] = None) -> sqlite3.Connection:
    """
    Create and return an SQLite connection configured with Row factory
    and enabled foreign key constraints.

    Args:
        db_path: Path to SQLite database file. Defaults to PROJECT_ROOT / moodle_copilot.db.

    Returns:
        Configured sqlite3.Connection.
    """
    target_path = Path(db_path) if db_path is not None else DEFAULT_DB_PATH
    target_path.parent.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(str(target_path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: Optional[Path | str] = None) -> None:
    """
    Initialize SQLite tables for courses, materials, and assignments.

    Args:
        db_path: Path to SQLite database file. Defaults to DEFAULT_DB_PATH.
    """
    target_path = Path(db_path) if db_path is not None else DEFAULT_DB_PATH
    logger.info(f"Initializing database at: '{target_path.resolve()}'")

    create_tables_sql = """
    CREATE TABLE IF NOT EXISTS courses (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        is_monitored INTEGER NOT NULL DEFAULT 0,
        is_inprogress INTEGER NOT NULL DEFAULT 0,
        last_scraped_at TEXT,
        manual_monitor_override INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS materials (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        course_id TEXT NOT NULL,
        resource_url TEXT NOT NULL UNIQUE,
        file_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        sha256_hash TEXT NOT NULL,
        section_name TEXT,
        module_name TEXT,
        file_size INTEGER,
        timemodified INTEGER,
        synced_at TEXT,
        is_cached INTEGER NOT NULL DEFAULT 1,
        evicted_at TEXT,
        text_content TEXT,
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS assignments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        course_id TEXT NOT NULL,
        title TEXT NOT NULL,
        deadline_iso TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        course_id TEXT,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT,
        resource_url TEXT,
        material_id INTEGER,
        created_at TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_materials_course_id ON materials(course_id);
    CREATE INDEX IF NOT EXISTS idx_materials_url_hash ON materials(resource_url, sha256_hash);
    CREATE INDEX IF NOT EXISTS idx_assignments_course_id ON assignments(course_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at DESC);
    """

    with get_connection(target_path) as conn:
        conn.executescript(create_tables_sql)
        course_cols = {row["name"] for row in conn.execute("PRAGMA table_info(courses)")}
        if "last_scraped_at" not in course_cols:
            conn.execute("ALTER TABLE courses ADD COLUMN last_scraped_at TEXT")
        if "manual_monitor_override" not in course_cols:
            conn.execute("ALTER TABLE courses ADD COLUMN manual_monitor_override INTEGER NOT NULL DEFAULT 0")

        material_cols = {row["name"] for row in conn.execute("PRAGMA table_info(materials)")}
        material_migrations = [
            ("section_name", "TEXT"),
            ("module_name", "TEXT"),
            ("file_size", "INTEGER"),
            ("timemodified", "INTEGER"),
            ("synced_at", "TEXT"),
            ("is_cached", "INTEGER NOT NULL DEFAULT 1"),
            ("evicted_at", "TEXT"),
            ("text_content", "TEXT"),
        ]
        for col_name, col_type in material_migrations:
            if col_name not in material_cols:
                conn.execute(f"ALTER TABLE materials ADD COLUMN {col_name} {col_type}")

        assignment_cols = {row["name"] for row in conn.execute("PRAGMA table_info(assignments)")}
        assignment_migrations = [
            ("weightage_percent", "REAL DEFAULT 20.0"),
            ("submission_formats", "TEXT"),
            ("rubric_json", "TEXT"),
            ("milestones_json", "TEXT"),
            ("summary", "TEXT"),
            ("file_path", "TEXT"),
        ]
        for col_name, col_type in assignment_migrations:
            if col_name not in assignment_cols:
                conn.execute(f"ALTER TABLE assignments ADD COLUMN {col_name} {col_type}")

        # Optional FTS5 full-text index for fast Socratic AI search across synced materials
        try:
            conn.execute(
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS materials_fts USING fts5(
                    material_id UNINDEXED,
                    course_id UNINDEXED,
                    file_name,
                    section_name,
                    module_name,
                    text_content
                );
                """
            )
        except sqlite3.OperationalError as fts_exc:
            logger.debug(f"SQLite FTS5 unavailable, using LIKE fallback: {fts_exc}")

        conn.commit()

    logger.info("Database schema initialized successfully.")


def compute_sha256(file_bytes: bytes) -> str:
    """
    Compute and return the hexadecimal SHA-256 hash of the given byte sequence.

    Args:
        file_bytes: Raw bytes of the file or content.

    Returns:
        Hexadecimal SHA-256 digest string.
    """
    return hashlib.sha256(file_bytes).hexdigest()


def upsert_course(
    course_id: str,
    title: str,
    url: str,
    is_monitored: Optional[bool] = None,
    is_inprogress: Optional[bool] = None,
    db_path: Optional[Path | str] = None,
) -> None:
    """
    Insert a course into the database, or update its title and url if already present.

    Args:
        course_id: Unique course identifier (e.g. Moodle course id 'CS101' or '101').
        title: Title of the course.
        url: Full URL to the course page.
        is_monitored: Optional boolean flag to set monitoring state.
        is_inprogress: Optional boolean flag indicating current semester enrollment.
        db_path: Optional custom database path.
    """
    with get_connection(db_path) as conn:
        # Check existing to preserve values
        row = conn.execute(
            "SELECT is_monitored, is_inprogress, manual_monitor_override FROM courses WHERE id = ?;",
            (course_id,),
        ).fetchone()
        if row:
            cur_mon = row["is_monitored"]
            cur_prog = row["is_inprogress"]
        else:
            # New active courses default to monitored; newly seen past courses default to unmonitored
            cur_mon = 1 if (is_inprogress is None or is_inprogress) else 0
            cur_prog = 0

        final_mon = (1 if is_monitored else 0) if is_monitored is not None else cur_mon
        final_prog = (1 if is_inprogress else 0) if is_inprogress is not None else cur_prog

        conn.execute(
            """
            INSERT INTO courses (id, title, url, is_monitored, is_inprogress)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                url = excluded.url,
                is_monitored = excluded.is_monitored,
                is_inprogress = excluded.is_inprogress;
            """,
            (course_id, title, url, final_mon, final_prog),
        )
        conn.commit()
    logger.info(f"Upserted course: '{course_id}' - {title}")


def toggle_course_monitoring(
    course_id: str,
    is_monitored: bool,
    db_path: Optional[Path | str] = None,
    *,
    manual: bool = True,
) -> None:
    """
    Update the `is_monitored` flag for a specific course.

    Args:
        course_id: Unique course identifier.
        is_monitored: True to enable monitoring, False to disable.
        db_path: Optional custom database path.
        manual: If True, marks `manual_monitor_override = 1` so auto-semester transitions respect the user's choice.
    """
    with get_connection(db_path) as conn:
        if manual:
            cursor = conn.execute(
                "UPDATE courses SET is_monitored = ?, manual_monitor_override = 1 WHERE id = ?;",
                (1 if is_monitored else 0, course_id),
            )
        else:
            cursor = conn.execute(
                "UPDATE courses SET is_monitored = ? WHERE id = ?;",
                (1 if is_monitored else 0, course_id),
            )
        conn.commit()
        if cursor.rowcount == 0:
            logger.warning(f"No course found with ID '{course_id}' to update monitoring status.")
        else:
            logger.info(f"Updated monitoring status for course '{course_id}' -> {is_monitored}")


def is_material_duplicate(
    resource_url: str,
    content_hash: str,
    db_path: Optional[Path | str] = None,
) -> bool:
    """
    Check if a material record exists with the exact resource URL and SHA-256 hash.

    Args:
        resource_url: The unique Moodle URL of the resource.
        content_hash: The calculated SHA-256 hash of the downloaded content.
        db_path: Optional custom database path.

    Returns:
        True if an identical record exists (duplicate), False otherwise.
    """
    with get_connection(db_path) as conn:
        cursor = conn.execute(
            """
            SELECT 1 FROM materials
            WHERE resource_url = ? AND sha256_hash = ?
            LIMIT 1;
            """,
            (resource_url, content_hash),
        )
        row = cursor.fetchone()
        return row is not None


def record_material(
    course_id: str,
    resource_url: str,
    file_name: str,
    file_path: str,
    content_hash: str,
    db_path: Optional[Path | str] = None,
    *,
    section_name: Optional[str] = None,
    module_name: Optional[str] = None,
    file_size: Optional[int] = None,
    timemodified: Optional[int] = None,
    synced_at: Optional[str] = None,
    is_cached: int = 1,
    evicted_at: Optional[str] = None,
    text_content: Optional[str] = None,
) -> int:
    """
    Upsert downloaded material into the database. If resource_url already exists,
    updates metadata and hash. Returns the material row ID.
    """
    now_iso = synced_at or datetime.now(timezone.utc).isoformat()
    with get_connection(db_path) as conn:
        conn.execute(
            """
            INSERT INTO materials (
                course_id, resource_url, file_name, file_path, sha256_hash,
                section_name, module_name, file_size, timemodified, synced_at,
                is_cached, evicted_at, text_content
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(resource_url) DO UPDATE SET
                course_id = excluded.course_id,
                file_name = excluded.file_name,
                file_path = excluded.file_path,
                sha256_hash = excluded.sha256_hash,
                section_name = COALESCE(excluded.section_name, materials.section_name),
                module_name = COALESCE(excluded.module_name, materials.module_name),
                file_size = COALESCE(excluded.file_size, materials.file_size),
                timemodified = COALESCE(excluded.timemodified, materials.timemodified),
                synced_at = excluded.synced_at,
                is_cached = excluded.is_cached,
                evicted_at = excluded.evicted_at,
                text_content = COALESCE(excluded.text_content, materials.text_content);
            """,
            (
                course_id,
                resource_url,
                file_name,
                file_path,
                content_hash,
                section_name,
                module_name,
                file_size,
                timemodified,
                now_iso,
                is_cached,
                evicted_at,
                text_content,
            ),
        )
        row = conn.execute(
            "SELECT id, section_name, module_name, text_content FROM materials WHERE resource_url = ?;",
            (resource_url,),
        ).fetchone()
        mat_id = int(row["id"]) if row else 0
        if mat_id:
            try:
                conn.execute("DELETE FROM materials_fts WHERE material_id = ?;", (mat_id,))
                conn.execute(
                    """
                    INSERT INTO materials_fts (material_id, course_id, file_name, section_name, module_name, text_content)
                    VALUES (?, ?, ?, ?, ?, ?);
                    """,
                    (
                        mat_id,
                        course_id,
                        file_name,
                        row["section_name"] or "",
                        row["module_name"] or "",
                        row["text_content"] or "",
                    ),
                )
            except sqlite3.OperationalError:
                pass
        conn.commit()
    logger.info(f"Recorded material '{file_name}' for course '{course_id}' (hash: {content_hash[:10]}...)")
    return mat_id


def get_course(course_id: str, db_path: Optional[Path | str] = None) -> Optional[Dict[str, Any]]:
    """Fetch a course by its ID as a dictionary."""
    with get_connection(db_path) as conn:
        cursor = conn.execute("SELECT * FROM courses WHERE id = ?;", (course_id,))
        row = cursor.fetchone()
        return dict(row) if row else None


def get_material_by_url(resource_url: str, db_path: Optional[Path | str] = None) -> Optional[Dict[str, Any]]:
    """Fetch a material record by its resource URL as a dictionary."""
    with get_connection(db_path) as conn:
        cursor = conn.execute("SELECT * FROM materials WHERE resource_url = ?;", (resource_url,))
        row = cursor.fetchone()
        return dict(row) if row else None


def get_material_by_id(material_id: int, db_path: Optional[Path | str] = None) -> Optional[Dict[str, Any]]:
    """Fetch a material record by its integer ID."""
    with get_connection(db_path) as conn:
        cursor = conn.execute("SELECT * FROM materials WHERE id = ?;", (material_id,))
        row = cursor.fetchone()
        return dict(row) if row else None


def list_course_materials(course_id: str, db_path: Optional[Path | str] = None) -> List[Dict[str, Any]]:
    """List all material records for a specific course."""
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT * FROM materials
            WHERE course_id = ?
            ORDER BY COALESCE(section_name, 'General') ASC, file_name ASC;
            """,
            (course_id,),
        ).fetchall()
        return [dict(r) for r in rows]


def create_notification(
    kind: str,
    title: str,
    body: Optional[str] = None,
    course_id: Optional[str] = None,
    resource_url: Optional[str] = None,
    material_id: Optional[int] = None,
    db_path: Optional[Path | str] = None,
) -> int:
    """Persist an in-app notification row and return its ID."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_connection(db_path) as conn:
        cur = conn.execute(
            """
            INSERT INTO notifications (course_id, kind, title, body, resource_url, material_id, created_at, is_read)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0);
            """,
            (course_id, kind, title, body, resource_url, material_id, now_iso),
        )
        conn.commit()
        return int(cur.lastrowid or 0)


def list_notifications(limit: int = 50, db_path: Optional[Path | str] = None) -> List[Dict[str, Any]]:
    """Return recent notifications ordered newest-first."""
    with get_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT * FROM notifications
            ORDER BY id DESC
            LIMIT ?;
            """,
            (limit,),
        ).fetchall()
        return [dict(r) for r in rows]


def mark_notifications_read(notification_id: Optional[int] = None, db_path: Optional[Path | str] = None) -> int:
    """Mark one notification or all notifications as read. Returns count updated."""
    with get_connection(db_path) as conn:
        if notification_id is not None:
            cur = conn.execute("UPDATE notifications SET is_read = 1 WHERE id = ?;", (notification_id,))
        else:
            cur = conn.execute("UPDATE notifications SET is_read = 1 WHERE is_read = 0;")
        conn.commit()
        return int(cur.rowcount or 0)


def has_unread_notification(kind: str, db_path: Optional[Path | str] = None) -> bool:
    """Return True if an unread notification of the given kind already exists."""
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT 1 FROM notifications WHERE kind = ? AND is_read = 0 LIMIT 1;",
            (kind,),
        ).fetchone()
        return row is not None


def get_course_outline_from_materials(
    course_id: str,
    db_path: Optional[Path | str] = None,
) -> str:
    """Build a dynamic section-by-section course outline from synced Moodle materials."""
    rows = list_course_materials(course_id, db_path=db_path)
    if not rows:
        return ""
    sections: Dict[str, List[str]] = {}
    for r in rows:
        sec = (r.get("section_name") or "General").strip() or "General"
        mod = (r.get("module_name") or "").strip()
        fname = (r.get("file_name") or "").strip()
        label = f"{mod} ({fname})" if mod and mod.lower() not in fname.lower() else fname
        if label:
            sections.setdefault(sec, [])
            if label not in sections[sec]:
                sections[sec].append(label)

    lines: List[str] = []
    for sec, items in list(sections.items())[:18]:
        preview = ", ".join(items[:6])
        if len(items) > 6:
            preview += f" (+{len(items) - 6} more)"
        lines.append(f"  • {sec}: {preview}")
    return "\n".join(lines)


def search_material_texts(
    course_ids: List[str],
    query: str,
    limit: int = 5,
    db_path: Optional[Path | str] = None,
) -> List[Dict[str, Any]]:
    """
    Search synced materials across the given course_ids using SQLite FTS5 when available,
    falling back to keyword matching on file_name / section_name / text_content.
    """
    import re as _re

    if not course_ids or not query.strip():
        return []

    stop_words = {
        "what", "which", "about", "course", "chapter", "lecture", "with", "from",
        "that", "this", "have", "your", "does", "when", "where", "explain", "tell",
        "give", "help", "please", "could", "would", "should", "into", "their",
    }
    tokens = [
        tok for tok in _re.findall(r"[a-z0-9]+", query.lower())
        if len(tok) > 2 and tok not in stop_words
    ]
    if not tokens:
        return []

    placeholders = ",".join("?" for _ in course_ids)
    results: List[Dict[str, Any]] = []

    with get_connection(db_path) as conn:
        # 1. Try FTS5 query first
        try:
            fts_query = " OR ".join(f'"{tok}"' for tok in tokens[:8])
            rows = conn.execute(
                f"""
                SELECT
                    m.id,
                    m.course_id,
                    m.file_name,
                    m.file_path,
                    m.section_name,
                    m.module_name,
                    m.text_content,
                    snippet(materials_fts, 5, '', '', ' ... ', 48) AS fts_snippet
                FROM materials_fts
                JOIN materials m ON m.id = materials_fts.material_id
                WHERE m.course_id IN ({placeholders})
                  AND materials_fts MATCH ?
                ORDER BY bm25(materials_fts)
                LIMIT ?;
                """,
                [*course_ids, fts_query, limit],
            ).fetchall()
            for r in rows:
                d = dict(r)
                results.append(d)
            if results:
                return results
        except sqlite3.OperationalError:
            pass

        # 2. Fallback: LIKE search on file_name, section_name, and text_content
        like_clauses = []
        like_params: List[Any] = [*course_ids]
        for tok in tokens[:5]:
            pattern = f"%{tok}%"
            like_clauses.append(
                "(LOWER(file_name) LIKE ? OR LOWER(COALESCE(section_name, '')) LIKE ? OR LOWER(COALESCE(text_content, '')) LIKE ?)"
            )
            like_params.extend([pattern, pattern, pattern])

        where_like = " OR ".join(like_clauses)
        rows = conn.execute(
            f"""
            SELECT id, course_id, file_name, file_path, section_name, module_name, text_content
            FROM materials
            WHERE course_id IN ({placeholders}) AND ({where_like})
            ORDER BY CASE WHEN text_content IS NOT NULL AND text_content != '' THEN 0 ELSE 1 END, id DESC
            LIMIT ?;
            """,
            [*like_params, limit],
        ).fetchall()
        return [dict(r) for r in rows]


if __name__ == "__main__":
    init_db()
