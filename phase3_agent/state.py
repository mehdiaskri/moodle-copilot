"""
AgentState definition for Moodle Copilot (Phase 3: LangGraph Extraction Agent).

Defines the TypedDict state passed between the extraction, validation,
and database persistence nodes.
"""

from __future__ import annotations

from typing import Optional, TypedDict

from phase3_agent.schemas import AssignmentExtractionResult


class AgentState(TypedDict, total=False):
    """State schema for the LangGraph assignment extraction pipeline."""

    raw_text: str
    course_id: str
    file_path: Optional[str]
    model_id: Optional[str]
    is_plan_mode: bool
    mode: str  # "extract" (document extraction) or "plan" (prompt synthesis)
    extraction: Optional[AssignmentExtractionResult]
    validation_error: Optional[str]
    retry_count: int
    db_record_id: Optional[int]
    db_path: Optional[str]
