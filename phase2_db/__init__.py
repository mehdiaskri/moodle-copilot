"""Phase 2: Database Setup & Deduplication Engine package."""

from phase2_db.database import (
    DEFAULT_DB_PATH,
    compute_sha256,
    get_connection,
    get_course,
    get_material_by_url,
    init_db,
    is_material_duplicate,
    record_material,
    toggle_course_monitoring,
    upsert_course,
)

__all__ = [
    "DEFAULT_DB_PATH",
    "compute_sha256",
    "get_connection",
    "get_course",
    "get_material_by_url",
    "init_db",
    "is_material_duplicate",
    "record_material",
    "toggle_course_monitoring",
    "upsert_course",
]
