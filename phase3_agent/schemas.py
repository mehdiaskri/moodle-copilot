"""
Pydantic Schemas for Moodle Copilot (Phase 3: LangGraph Extraction Agent).

Defines structured data models for assignment briefs, deadlines,
rubrics, and recommended study/submission milestones.
"""

from __future__ import annotations

from typing import List, Optional
from pydantic import BaseModel, Field


class RubricItem(BaseModel):
    """Grading rubric criterion breakdown."""

    criterion: str = Field(
        ...,
        description="Name or category of the grading criterion (e.g., 'Model Performance & Cross-Validation')",
    )
    max_points: float = Field(
        ...,
        description="Maximum points or percentage allocated for this criterion",
    )
    description: str = Field(
        ...,
        description="Detailed description of what is expected for full marks",
    )


class Milestone(BaseModel):
    """Recommended progressive milestone for timely assignment completion."""

    title: str = Field(
        ...,
        description="Actionable milestone title (e.g., 'Complete Data Preprocessing & Baseline')",
    )
    target_offset_days: int = Field(
        ...,
        description="Suggested offset in days relative to announcement or due date",
    )
    description: str = Field(
        ...,
        description="Actionable goal or checklist to complete for this milestone",
    )


class AssignmentExtractionResult(BaseModel):
    """Structured extraction of an academic assignment or coursework brief."""

    assignment_title: str = Field(
        ...,
        description="Formal title of the assignment (e.g., 'Project 1: Distributed Hash Table')",
    )
    course_code: Optional[str] = Field(
        default=None,
        description="Course or module code (e.g., 'CS-401' or 'CS101')",
    )
    deadline_iso: Optional[str] = Field(
        default=None,
        description="Final submission deadline in ISO-8601 string format (e.g., '2026-10-24T23:59:00+08:00')",
    )
    weightage_percent: Optional[float] = Field(
        default=None,
        description="Overall grade weightage percentage (e.g., 15.0 for 15%)",
    )
    submission_formats: List[str] = Field(
        default_factory=list,
        description="Allowed or required submission file extensions (e.g., ['.pdf', '.ipynb', '.zip'])",
    )
    summary: str = Field(
        ...,
        description="2-3 sentence executive summary of the assignment expectations and goals",
    )
    rubric: List[RubricItem] = Field(
        default_factory=list,
        description="Granular grading rubric breakdown",
    )
    milestones: List[Milestone] = Field(
        default_factory=list,
        description="Recommended progressive milestones leading up to the final deadline",
    )
