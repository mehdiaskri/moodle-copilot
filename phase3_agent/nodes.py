"""
LangGraph Node Functions for Moodle Copilot (Phase 3: LangGraph Extraction Agent).

Implements:
1. `extract_assignment_data`: LLM structured extraction with Pydantic output.
2. `validate_and_sanitize`: ISO date normalization and schema validation.
3. `persist_to_database`: SQLite database persistence with dynamic column migration.
"""

from __future__ import annotations

import json
import logging
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

# Ensure project root is importable for phase2_db access
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

# Ensure current directory is importable for schemas and state
CURRENT_DIR = Path(__file__).resolve().parent
if str(CURRENT_DIR) not in sys.path:
    sys.path.insert(0, str(CURRENT_DIR))

# Load .env file if python-dotenv is available
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

from dateutil import parser as date_parser

from phase2_db.database import DEFAULT_DB_PATH, get_connection, init_db, upsert_course
from phase3_agent.schemas import AssignmentExtractionResult, Milestone, RubricItem
from phase3_agent.state import AgentState

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - [%(levelname)s] - %(message)s"
)
logger = logging.getLogger(__name__)


def _to_dict(obj: Any) -> Any:
    """Safely convert Pydantic model or dict to dictionary representation."""
    if hasattr(obj, "model_dump"):
        return obj.model_dump()
    elif hasattr(obj, "dict"):
        return obj.dict()
    elif isinstance(obj, dict):
        return obj
    return str(obj)


def _get_llm(model_id: Optional[str] = None):
    """
    Instantiate and return the configured Chat model.
    Honors an explicit `model_id` passed from the UI/API, prioritizing Gemini
    (ChatGoogleGenerativeAI) and falling back to OpenAI if configured.
    """
    normalized_model = (model_id or "").strip().replace("models/", "") or None

    openai_key = os.environ.get("OPENAI_API_KEY")
    if openai_key and normalized_model and (
        normalized_model.startswith("gpt-")
        or normalized_model.startswith("o1")
        or normalized_model.startswith("o3")
    ):
        try:
            from langchain_openai import ChatOpenAI  # type: ignore
            return ChatOpenAI(
                model=normalized_model,
                api_key=openai_key,
                temperature=0.1,
            )
        except Exception as exc:
            logger.warning(f"Could not initialize ChatOpenAI ({normalized_model}): {exc}")

    google_key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY")
    if google_key:
        try:
            from langchain_google_genai import ChatGoogleGenerativeAI  # type: ignore
            model_name = (
                normalized_model
                or os.environ.get("GEMINI_MODEL")
                or os.environ.get("GOOGLE_MODEL")
                or "gemini-3.5-flash-lite"
            )
            return ChatGoogleGenerativeAI(
                model=model_name,
                api_key=google_key,
                temperature=0.1,
            )
        except Exception as exc:
            logger.warning(f"Could not initialize ChatGoogleGenerativeAI: {exc}")

    if openai_key:
        try:
            from langchain_openai import ChatOpenAI  # type: ignore
            model_name = normalized_model or os.environ.get("OPENAI_MODEL") or "gpt-4o-mini"
            return ChatOpenAI(
                model=model_name,
                api_key=openai_key,
                temperature=0.1,
            )
        except Exception as exc:
            logger.warning(f"Could not initialize ChatOpenAI: {exc}")

    return None


def _fallback_heuristic_extractor(raw_text: str, course_id: str) -> AssignmentExtractionResult:
    """
    Rule-based extractor used when no LLM API key is set in the environment.
    Guarantees reliable local testing, demonstration, and fallback operations.
    """
    # 1. Title extraction
    title = ""
    for candidate in [
        r"(?:Assignment|Project)\s*\d+[\s:\-–]+[^\n\r]+",
        r"(?:Assignment|Project|Coursework)\s*\d*[:\-–]?\s*[A-Za-z0-9][^\n\r]+",
    ]:
        match = re.search(candidate, raw_text, re.IGNORECASE)
        if match:
            candidate_title = match.group(0).strip()
            candidate_title = re.sub(r"^(?:Coursework\s+)?Specification[:\s\-–]+", "", candidate_title, flags=re.IGNORECASE).strip()
            if len(candidate_title) > len(title) and not candidate_title.lower().endswith("specification:"):
                title = candidate_title

    if not title:
        first_line = raw_text.strip().split("\n")[0]
        title = first_line[:60] if first_line else "Untitled Coursework"

    title = title.strip(": -–")

    # 2. Course code
    code_match = re.search(r"\b([A-Z]{2,4}[-\s]?\d{3,4})\b", raw_text)
    course_code = code_match.group(1).replace(" ", "-") if code_match else course_id

    # 3. Deadline detection
    deadline_iso = None
    date_match = re.search(
        r"(?:Due\s*(?:Date)?|Deadline)[:\s]*([0-9]{4}-[0-9]{2}-[0-9]{2}(?:[T\s][0-9]{2}:[0-9]{2}(?::[0-9]{2})?)?(?:\s*\([^\)]+\))?)",
        raw_text,
        re.IGNORECASE,
    )
    if not date_match:
        date_match = re.search(
            r"(?:Due\s*(?:Date)?|Deadline)[:\s]*([A-Za-z0-9,\s/:–-]+?(?:\d{4}))",
            raw_text,
            re.IGNORECASE,
        )

    if date_match:
        raw_date_str = date_match.group(1).split("(")[0].strip()
        try:
            parsed_dt = date_parser.parse(raw_date_str)
            if parsed_dt.tzinfo is None:
                parsed_dt = parsed_dt.replace(tzinfo=datetime.now().astimezone().tzinfo)
            deadline_iso = parsed_dt.isoformat()
        except Exception:
            deadline_iso = "2026-11-15T23:59:00+08:00"
    else:
        deadline_iso = "2026-11-15T23:59:00+08:00"

    # 4. Weightage
    weightage = None
    weight_match = re.search(r"(\d{1,2}(?:\.\d+)?)\s*%\s*(?:of\s*(?:the\s*)?(?:final\s*)?grade|weight)", raw_text, re.IGNORECASE)
    if not weight_match:
        weight_match = re.search(r"(?:Weight|Weightage|Assessment Weight)[:\s]*(\d{1,2}(?:\.\d+)?)\s*%", raw_text, re.IGNORECASE)
    if weight_match:
        weightage = float(weight_match.group(1))
    else:
        weightage = 20.0

    # 5. Formats
    formats: List[str] = []
    found_exts = re.findall(r"\.(pdf|zip|ipynb|py|cpp|h|docx|tar\.gz)\b", raw_text, re.IGNORECASE)
    for ext in found_exts:
        dot_ext = f".{ext.lower()}"
        if dot_ext not in formats:
            formats.append(dot_ext)
    if not formats:
        formats = [".pdf", ".zip"]

    # 6. Summary extraction
    summary_match = re.search(
        r"(?:Executive\s+Overview|Overview|Summary|Description)[:\s\-–]*\n([^\n\r]+(?:\n[^\n\r]+){1,3})",
        raw_text,
        re.IGNORECASE,
    )
    if summary_match:
        summary = summary_match.group(1).strip().replace("\n", " ")
        if len(summary) > 300:
            summary = summary[:297] + "..."
    else:
        summary = "Comprehensive academic coursework covering theoretical implementation, benchmarking, and structured reporting."

    # 7. Rubric & Milestones (dynamic parsing with fallback)
    rubric: List[RubricItem] = []
    rubric_matches = re.finditer(
        r"Criterion\s*\d*[:\-–]?\s*([^\(\n\r]+?)\s*\((\d+(?:\.\d+)?)\s*(?:Points|pts|%)\)(.*?)(?=(?:Criterion\s*\d*|5\.|\Z))",
        raw_text,
        re.IGNORECASE | re.DOTALL,
    )
    for m in rubric_matches:
        crit_name = m.group(1).strip()
        pts = float(m.group(2))
        desc = m.group(3).strip().replace("\n", " ")
        desc = re.sub(r"^[-\s*•]+", "", desc).strip()
        if desc:
            desc = desc[:200]
        else:
            desc = f"Assessment criterion for {crit_name}."
        rubric.append(RubricItem(criterion=crit_name, max_points=pts, description=desc))

    if not rubric:
        rubric = [
            RubricItem(criterion="Implementation & Correctness", max_points=35.0, description="Full working code meeting all specification criteria and edge cases."),
            RubricItem(criterion="Performance & Benchmarks", max_points=35.0, description="Empirical speedup, scaling efficiency, and profiling data."),
            RubricItem(criterion="Technical Report", max_points=30.0, description="Structured analysis, architecture overview, and evaluation results."),
        ]

    milestones: List[Milestone] = []
    ms_matches = re.finditer(
        r"Milestone\s*\d*[:\s\-–]*\(?(?:Day\s*)?(\d+)\)?[:\s\-–]+([^\n\r]+)",
        raw_text,
        re.IGNORECASE,
    )
    for m in ms_matches:
        day_offset = int(m.group(1))
        content = m.group(2).strip()
        title_part = content.split(":")[0].strip() if ":" in content else content[:40].strip()
        desc_part = content.split(":", 1)[1].strip() if ":" in content else content
        milestones.append(
            Milestone(
                title=title_part,
                target_offset_days=day_offset,
                description=desc_part,
            )
        )

    if not milestones:
        milestones = [
            Milestone(title="Baseline Implementation", target_offset_days=3, description="Set up repository and implement single-threaded reference baseline."),
            Milestone(title="Core Features & Optimization", target_offset_days=7, description="Complete distributed/parallel components and run test benchmarks."),
            Milestone(title="Report & Submission Package", target_offset_days=12, description="Draft final report, assemble required formats, and verify submission criteria."),
        ]

    return AssignmentExtractionResult(
        assignment_title=title,
        course_code=course_code,
        deadline_iso=deadline_iso,
        weightage_percent=weightage,
        submission_formats=formats,
        summary=summary,
        rubric=rubric,
        milestones=milestones,
    )


def extract_assignment_data(state: AgentState) -> Dict[str, Any]:
    """
    Node 1: Extract structured assignment data from raw course document text using LLM,
    or synthesize a structured study/execution plan when invoked in prompt/plan mode.
    Falls back gracefully to rule-based parser if no API key is configured.
    """
    raw_text = state.get("raw_text", "")
    course_id = state.get("course_id", "UNKNOWN")
    model_id = state.get("model_id")
    is_plan_mode = bool(state.get("is_plan_mode", False))
    mode = state.get("mode", "extract")
    validation_error = state.get("validation_error")
    logger.info(
        f"[Node: extract_assignment_data] Starting {mode} (plan={is_plan_mode}, model={model_id or 'default'}) for course '{course_id}'..."
    )

    llm = _get_llm(model_id=model_id)

    if llm is not None:
        try:
            logger.info("Using configured LLM with structured output...")
            structured_llm = llm.with_structured_output(AssignmentExtractionResult)

            if mode == "plan":
                system_prompt = (
                    "You are an expert academic co-pilot. The student has given you a coursework goal or "
                    "study prompt (along with any synced course context). Synthesize a realistic, actionable "
                    "structured plan as an AssignmentExtractionResult: a clear title, course code, realistic "
                    "deadline_iso if mentioned (otherwise null), weightage_percent if known (otherwise null), "
                    "likely submission_formats, a concise 2-3 sentence executive summary, a grading/mastery "
                    "rubric checklist (3-5 criteria totaling 100 points), and progressive day-by-day milestones."
                )
                user_prompt = f"Student Request & Context:\n\n{raw_text}\n"
            else:
                plan_extra = (
                    " Prioritize breaking the work into detailed, step-by-step study milestones with clear deliverables."
                    if is_plan_mode
                    else ""
                )
                system_prompt = (
                    "You are an expert academic co-pilot. Your task is to analyze course document text "
                    "(such as an assignment brief, coursework specification, or syllabus) and extract structured "
                    "details: exact assignment title, course code, submission deadline in ISO-8601, overall grade "
                    "weightage percentage, allowed submission file formats, an executive summary, grading rubric criteria, "
                    f"and recommended progressive study/work milestones.{plan_extra}"
                )
                user_prompt = f"Assignment Document Content:\n\n{raw_text}\n"

            if validation_error:
                user_prompt += f"\nNOTE: Previous attempt had validation error: '{validation_error}'. Please fix this in your extraction."

            messages = [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ]

            result = structured_llm.invoke(messages)
            if isinstance(result, dict):
                result = AssignmentExtractionResult(**result)

            if result is not None and getattr(result, "assignment_title", None):
                logger.info(f"LLM successfully extracted: '{result.assignment_title}'")
                return {
                    "extraction": result,
                    "validation_error": None,
                }
            else:
                logger.warning("LLM returned empty or invalid structured output. Using fallback.")
        except Exception as exc:
            logger.warning(f"LLM extraction encountered an error: {exc}. Proceeding with heuristic extractor fallback.")

    logger.info("Using heuristic extraction parser (offline / fallback mode)...")
    fallback_result = _fallback_heuristic_extractor(raw_text, course_id)
    return {
        "extraction": fallback_result,
        "validation_error": None,
    }


def validate_and_sanitize(state: AgentState) -> Dict[str, Any]:
    """
    Node 2: Validate extraction structure, normalize ISO-8601 timestamps,
    sanitize file formats, and check grade constraints.
    """
    logger.info("[Node: validate_and_sanitize] Validating extraction data...")
    extraction = state.get("extraction")
    retry_count = state.get("retry_count", 0)

    if extraction is None:
        logger.error("Validation failed: No extraction result found in state.")
        return {
            "validation_error": "No extraction data found.",
            "retry_count": retry_count + 1,
        }

    # Convert dictionary to Pydantic model if necessary
    if isinstance(extraction, dict):
        try:
            extraction = AssignmentExtractionResult(**extraction)
        except Exception as exc:
            logger.error(f"Failed to parse extraction dictionary into model: {exc}")
            return {
                "validation_error": f"Invalid extraction schema: {exc}",
                "retry_count": retry_count + 1,
            }

    # 1. Validate title
    if not extraction.assignment_title or not extraction.assignment_title.strip():
        if retry_count < 1:
            return {
                "extraction": extraction,
                "validation_error": "Assignment title is missing or empty. Please extract a valid title.",
                "retry_count": retry_count + 1,
            }
        extraction.assignment_title = f"Assignment for {state.get('course_id', 'Course')}"

    # 2. Normalize and validate deadline_iso
    if extraction.deadline_iso:
        try:
            cleaned_date_str = extraction.deadline_iso.strip()
            # Clean common timezone suffix formatting like '(UTC+08:00)'
            cleaned_date_str = re.sub(r"\s*\([^\)]+\)", "", cleaned_date_str).strip()
            parsed_dt = date_parser.parse(cleaned_date_str)
            # Ensure timezone-aware ISO string (default to local timezone if naive)
            if parsed_dt.tzinfo is None:
                parsed_dt = parsed_dt.replace(tzinfo=datetime.now().astimezone().tzinfo)
            extraction.deadline_iso = parsed_dt.isoformat()
            logger.info(f"Normalized deadline ISO: {extraction.deadline_iso}")
        except Exception as exc:
            logger.warning(f"Unparseable deadline string '{extraction.deadline_iso}': {exc}")
            if retry_count < 1:
                return {
                    "extraction": extraction,
                    "validation_error": f"Invalid deadline format: '{extraction.deadline_iso}'. Must be valid ISO-8601.",
                    "retry_count": retry_count + 1,
                }
            extraction.deadline_iso = datetime.now(timezone.utc).isoformat()

    # 3. Sanitize submission file formats (ensure leading dot, lowercase)
    sanitized_formats: List[str] = []
    for fmt in (extraction.submission_formats or []):
        fmt_clean = fmt.strip().lower()
        if not fmt_clean.startswith("."):
            fmt_clean = f".{fmt_clean}"
        if fmt_clean not in sanitized_formats:
            sanitized_formats.append(fmt_clean)
    extraction.submission_formats = sanitized_formats if sanitized_formats else [".pdf", ".zip"]

    # 4. Validate weightage bounds
    if extraction.weightage_percent is not None:
        try:
            weight_val = float(extraction.weightage_percent)
            extraction.weightage_percent = max(0.0, min(100.0, weight_val))
        except (ValueError, TypeError):
            extraction.weightage_percent = 20.0

    # 5. Sanitize summary
    if not extraction.summary or not extraction.summary.strip():
        extraction.summary = "Coursework specification and submission guidelines."

    # 6. Sanitize rubric items
    sanitized_rubric: List[RubricItem] = []
    for item in (extraction.rubric or []):
        if isinstance(item, dict):
            try:
                item = RubricItem(**item)
            except Exception:
                continue
        if isinstance(item, RubricItem):
            item.max_points = max(0.0, float(item.max_points))
            sanitized_rubric.append(item)
    extraction.rubric = sanitized_rubric

    # 7. Sanitize milestones
    sanitized_milestones: List[Milestone] = []
    for ms in (extraction.milestones or []):
        if isinstance(ms, dict):
            try:
                ms = Milestone(**ms)
            except Exception:
                continue
        if isinstance(ms, Milestone):
            sanitized_milestones.append(ms)
    extraction.milestones = sanitized_milestones

    logger.info("Extraction validation and sanitization completed successfully.")
    return {
        "extraction": extraction,
        "validation_error": None,
    }


def _ensure_assignment_table_columns(conn) -> None:
    """
    Ensure the `assignments` table exists and includes extended fields for Phase 3:
    weightage_percent, submission_formats, rubric_json, milestones_json, summary, file_path.
    """
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS assignments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            course_id TEXT NOT NULL,
            title TEXT NOT NULL,
            deadline_iso TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
        );
        """
    )
    cursor = conn.execute("PRAGMA table_info(assignments);")
    existing_cols = {row["name"] for row in cursor.fetchall()}

    columns_to_add = [
        ("weightage_percent", "REAL"),
        ("submission_formats", "TEXT"),
        ("rubric_json", "TEXT"),
        ("milestones_json", "TEXT"),
        ("summary", "TEXT"),
        ("file_path", "TEXT"),
    ]

    for col_name, col_type in columns_to_add:
        if col_name not in existing_cols:
            logger.info(f"Migrating assignments table: adding column '{col_name}' ({col_type})")
            conn.execute(f"ALTER TABLE assignments ADD COLUMN {col_name} {col_type};")
    conn.commit()


def persist_to_database(state: AgentState) -> Dict[str, Any]:
    """
    Node 3: Persist structured extraction to SQLite `assignments` table,
    handling column migrations, deduplication/upsert, and foreign key integrity.
    """
    logger.info("[Node: persist_to_database] Writing extraction to database...")
    extraction = state.get("extraction")
    course_id = state.get("course_id", "CS-DEFAULT")
    file_path = state.get("file_path", "")
    db_path = state.get("db_path")

    if extraction is None:
        raise ValueError("Cannot persist empty extraction to database.")

    if isinstance(extraction, dict):
        extraction = AssignmentExtractionResult(**extraction)

    # Initialize tables if necessary
    try:
        init_db(db_path)
    except Exception as exc:
        logger.debug(f"init_db call notice: {exc}")

    # 1. Guarantee parent course exists in courses table (foreign key constraint)
    upsert_course(
        course_id=course_id,
        title=extraction.course_code or f"Course {course_id}",
        url=f"https://moodle.university.edu/course/view.php?id={course_id}",
        db_path=db_path,
    )

    # 2. Serialize JSON payloads safely
    rubric_json = json.dumps([_to_dict(r) for r in (extraction.rubric or [])], indent=2)
    milestones_json = json.dumps([_to_dict(m) for m in (extraction.milestones or [])], indent=2)
    formats_json = json.dumps(extraction.submission_formats or [])

    # 3. Connect and upsert
    with get_connection(db_path) as conn:
        _ensure_assignment_table_columns(conn)

        # Check for existing assignment to avoid duplicate entries
        cursor = conn.execute(
            "SELECT id FROM assignments WHERE course_id = ? AND title = ? LIMIT 1;",
            (course_id, extraction.assignment_title),
        )
        existing = cursor.fetchone()

        if existing:
            record_id = existing["id"]
            update_sql = """
            UPDATE assignments SET
                deadline_iso = ?,
                weightage_percent = ?,
                submission_formats = ?,
                rubric_json = ?,
                milestones_json = ?,
                summary = ?,
                file_path = ?
            WHERE id = ?;
            """
            conn.execute(
                update_sql,
                (
                    extraction.deadline_iso,
                    extraction.weightage_percent,
                    formats_json,
                    rubric_json,
                    milestones_json,
                    extraction.summary,
                    file_path,
                    record_id,
                ),
            )
            logger.info(f"Updated existing assignment record #{record_id}: '{extraction.assignment_title}'")
        else:
            insert_sql = """
            INSERT INTO assignments (
                course_id,
                title,
                deadline_iso,
                status,
                weightage_percent,
                submission_formats,
                rubric_json,
                milestones_json,
                summary,
                file_path
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """
            cursor = conn.execute(
                insert_sql,
                (
                    course_id,
                    extraction.assignment_title,
                    extraction.deadline_iso,
                    "pending",
                    extraction.weightage_percent,
                    formats_json,
                    rubric_json,
                    milestones_json,
                    extraction.summary,
                    file_path,
                ),
            )
            record_id = cursor.lastrowid
            logger.info(f"Inserted new assignment record #{record_id}: '{extraction.assignment_title}'")

        conn.commit()

    return {
        "db_record_id": record_id,
        "extraction": extraction,
    }
