"""
Pydantic data models for the optional XMUM Student Portal module.
"""

from __future__ import annotations

from typing import List, Optional
from pydantic import BaseModel, Field


class TimetableSlot(BaseModel):
    id: Optional[int] = None
    course_code: str
    course_name: str
    day_of_week: int = Field(..., ge=0, le=6, description="0=Mon, 1=Tue, ..., 6=Sun")
    start_time: str = Field(..., description="24h HH:MM, e.g. '09:00'")
    end_time: str = Field(..., description="24h HH:MM, e.g. '11:00'")
    venue: str = ""
    lecturer: str = ""
    class_type: str = "Lecture"  # Lecture / Tutorial / Lab


class FinalExam(BaseModel):
    id: Optional[int] = None
    course_code: str
    course_name: str
    exam_date: str = Field(..., description="ISO date YYYY-MM-DD")
    start_time: str = Field(..., description="24h HH:MM")
    end_time: str = Field(..., description="24h HH:MM")
    venue: str = ""
    seat_number: str = ""


class GpaSummary(BaseModel):
    current_cgpa: float = Field(0.0, ge=0.0, le=4.0)
    earned_credits: float = Field(0.0, ge=0.0)
    latest_gpa: Optional[float] = Field(None, ge=0.0, le=4.0)
    semester_label: str = ""
    updated_at: Optional[str] = None


class PlannedCourseGrade(BaseModel):
    course_code: str
    course_name: str = ""
    credits: float = Field(..., gt=0.0)
    expected_grade: str = Field(..., description="Letter grade, e.g. 'A', 'A-', 'B+'")


class GpaForecastRequest(BaseModel):
    current_cgpa: Optional[float] = Field(
        None, ge=0.0, le=4.0, description="Defaults to stored CGPA if omitted"
    )
    earned_credits: Optional[float] = Field(
        None, ge=0.0, description="Defaults to stored earned credits if omitted"
    )
    planned_courses: List[PlannedCourseGrade] = Field(default_factory=list)


class GpaForecastResponse(BaseModel):
    baseline_cgpa: float
    baseline_credits: float
    planned_credits: float
    projected_semester_gpa: float
    projected_cgpa: float
    total_credits_after: float
    cgpa_delta: float


class EvaluationStatus(BaseModel):
    is_available: bool = False
    pending_count: int = 0
    message: str = "No active lecturer evaluation window detected."
    portal_url: str = "https://ac.xmu.edu.my/student/index.php?c=Default&a=inf"
    checked_at: Optional[str] = None


class UpcomingNotification(BaseModel):
    kind: str  # "lecture" | "final" | "evaluation"
    title: str
    body: str
    starts_at: Optional[str] = None
    urgency: str = "info"  # "info" | "soon" | "urgent"


class PortalSnapshot(BaseModel):
    enabled: bool = True
    last_synced_at: Optional[str] = None
    timetable: List[TimetableSlot] = Field(default_factory=list)
    finals: List[FinalExam] = Field(default_factory=list)
    gpa: GpaSummary = Field(default_factory=GpaSummary)
    course_credits: List[PlannedCourseGrade] = Field(default_factory=list)
    evaluation: EvaluationStatus = Field(default_factory=EvaluationStatus)
