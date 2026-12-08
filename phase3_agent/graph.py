"""
LangGraph Assembly & Workflow Orchestrator (Phase 3: LangGraph Extraction Agent).

Constructs the StateGraph with conditional validation routing, retry logic,
and exports the `run_assignment_extraction_agent` pipeline execution function.
"""

from __future__ import annotations

import logging
from pathlib import Path
import sys
from typing import Optional

# Ensure phase3_agent and root are importable
CURRENT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = CURRENT_DIR.parent
for p in (str(CURRENT_DIR), str(PROJECT_ROOT)):
    if p not in sys.path:
        sys.path.insert(0, p)

from langgraph.graph import END, START, StateGraph

from phase3_agent.nodes import (
    extract_assignment_data,
    persist_to_database,
    validate_and_sanitize,
)
from phase3_agent.state import AgentState

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - [%(levelname)s] - %(message)s"
)
logger = logging.getLogger(__name__)


def should_retry_extraction(state: AgentState) -> str:
    """
    Conditional routing function.
    If validation errors exist and retry limit has not been reached, retry extraction.
    Otherwise, proceed to database persistence.
    """
    has_error = bool(state.get("validation_error"))
    retries = state.get("retry_count", 0)

    if has_error and retries < 2:
        logger.warning(f"Routing to extraction retry (attempt #{retries + 1}). Error: {state.get('validation_error')}")
        return "extract_assignment_data"

    if has_error:
        logger.warning(f"Maximum retry limit reached ({retries}). Proceeding to persist with available data.")

    return "persist_to_database"


def build_assignment_agent():
    """
    Build and compile the LangGraph assignment extraction workflow.

    Workflow Structure:
        [START]
           │
           ▼
    extract_assignment_data
           │
           ▼
    validate_and_sanitize ─────── (has error & retries < 2) ──────┐
           │                                                      │
           ▼ (valid or retries exhausted)                         │
    persist_to_database ◄─────────────────────────────────────────┘
           │
           ▼
         [END]
    """
    builder = StateGraph(AgentState)

    # 1. Register nodes
    builder.add_node("extract_assignment_data", extract_assignment_data)
    builder.add_node("validate_and_sanitize", validate_and_sanitize)
    builder.add_node("persist_to_database", persist_to_database)

    # 2. Add edges
    builder.add_edge(START, "extract_assignment_data")
    builder.add_edge("extract_assignment_data", "validate_and_sanitize")

    builder.add_conditional_edges(
        "validate_and_sanitize",
        should_retry_extraction,
        {
            "extract_assignment_data": "extract_assignment_data",
            "persist_to_database": "persist_to_database",
        },
    )

    builder.add_edge("persist_to_database", END)

    # 3. Compile graph
    compiled_graph = builder.compile()
    logger.info("LangGraph Assignment Extraction Agent compiled successfully.")
    return compiled_graph


# Pre-compiled graph instance for fast re-use
assignment_graph = build_assignment_agent()


def run_assignment_extraction_agent(
    raw_text: str,
    course_id: str,
    file_path: Optional[str] = None,
    db_path: Optional[str] = None,
    model_id: Optional[str] = None,
    is_plan_mode: bool = False,
    mode: str = "extract",
) -> AgentState:
    """
    Execute the LangGraph extraction pipeline end-to-end on course text.

    Args:
        raw_text: Raw text extracted from the course PDF/syllabus (or prompt + context in plan mode).
        course_id: Moodle course code or identifier.
        file_path: Optional path to the source document on disk.
        db_path: Optional path to SQLite database.
        model_id: Optional LLM model identifier requested by the UI.
        is_plan_mode: Whether the user enabled Plan Mode in the UI.
        mode: "extract" for document extraction or "plan" for prompt-based plan synthesis.

    Returns:
        Final AgentState dictionary containing structured extraction and db_record_id.
    """
    initial_state: AgentState = {
        "raw_text": raw_text,
        "course_id": course_id,
        "file_path": file_path,
        "model_id": model_id,
        "is_plan_mode": is_plan_mode,
        "mode": mode,
        "extraction": None,
        "validation_error": None,
        "retry_count": 0,
        "db_record_id": None,
        "db_path": db_path,
    }

    logger.info(
        f"Running assignment extraction pipeline for course '{course_id}' (mode={mode}, model={model_id or 'default'})..."
    )
    final_state: AgentState = assignment_graph.invoke(initial_state)
    logger.info(f"Pipeline finished. Saved as DB record #{final_state.get('db_record_id')}.")
    return final_state
