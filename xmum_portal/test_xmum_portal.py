"""
Unit tests for the optional XMUM Student Portal MVP.
"""

from datetime import datetime
from pathlib import Path

from xmum_portal.calculator import (
    build_upcoming_notifications,
    calculate_gpa_forecast,
    generate_ics_calendar,
)
from xmum_portal.models import (
    EvaluationStatus,
    FinalExam,
    GpaForecastRequest,
    GpaSummary,
    PlannedCourseGrade,
    TimetableSlot,
)
from xmum_portal.scraper import (
    parse_course_list,
    parse_evaluation_status,
    parse_finals,
    parse_single_exam_result,
)
from xmum_portal.storage import load_snapshot, save_snapshot


def test_gpa_forecast_calculation():
    stored = GpaSummary(current_cgpa=3.50, earned_credits=60.0)
    req = GpaForecastRequest(
        planned_courses=[
            PlannedCourseGrade(course_code="SWE309", credits=3.0, expected_grade="A"),
            PlannedCourseGrade(course_code="SWE402", credits=3.0, expected_grade="A-"),
        ]
    )
    res = calculate_gpa_forecast(req, stored_gpa=stored)
    assert res.projected_semester_gpa == 3.85
    # (3.5*60 + 4.0*3 + 3.7*3) / 66 = 233.1 / 66 = 3.5318
    assert res.projected_cgpa == 3.5318
    assert res.total_credits_after == 66.0
    assert res.cgpa_delta == 0.0318


def test_upcoming_notifications_and_ics_export():
    # Monday 2026-11-23 08:45
    now = datetime(2026, 11, 23, 8, 45)
    timetable = [
        TimetableSlot(
            course_code="SWE402",
            course_name="Machine Learning",
            day_of_week=0,  # Monday
            start_time="09:00",
            end_time="11:00",
            venue="A3-204",
            lecturer="Dr. Lim",
        )
    ]
    finals = [
        FinalExam(
            course_code="SWE402",
            course_name="Machine Learning",
            exam_date="2026-11-25",
            start_time="09:00",
            end_time="11:00",
            venue="Hall A",
            seat_number="42",
        )
    ]
    evaluation = EvaluationStatus(
        is_available=True,
        pending_count=2,
        message="Lecturer evaluation is open.",
    )

    notifs = build_upcoming_notifications(timetable, finals, evaluation, now=now)
    kinds = {n.kind for n in notifs}
    assert kinds == {"evaluation", "lecture", "final"}

    ics = generate_ics_calendar(timetable, finals, reference_date=now)
    assert "BEGIN:VCALENDAR" in ics
    assert "SUMMARY:SWE402 (Lecture) - Machine Learning" in ics
    assert "SUMMARY:[FINAL] SWE402 - Machine Learning" in ics


def test_isolated_sqlite_storage(tmp_path: Path):
    db_file = tmp_path / "test_xmum.db"
    save_snapshot(
        timetable=[
            TimetableSlot(
                course_code="SWE309",
                course_name="Cloud Computing",
                day_of_week=2,
                start_time="14:00",
                end_time="16:00",
                venue="B1-101",
            )
        ],
        finals=[],
        gpa=GpaSummary(current_cgpa=3.65, earned_credits=72.0, latest_gpa=3.80),
        course_credits=[
            PlannedCourseGrade(course_code="SWE309", course_name="Cloud Computing", credits=3.0, expected_grade="A")
        ],
        evaluation=EvaluationStatus(is_available=False),
        db_path=db_file,
    )

    snap = load_snapshot(db_path=db_file)
    assert len(snap.timetable) == 1
    assert snap.timetable[0].course_code == "SWE309"
    assert snap.gpa.current_cgpa == 3.65
    assert snap.last_synced_at is not None


def test_xmum_html_parsers():
    course_html = """
    <table id="data_table"><tbody>
      <tr><td>1</td><td>SWE402*</td><td>Data Mining (Lab DSC) (Group 2)</td><td>3</td><td>Prof A</td>
          <td>Thursday 8.00pm-9.00pm(A1#102)(Week 1-14)</td></tr>
      <tr><td>2</td><td>SWE402*</td><td>Data Mining (Lecture DSC)</td><td>3</td><td>Prof A</td>
          <td>Monday 7.00pm-9.00pm(A4#111)(Week 1-14)</td></tr>
    </tbody></table>
    """
    slots, credits = parse_course_list(course_html)
    assert len(slots) == 2
    assert slots[0].day_of_week == 0 and slots[0].start_time == "19:00" and slots[0].class_type == "Lecture"
    assert slots[1].day_of_week == 3 and slots[1].start_time == "20:00" and slots[1].class_type == "Lab"
    # Credits must be deduplicated across Lab + Lecture rows
    assert len(credits) == 1 and credits[0].credits == 3.0

    result_html = """
    <table id="data_table"><tbody>
      <tr><td>1</td><td>AIT201</td><td>Applied ML</td><td>3</td><td>B+</td><td>3.30</td><td>Normal</td><td></td></tr>
      <tr><td>2</td><td>CST306</td><td>OS</td><td>4</td><td>B</td><td>3.00</td><td>Normal</td><td></td></tr>
      <tr><td colspan="2">GPA</td><td colspan="10">3.13</td></tr>
      <tr><td colspan="2">CGPA</td><td colspan="10">3.45</td></tr>
    </tbody></table>
    """
    sem_gpa, cgpa, sem_credits = parse_single_exam_result(result_html)
    assert sem_gpa == 3.13
    assert cgpa == 3.45
    assert sem_credits == 7.0

    exam_html = """
    <table id="data_table"><tbody>
      <tr><td>1</td><td>2026/09</td><td>2026-12-15</td><td>Tuesday</td><td>9.00am-11.00am</td>
          <td>Hall A (Seat 42)</td><td>SWE402*</td><td>Data Mining</td><td>Final</td><td>Normal</td></tr>
    </tbody></table>
    """
    finals = parse_finals(exam_html)
    assert len(finals) == 1
    assert finals[0].exam_date == "2026-12-15"
    assert finals[0].start_time == "09:00"
    assert finals[0].seat_number == "42"

    eval_html = """
    <div id="page-nav">
      <select id="pj_id"><option value="61" selected="selected">2026/09 Mid-term Evaluation</option></select>
      Deadline: 2026-11-16 - 2026-11-24
    </div>
    <table id="data_table"><tbody>
      <tr><td>1</td><td>Prof A</td><td>Data Mining</td><td></td><td><a href="/student/index.php?c=Pj&a=add&pj_id=61&id=1">Entry</a></td></tr>
    </tbody></table>
    """
    ev = parse_evaluation_status(eval_html)
    assert ev.is_available is True
    assert ev.pending_count == 1
    assert "2026-11-16 - 2026-11-24" in ev.message

