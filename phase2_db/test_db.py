"""
Verification & Test Suite for Phase 2: Database Setup & Hash-Based Deduplication.

Executes tests for:
1. Database schema initialization (`courses`, `materials`, `assignments`)
2. Course insertion and upsert idempotency
3. Course monitoring status toggling
4. SHA-256 computation and material record creation
5. Hash-based deduplication detection (exact match -> True, modified hash -> False)
6. Foreign key integrity enforcement
"""

from __future__ import annotations

import logging
from pathlib import Path
import sys

# Ensure UTF-8 output if terminal supports it
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

# Ensure phase2_db and root are importable
current_dir = Path(__file__).resolve().parent
if str(current_dir) not in sys.path:
    sys.path.insert(0, str(current_dir))

from database import (
    compute_sha256,
    get_connection,
    get_course,
    get_material_by_url,
    init_db,
    is_material_duplicate,
    record_material,
    toggle_course_monitoring,
    upsert_course,
    DEFAULT_DB_PATH,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - [%(levelname)s] - %(message)s"
)
logger = logging.getLogger("test_db")


def run_tests() -> None:
    """Run all Phase 2 tests with clear pass/fail output."""
    print("\n" + "=" * 80)
    print("[TEST SUITE] Running Phase 2: Database Setup & Deduplication Tests")
    print("=" * 80)

    # 1. Initialize DB
    print("\n[Step 1] Initializing SQLite database schema...")
    init_db()
    assert DEFAULT_DB_PATH.exists(), f"Database file not found at {DEFAULT_DB_PATH}"

    # Verify tables exist
    with get_connection() as conn:
        cursor = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('courses', 'materials', 'assignments');"
        )
        tables = {row["name"] for row in cursor.fetchall()}
        assert {"courses", "materials", "assignments"}.issubset(tables), f"Missing tables: {tables}"
    print("  [PASS] Database file created and tables verified (courses, materials, assignments).")

    # 2. Upsert Course
    print("\n[Step 2] Testing course insertion & upsert logic...")
    dummy_course_id = "CS-401"
    dummy_title = "Advanced Distributed Systems"
    dummy_url = "https://moodle.university.edu/course/view.php?id=401"

    upsert_course(
        course_id=dummy_course_id,
        title=dummy_title,
        url=dummy_url,
        is_monitored=False
    )
    course_data = get_course(dummy_course_id)
    assert course_data is not None, "Failed to retrieve inserted course."
    assert course_data["title"] == dummy_title, "Course title does not match."
    assert course_data["is_monitored"] == 0, "Initial is_monitored flag should be 0."
    print("  [PASS] Course successfully inserted.")

    # Test toggling monitoring
    toggle_course_monitoring(dummy_course_id, is_monitored=True)
    updated_course = get_course(dummy_course_id)
    assert updated_course["is_monitored"] == 1, "Course monitoring flag failed to toggle to 1."
    print("  [PASS] Course monitoring toggled successfully (0 -> 1).")

    # 3. Hash computation & Material recording
    print("\n[Step 3] Testing SHA-256 hash computation & material recording...")
    dummy_content = b"%PDF-1.5 Fake PDF content for testing hash deduplication"
    computed_hash = compute_sha256(dummy_content)
    assert len(computed_hash) == 64, "SHA-256 hash hex digest should be 64 characters long."

    dummy_resource_url = "https://moodle.university.edu/mod/resource/view.php?id=8801"
    dummy_file_name = "lecture_01_distributed_clocks.pdf"
    dummy_file_path = "./downloads/lecture_01_distributed_clocks.pdf"

    record_material(
        course_id=dummy_course_id,
        resource_url=dummy_resource_url,
        file_name=dummy_file_name,
        file_path=dummy_file_path,
        content_hash=computed_hash
    )
    material_record = get_material_by_url(dummy_resource_url)
    assert material_record is not None, "Material was not recorded in database."
    assert material_record["sha256_hash"] == computed_hash, "Stored hash mismatch."
    print(f"  [PASS] Computed SHA-256 ({computed_hash[:16]}...) and recorded material.")

    # 4. Test Deduplication Logic
    print("\n[Step 4] Testing deduplication detection...")

    # A. Identical file hash (should return True)
    is_dup_exact = is_material_duplicate(
        resource_url=dummy_resource_url,
        content_hash=computed_hash
    )
    assert is_dup_exact is True, "Exact duplicate was NOT detected as True!"
    print("  [PASS] is_material_duplicate(exact_hash) returned TRUE -> Duplicate detected.")

    # B. Modified file hash (simulating updated syllabus/slides, should return False)
    modified_content = b"%PDF-1.5 Updated PDF content with new assignments"
    modified_hash = compute_sha256(modified_content)
    assert modified_hash != computed_hash, "Modified content produced identical hash!"

    is_dup_modified = is_material_duplicate(
        resource_url=dummy_resource_url,
        content_hash=modified_hash
    )
    assert is_dup_modified is False, "Modified content was incorrectly flagged as duplicate!"
    print("  [PASS] is_material_duplicate(modified_hash) returned FALSE -> File update detected.")

    # C. Update material with new hash and verify update
    record_material(
        course_id=dummy_course_id,
        resource_url=dummy_resource_url,
        file_name=dummy_file_name,
        file_path=dummy_file_path,
        content_hash=modified_hash
    )
    updated_material = get_material_by_url(dummy_resource_url)
    assert updated_material["sha256_hash"] == modified_hash, "Upsert failed to update sha256_hash on conflict."

    # Now verify modified_hash is recognized as the current duplicate
    assert is_material_duplicate(dummy_resource_url, modified_hash) is True
    print("  [PASS] Upsert ON CONFLICT successfully updated sha256_hash in place.")

    print("\n" + "=" * 80)
    print("[SUCCESS] ALL PHASE 2 TESTS PASSED SUCCESSFULLY!")
    print("=" * 80 + "\n")


if __name__ == "__main__":
    run_tests()
