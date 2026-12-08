/**
 * Optional API client for the personal XMUM Student Portal module (/api/xmum/*).
 *
 * Gracefully returns null / disabled when `ENABLE_XMUM_PORTAL` is not enabled
 * on the local daemon so core AcademiaOS works with zero dependency on XMUM.
 */

const API_BASE = 'http://127.0.0.1:8765';

export interface XmumTimetableSlot {
  id?: number;
  course_code: string;
  course_name: string;
  day_of_week: number; // 0=Mon .. 6=Sun
  start_time: string;
  end_time: string;
  venue: string;
  lecturer: string;
  class_type: string;
}

export interface XmumFinalExam {
  id?: number;
  course_code: string;
  course_name: string;
  exam_date: string;
  start_time: string;
  end_time: string;
  venue: string;
  seat_number: string;
}

export interface XmumGpaSummary {
  current_cgpa: number;
  earned_credits: number;
  latest_gpa: number | null;
  semester_label: string;
  updated_at: string | null;
}

export interface XmumPlannedCourse {
  course_code: string;
  course_name: string;
  credits: number;
  expected_grade: string;
}

export interface XmumEvaluationStatus {
  is_available: boolean;
  pending_count: number;
  message: string;
  portal_url: string;
  checked_at: string | null;
}

export interface XmumPortalSnapshot {
  enabled: boolean;
  last_synced_at: string | null;
  timetable: XmumTimetableSlot[];
  finals: XmumFinalExam[];
  gpa: XmumGpaSummary;
  course_credits: XmumPlannedCourse[];
  evaluation: XmumEvaluationStatus;
}

export interface XmumStatusResponse {
  enabled: boolean;
  has_cookies: boolean;
  last_synced_at: string | null;
  timetable_count: number;
  finals_count: number;
  evaluation_open: boolean;
  grade_scale: Record<string, number>;
}

export interface XmumGpaForecastResponse {
  baseline_cgpa: number;
  baseline_credits: number;
  planned_credits: number;
  projected_semester_gpa: number;
  projected_cgpa: number;
  total_credits_after: number;
  cgpa_delta: number;
}

export interface XmumUpcomingNotification {
  kind: 'lecture' | 'final' | 'evaluation';
  title: string;
  body: string;
  starts_at: string | null;
  urgency: 'info' | 'soon' | 'urgent';
}

export async function fetchXmumStatus(): Promise<XmumStatusResponse | null> {
  try {
    const res = await fetch(`${API_BASE}/api/xmum/status`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return null;
    return (await res.json()) as XmumStatusResponse;
  } catch {
    return null;
  }
}

export async function fetchXmumSnapshot(): Promise<XmumPortalSnapshot | null> {
  try {
    const res = await fetch(`${API_BASE}/api/xmum/snapshot`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    return (await res.json()) as XmumPortalSnapshot;
  } catch {
    return null;
  }
}

export async function triggerXmumSync(): Promise<{
  ok: boolean;
  snapshot?: XmumPortalSnapshot;
  error?: string;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/xmum/sync`, {
      method: 'POST',
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({ detail: 'Sync failed' }));
      return { ok: false, error: errBody.detail || 'XMUM sync failed' };
    }
    const snapshot = (await res.json()) as XmumPortalSnapshot;
    return { ok: true, snapshot };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function forecastXmumGpa(payload: {
  current_cgpa?: number;
  earned_credits?: number;
  planned_courses: XmumPlannedCourse[];
}): Promise<XmumGpaForecastResponse | null> {
  try {
    const res = await fetch(`${API_BASE}/api/xmum/gpa/forecast`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    return (await res.json()) as XmumGpaForecastResponse;
  } catch {
    return null;
  }
}

export async function fetchXmumUpcomingNotifications(): Promise<XmumUpcomingNotification[]> {
  try {
    const res = await fetch(`${API_BASE}/api/xmum/notifications/upcoming`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { notifications?: XmumUpcomingNotification[] };
    return Array.isArray(data.notifications) ? data.notifications : [];
  } catch {
    return [];
  }
}

export function getXmumIcsExportUrl(semesterWeeks = 14): string {
  return `${API_BASE}/api/xmum/export/ics?semester_weeks=${semesterWeeks}`;
}
