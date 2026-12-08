import type { AssignmentMilestone, Course, RubricCheckItem } from '../types.ts';

/**
 * Calculates total earned points, max points, and percentage from a rubric checklist
 */
export function calculateRubricScore(checklist: RubricCheckItem[] = []): {
  earned: number;
  max: number;
  percentage: number;
  completedCount: number;
  totalCount: number;
} {
  const earned = checklist.reduce((sum, item) => sum + (item.checked ? item.maxPts : 0), 0);
  const max = checklist.reduce((sum, item) => sum + item.maxPts, 0);
  const percentage = max > 0 ? Math.round((earned / max) * 100) : 0;
  const completedCount = checklist.filter((item) => item.checked).length;

  return {
    earned,
    max,
    percentage,
    completedCount,
    totalCount: checklist.length,
  };
}

/**
 * Formats a humanized countdown string from an ISO deadline
 */
export function formatCountdown(targetISO: string, fromDate = new Date()): string {
  const target = new Date(targetISO);
  const diffMs = target.getTime() - fromDate.getTime();

  if (isNaN(diffMs)) return 'Invalid deadline';
  if (diffMs <= 0) return 'Deadline passed';

  const totalHours = Math.floor(diffMs / (1000 * 60 * 60));
  const days = Math.floor(totalHours / 24);
  const remainingHours = totalHours % 24;

  if (days > 1) {
    return `${days} days, ${remainingHours} hours remaining`;
  } else if (days === 1) {
    return `1 day, ${remainingHours} hours remaining`;
  } else if (totalHours > 0) {
    const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
    return `${totalHours} hours, ${minutes} mins remaining`;
  } else {
    const minutes = Math.max(1, Math.floor(diffMs / (1000 * 60)));
    return `${minutes} minutes remaining`;
  }
}

/**
 * Generates an RFC 5545 iCalendar (.ics) string for academic milestones
 */
export function generateICalendar(assignments: AssignmentMilestone[]): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AcademiaOS//Academic Co-Pilot v2.4//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  for (const item of assignments) {
    const dateClean = item.dueDateISO.replace(/[-:]/g, '').split('.')[0] + 'Z';
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${item.id}@academiaos.local`);
    lines.push(`SUMMARY:[${item.courseCode}] ${item.title}`);
    lines.push(`DTSTAMP:${dateClean}`);
    lines.push(`DTSTART:${dateClean}`);
    lines.push(`DTEND:${dateClean}`);
    lines.push(
      `DESCRIPTION:${item.courseCategory} - Socratic milestones & syllabus checkpoints synchronized via AcademiaOS.`
    );
    lines.push('STATUS:CONFIRMED');
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

/**
 * Exports formatted JSON representation of rubrics & ISO milestones
 */
export function generateRubricExportJSON(assignments: AssignmentMilestone[]): string {
  const exportPayload = {
    schemaVersion: '2.4.0',
    generatedAt: new Date().toISOString(),
    sourceDaemon: 'ws://localhost:8765',
    storageEngine: 'SQLite (local-first)',
    assignments: assignments.map((a) => ({
      id: a.id,
      courseCode: a.courseCode,
      courseCategory: a.courseCategory,
      title: a.title,
      dueDateISO: a.dueDateISO,
      socraticHint: a.socraticHint ?? null,
      rubricChecklist: a.checklist?.map((c) => ({
        label: c.label,
        weight: c.maxPts,
        verified: c.checked,
        status: c.statusText,
      })) ?? [],
      computeMilestone: a.milestoneTitle
        ? {
            title: a.milestoneTitle,
            batchInfo: a.milestoneBatchInfo,
            progressPercent: a.progressPercent,
            slurmStatus: a.slurmGpuStatus,
          }
        : null,
    })),
  };

  return JSON.stringify(exportPayload, null, 2);
}

/**
 * Filters courses based on active monitoring
 */
export function filterMonitoredCourses(courses: Course[], monitoredOnly = true): Course[] {
  if (!monitoredOnly) return courses;
  return courses.filter((c) => c.isMonitored);
}

/**
 * Computes cluster capacity ratio
 */
export function computeSlurmCapacity(totalGpu: number, allocatedGpu: number): {
  percent: number;
  available: number;
  statusText: string;
} {
  const safeTotal = Math.max(1, totalGpu);
  const safeAllocated = Math.min(safeTotal, Math.max(0, allocatedGpu));
  const percent = Math.round((safeAllocated / safeTotal) * 100);
  const available = safeTotal - safeAllocated;

  return {
    percent,
    available,
    statusText: `${safeAllocated}/${safeTotal} GPUs allocated (${available} available)`,
  };
}
