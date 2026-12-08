"""
Test Runner & Verification Suite for Phase 3: LangGraph Extraction Agent.

Executes:
1. End-to-end extraction on a realistic university coursework document.
2. Pretty-prints extracted metadata, milestones, and rubric breakdown.
3. Asserts and validates the persisted database record in `moodle_copilot.db`.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
import sys

# Ensure UTF-8 output if console supports it
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

# Ensure phase3_agent and root are in path
CURRENT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = CURRENT_DIR.parent
for p in (str(CURRENT_DIR), str(PROJECT_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from graph import run_assignment_extraction_agent
from phase2_db.database import get_connection

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - [%(levelname)s] - %(message)s"
)
logger = logging.getLogger("test_agent")

# Realistic coursework document text simulating a parsed Moodle PDF
SAMPLE_ASSIGNMENT_TEXT = """
Department of Computer Science & Engineering
CS-520: High Performance & Distributed Systems
Semester 1, 2026

Coursework Specification:
Assignment 2 - Distributed Matrix Multiplication Engine with MPI

1. Executive Overview
In this programming assignment, students will design and implement a distributed,
cache-aware Cannon's algorithm for matrix multiplication using MPI (Message Passing Interface)
in C++. You are required to benchmark scaling efficiency across 4, 8, and 16 worker nodes
and compare empirical speedups against the theoretical Roofline model.

2. Important Deadlines & Assessment Weight
- Course Code: CS-520
- Deadline: 2026-11-15T23:59:00+08:00
- Assessment Weight: This assignment accounts for 20.0% of the final course grade.
- Late Penalty: 5% reduction per 24 hours late up to a maximum of 3 days.

3. Submission Requirements
Submissions must be made via the Moodle portal before the deadline.
Allowed File Formats:
- A single compressed archive (.zip or .tar.gz) containing:
  - Source code files (.cpp and .h)
  - A Makefile with targets 'all', 'clean', and 'benchmark'
  - Jupyter Notebook for plotting benchmarking graphs (.ipynb)
  - Final technical report formatted according to IEEE conference standards (.pdf)

4. Grading Rubric (Total: 100 Points)
Criterion 1: Correctness & Verification (30 Points)
- Full implementation of Cannon's distributed multiplication algorithm.
- Matrix dimensions up to 8192x8192 verified against serial BLAS reference with zero precision drift.

Criterion 2: Parallel Speedup & Profiling (40 Points)
- Scalability demonstrated on the university high-performance cluster across 4, 8, and 16 MPI ranks.
- Effective non-blocking MPI communication (MPI_Isend, MPI_Irecv) with computation-communication overlap.

Criterion 3: Technical Report & Analysis (30 Points)
- Comprehensive discussion of cache locality, memory bandwidth bottlenecks, and speedup graphs.
- Clear adherence to IEEE formatting guidelines with reproducible execution scripts.

5. Recommended Milestones
- Milestone 1 (Day 3): Implement serial baseline and set up MPI cluster communication tests.
- Milestone 2 (Day 7): Complete Cannon's cyclic grid shifting algorithm with non-blocking sends.
- Milestone 3 (Day 11): Run performance scaling benchmarks across 16 ranks and collect runtime logs.
- Milestone 4 (Day 14): Finalize technical report, generate roofline plots, and submit archive.
"""


def test_extraction_pipeline():
    """Run the assignment agent extraction test and verify SQLite persistence."""
    print("\n" + "=" * 80)
    print("🚀 Running Phase 3: LangGraph Extraction Agent Verification")
    print("=" * 80)

    course_id = "CS-520"
    file_path = "./downloads/CS520_Assignment2_Specification.pdf"

    # Step 1: Run Agent Pipeline
    print(f"\n[Step 1] Invoking LangGraph agent on sample coursework brief ({course_id})...")
    final_state = run_assignment_extraction_agent(
        raw_text=SAMPLE_ASSIGNMENT_TEXT,
        course_id=course_id,
        file_path=file_path,
    )

    extraction = final_state.get("extraction")
    db_record_id = final_state.get("db_record_id")

    assert extraction is not None, "Extraction result is None!"
    assert db_record_id is not None, "Database record ID was not generated!"
    print(f"  [PASS] Extraction completed and saved to DB with record ID #{db_record_id}.")

    # Step 2: Display Structured Extraction Results
    print("\n" + "=" * 80)
    print("📋 EXTRACTED ASSIGNMENT METADATA")
    print("=" * 80)
    print(f"Title            : {extraction.assignment_title}")
    print(f"Course Code      : {extraction.course_code}")
    print(f"Deadline (ISO)   : {extraction.deadline_iso}")
    print(f"Weightage        : {extraction.weightage_percent}%")
    print(f"Allowed Formats  : {', '.join(extraction.submission_formats)}")
    print(f"Executive Summary: {extraction.summary}")

    print("\n" + "-" * 80)
    print("🎯 EXTRACTED MILESTONES")
    print("-" * 80)
    for idx, ms in enumerate(extraction.milestones, 1):
        print(f"  {idx}. [{ms.title}] (Day {ms.target_offset_days}): {ms.description}")

    print("\n" + "-" * 80)
    print("📊 EXTRACTED GRADING RUBRIC")
    print("-" * 80)
    for idx, rb in enumerate(extraction.rubric, 1):
        print(f"  {idx}. {rb.criterion} ({rb.max_points} pts)")
        print(f"     Description: {rb.description}")

    # Step 3: Assert and verify Database Persistence
    print("\n" + "=" * 80)
    print("[Step 2] Verifying record persistence in SQLite ('moodle_copilot.db')...")
    with get_connection() as conn:
        cursor = conn.execute("SELECT * FROM assignments WHERE id = ?;", (db_record_id,))
        row = cursor.fetchone()

        assert row is not None, f"No assignment found in SQLite with id {db_record_id}"
        row_dict = dict(row)

        print(f"  • DB Record ID     : {row_dict['id']}")
        print(f"  • DB Course ID     : {row_dict['course_id']}")
        print(f"  • DB Title         : {row_dict['title']}")
        print(f"  • DB Deadline      : {row_dict['deadline_iso']}")
        print(f"  • DB Status        : {row_dict['status']}")
        print(f"  • DB Weightage     : {row_dict['weightage_percent']}%")
        print(f"  • DB Formats       : {row_dict['submission_formats']}")

        # Field assertions
        assert row_dict["course_id"] == course_id, "Course ID in DB does not match input!"
        assert row_dict["title"] == extraction.assignment_title, "Title in DB does not match extraction!"
        assert row_dict["deadline_iso"] == extraction.deadline_iso, "Deadline in DB does not match extraction!"
        assert row_dict["weightage_percent"] == extraction.weightage_percent, "Weightage mismatch in DB!"

        # JSON deserialization assertion
        saved_rubric = json.loads(row_dict["rubric_json"])
        saved_milestones = json.loads(row_dict["milestones_json"])
        assert len(saved_rubric) == len(extraction.rubric), "Rubric items count mismatch!"
        assert len(saved_milestones) == len(extraction.milestones), "Milestones count mismatch!"

        print("  [PASS] All SQLite database assertions verified successfully.")

    print("\n" + "=" * 80)
    print("🎉 ALL PHASE 3 AGENT TESTS PASSED SUCCESSFULLY!")
    print("=" * 80 + "\n")


if __name__ == "__main__":
    test_extraction_pipeline()
