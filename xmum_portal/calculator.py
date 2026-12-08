"""
Future GPA / CGPA calculator, upcoming lecture/final/evaluation notification builder,
and `.ics` calendar exporter for the optional XMUM Student Portal module.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import List, Optional

from .config import XMUM_GRADE_POINTS
from .models import (
    EvaluationStatus,
    FinalExam,
    GpaForecastRequest,
    GpaForecastResponse,
    GpaSummary,
    TimetableSlot,
    UpcomingNotification,
)


def calculate_gpa_forecast(
    req: GpaForecastRequest,
    stored_gpa: Optional[GpaSummary] = None,
) -> GpaForecastResponse:
    """Compute projected semester GPA and new cumulative CGPA."""
    baseline_cgpa = (
        req.current_cgpa
        if req.current_cgpa is not None
        else (stored_gpa.current_cgpa if stored_gpa else 0.0)
    )
    baseline_credits = (
        req.earned_credits
        if req.earned_credits is not None
        else (stored_gpa.earned_credits if stored_gpa else 0.0)
    )

    planned_credits = 0.0
    planned_quality_points = 0.0

    for course in req.planned_courses:
        grade_key = course.expected_grade.strip().upper()
        if grade_key not in XMUM_GRADE_POINTS:
            valid = ", ".join(XMUM_GRADE_POINTS.keys())
            raise ValueError(f"Unsupported grade '{course.expected_grade}'. Valid: {valid}")
        gp = XMUM_GRADE_POINTS[grade_key]
        planned_credits += course.credits
        planned_quality_points += gp * course.credits

    projected_semester_gpa = (
        round(planned_quality_points / planned_credits, 4) if planned_credits > 0 else 0.0
    )

    total_credits_after = baseline_credits + planned_credits
    total_quality_points = (baseline_cgpa * baseline_credits) + planned_quality_points
    projected_cgpa = (
        round(total_quality_points / total_credits_after, 4)
        if total_credits_after > 0
        else 0.0
    )
    cgpa_delta = round(projected_cgpa - baseline_cgpa, 4)

    return GpaForecastResponse(
        baseline_cgpa=round(baseline_cgpa, 4),
        baseline_credits=round(baseline_credits, 2),
        planned_credits=round(planned_credits, 2),
        projected_semester_gpa=projected_semester_gpa,
        projected_cgpa=projected_cgpa,
        total_credits_after=round(total_credits_after, 2),
        cgpa_delta=cgpa_delta,
    )


def build_upcoming_notifications(
    timetable: List[TimetableSlot],
    finals: List[FinalExam],
    evaluation: EvaluationStatus,
    now: Optional[datetime] = None,
    lecture_window_minutes: int = 30,
    finals_window_days: int = 14,
) -> List[UpcomingNotification]:
    """
    Build notification payloads for:
    - Lectures starting within `lecture_window_minutes`
    - Final exams within `finals_window_days`
    - Active lecturer evaluation reminder
    """
    current = now or datetime.now()
    notifications: List[UpcomingNotification] = []

    # 1. Lecturer evaluation reminder
    if evaluation.is_available:
        notifications.append(
            UpcomingNotification(
                kind="evaluation",
                title="Lecturer Evaluation Open",
                body=evaluation.message,
                urgency="soon",
            )
        )

    # 2. Upcoming lectures today
    today_dow = current.weekday()  # 0=Mon..6=Sun
    for slot in timetable:
        if slot.day_of_week != today_dow:
            continue
        try:
            hour, minute = map(int, slot.start_time.split(":"))
            slot_dt = current.replace(hour=hour, minute=minute, second=0, microsecond=0)
        except ValueError:
            continue
        delta_mins = (slot_dt - current).total_seconds() / 60.0
        if 0 <= delta_mins <= lecture_window_minutes:
            mins_left = max(1, int(round(delta_mins)))
            venue_text = f" @ {slot.venue}" if slot.venue else ""
            notifications.append(
                UpcomingNotification(
                    kind="lecture",
                    title=f"{slot.course_code} {slot.class_type} in {mins_left} min",
                    body=f"{slot.course_name} ({slot.start_time}–{slot.end_time}){venue_text}",
                    starts_at=slot_dt.isoformat(),
                    urgency="urgent" if mins_left <= 10 else "soon",
                )
            )

    # 3. Upcoming finals
    for exam in finals:
        try:
            exam_dt = datetime.strptime(f"{exam.exam_date} {exam.start_time}", "%Y-%m-%d %H:%M")
        except ValueError:
            continue
        delta_days = (exam_dt - current).total_seconds() / 86400.0
        if 0 <= delta_days <= finals_window_days:
            days_left = int(delta_days)
            seat_text = f" • Seat {exam.seat_number}" if exam.seat_number else ""
            venue_text = f" @ {exam.venue}" if exam.venue else ""
            when_label = "Today" if days_left == 0 else f"In {days_left} day(s)"
            notifications.append(
                UpcomingNotification(
                    kind="final",
                    title=f"Final Exam ({when_label}): {exam.course_code}",
                    body=f"{exam.course_name} on {exam.exam_date} {exam.start_time}–{exam.end_time}{venue_text}{seat_text}",
                    starts_at=exam_dt.isoformat(),
                    urgency="urgent" if days_left <= 2 else "soon",
                )
            )

    return notifications


def generate_ics_calendar(
    timetable: List[TimetableSlot],
    finals: List[FinalExam],
    semester_weeks: int = 14,
    reference_date: Optional[datetime] = None,
) -> str:
    """
    Generate an RFC 5545 `.ics` calendar string for weekly lectures + final exams
    so you can import them into Google Calendar / Apple Calendar / phone.
    """
    now = reference_date or datetime.now()
    monday = (now - timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
    dtstamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//AcademiaOS//XMUM Personal Portal//EN",
        "CALSCALE:GREGORIAN",
    ]

    for idx, slot in enumerate(timetable):
        try:
            sh, sm = map(int, slot.start_time.split(":"))
            eh, em = map(int, slot.end_time.split(":"))
        except ValueError:
            continue
        start_dt = (monday + timedelta(days=slot.day_of_week)).replace(hour=sh, minute=sm)
        end_dt = (monday + timedelta(days=slot.day_of_week)).replace(hour=eh, minute=em)
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:xmum-class-{idx}-{slot.course_code}@academiaos.local",
                f"DTSTAMP:{dtstamp}",
                f"DTSTART:{start_dt.strftime('%Y%m%dT%H%M%S')}",
                f"DTEND:{end_dt.strftime('%Y%m%dT%H%M%S')}",
                f"RRULE:FREQ=WEEKLY;COUNT={semester_weeks}",
                f"SUMMARY:{slot.course_code} ({slot.class_type}) - {slot.course_name}",
                f"LOCATION:{slot.venue}",
                f"DESCRIPTION:Lecturer: {slot.lecturer}",
                "END:VEVENT",
            ]
        )

    for idx, exam in enumerate(finals):
        try:
            start_dt = datetime.strptime(f"{exam.exam_date} {exam.start_time}", "%Y-%m-%d %H:%M")
            end_dt = datetime.strptime(f"{exam.exam_date} {exam.end_time}", "%Y-%m-%d %H:%M")
        except ValueError:
            continue
        seat_note = f"Seat: {exam.seat_number}" if exam.seat_number else "Final Exam"
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:xmum-final-{idx}-{exam.course_code}@academiaos.local",
                f"DTSTAMP:{dtstamp}",
                f"DTSTART:{start_dt.strftime('%Y%m%dT%H%M%S')}",
                f"DTEND:{end_dt.strftime('%Y%m%dT%H%M%S')}",
                f"SUMMARY:[FINAL] {exam.course_code} - {exam.course_name}",
                f"LOCATION:{exam.venue}",
                f"DESCRIPTION:{seat_note}",
                "END:VEVENT",
            ]
        )

    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"
