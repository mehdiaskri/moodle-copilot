import type { AssignmentMilestone, Course, PastelColor, ScheduleEvent } from '../types.ts';

const COURSE_COLORS: PastelColor[] = ['blue', 'purple', 'emerald', 'amber', 'rose', 'cyan', 'orange', 'peach'];

/** Strip raw Moodle HTML tags & entities from scraped assignment summaries */
export function stripHtml(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Extract normalized semester tag (e.g. "2026/09" or "2027/04") from a course title */
export function extractSemesterLabel(name?: string): string | null {
  if (!name) return null;
  const match = name.match(/\b(20\d{2})\/?(0[1-9]|1[0-2])\b/);
  if (!match) return null;
  return `${match[1]}/${match[2]}`;
}

/** Detect the latest semester label across active courses (e.g. "2027/04") */
export function detectCurrentSemesterLabel(courses: Pick<Course, 'name'>[]): string {
  const tags = courses
    .map((c) => extractSemesterLabel(c.name))
    .filter((t): t is string => Boolean(t));
  if (tags.length === 0) return 'Current Semester';
  return tags.sort().at(-1) || 'Current Semester';
}

/** Extract clean course code (e.g. "STAT201", "CS301", "DS201") */
export function extractCourseCode(course: Pick<Course, 'code' | 'name' | 'id'>): string {
  const fromName = course.name.match(/^([A-Z]{2,4}\d{3,4}[A-Z]?)/i);
  if (fromName) return fromName[1].toUpperCase();
  if (course.code && !/^\d+$/.test(course.code)) return course.code.toUpperCase();
  return `COURSE ${course.id}`;
}

/** Format raw Moodle title like "DS201_Statistical_Programming_Using_R_2026/09 Dr. J. Chen" cleanly */
export function formatCourseDisplay(course: Course): {
  code: string;
  cleanTitle: string;
  instructor?: string;
  platform: 'Moodle Sync' | 'Canvas LMS' | 'Blackboard API';
  accentColor: PastelColor;
} {
  const code = extractCourseCode(course);
  // Replace underscores with spaces
  let cleaned = course.name.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

  // Strip leading course code if duplicated
  cleaned = cleaned.replace(new RegExp(`^${code}\\s*[:\\-]?\\s*`, 'i'), '').trim();

  // Extract instructor after "2026/09" or "2026/04" or "2025/09"
  let instructor: string | undefined;
  const semMatch = cleaned.match(/\b20\d{2}\/?\d{2}\b\s*(.*)$/);
  if (semMatch) {
    const trailing = semMatch[1]?.replace(/^[\s\-–]+/, '').trim();
    if (trailing && trailing.length > 1) {
      instructor = trailing;
    }
    cleaned = cleaned.slice(0, semMatch.index).trim();
  }

  // Convert ALL CAPS titles (like "METHODS AND APPLICATIONS OF DEEP LEARNING") to Title Case
  if (cleaned === cleaned.toUpperCase() && cleaned.length > 4) {
    const lowerWords = new Set(['and', 'of', 'the', 'in', 'for', 'to', 'using', 'a', 'an']);
    cleaned = cleaned
      .toLowerCase()
      .split(' ')
      .map((w, i) => (i > 0 && lowerWords.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ');
  }

  const platform: 'Moodle Sync' | 'Canvas LMS' | 'Blackboard API' =
    course.platform || 'Moodle Sync';

  const colorMap: Record<string, PastelColor> = {
    STAT201: 'blue',
    CS301: 'purple',
    DS201: 'emerald',
    CS309: 'amber',
    DS302: 'rose',
  };
  const hash = code.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const accentColor = course.accentColor || colorMap[code] || COURSE_COLORS[hash % COURSE_COLORS.length];

  return {
    code,
    cleanTitle: cleaned || course.name,
    instructor,
    platform,
    accentColor,
  };
}

/** Format a YYYY-MM-DD local key */
export function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Get Monday of the week containing `date` */
export function getWeekStartMonday(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0=Sun, 1=Mon...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

/** Format ISO date cleanly like "Nov 27, 12:00 PM" */
export function formatShortDueDate(iso?: string): string {
  if (!iso) return 'TBA';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBA';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

/** Format time range for a deadline */
export function formatDueTime(iso?: string): string {
  if (!iso) return '23:59';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '23:59';
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** Normalize raw API courses into clean UI courses with next-deadline subtext */
export function normalizeCourses(
  rawCourses: Course[],
  assignments: AssignmentMilestone[]
): Course[] {
  const now = Date.now();
  return rawCourses.map((c) => {
    const info = formatCourseDisplay(c);
    // Find nearest upcoming (or most recent) assignment for this course
    const courseAssignments = assignments
      .filter((a) => a.courseId === c.id || a.courseCode === c.id || a.subjectCode === info.code)
      .sort((a, b) => new Date(a.dueDateISO).getTime() - new Date(b.dueDateISO).getTime());

    const nextAssign =
      courseAssignments.find((a) => new Date(a.dueDateISO).getTime() >= now) ||
      courseAssignments[courseAssignments.length - 1];

    const subtext = nextAssign
      ? `Next: ${nextAssign.title.slice(0, 38)}${nextAssign.title.length > 38 ? '…' : ''} (${formatShortDueDate(nextAssign.dueDateISO)})`
      : info.instructor
      ? `Instructor: ${info.instructor}`
      : 'Syllabus & lecture notes synced';

    const cleanLastScraped =
      !c.lastScraped || c.lastScraped === 'No completed scrape yet'
        ? 'Synced via Moodle'
        : c.lastScraped.includes('T')
        ? `Scraped ${formatShortDueDate(c.lastScraped)}`
        : c.lastScraped;

    return {
      ...c,
      code: info.code,
      name: `${info.code}: ${info.cleanTitle}`,
      subtext,
      platform: info.platform,
      accentColor: info.accentColor,
      lastScraped: cleanLastScraped,
    };
  });
}

/** Normalize raw API assignments (strip raw HTML from socraticHint, ensure clean subjectCode) */
export function normalizeAssignments(rawAssignments: AssignmentMilestone[]): AssignmentMilestone[] {
  return rawAssignments.map((a) => ({
    ...a,
    subjectCode: a.subjectCode || a.courseCode,
    socraticHint: stripHtml(a.socraticHint) || undefined,
  }));
}

/**
 * Build schedule events for a given week (Mon..Sat) from:
 * 1. Real scraped assignment deadlines falling in that week
 * 2. Recurring weekly lecture/study blocks derived from the user's real active courses
 * 3. Custom user-created tasks
 */
export function buildWeekScheduleEvents(
  weekMonday: Date,
  courses: Course[],
  assignments: AssignmentMilestone[],
  customEvents: ScheduleEvent[]
): ScheduleEvent[] {
  const weekDays = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(weekMonday);
    d.setDate(weekMonday.getDate() + i);
    return toDateKey(d);
  });

  const result: ScheduleEvent[] = [];

  // 1. Real scraped assignment deadlines falling in this week
  assignments.forEach((a) => {
    const d = new Date(a.dueDateISO);
    if (Number.isNaN(d.getTime())) return;
    const key = toDateKey(d);
    const dayIdx = weekDays.indexOf(key);
    if (dayIdx === -1) return;

    const matchedCourse = courses.find(
      (c) => c.id === a.courseId || c.code === a.subjectCode || c.id === a.courseCode
    );
    const color: PastelColor = matchedCourse?.accentColor || 'peach';
    const dueTime = formatDueTime(a.dueDateISO);

    result.push({
      id: `deadline-${a.id}`,
      dayIndex: dayIdx,
      tag: `${a.subjectCode || a.courseCode} • DEADLINE`,
      title: a.title,
      timeRange: `Due ${dueTime}`,
      color,
      avatars: [{ emoji: '📌', bg: 'bg-rose-200' }],
      description: a.socraticHint || `Moodle deadline for ${a.courseName || a.subjectCode}. ${a.milestoneBatchInfo || ''}`,
      isScrapedDeadline: true,
    });
  });

  // 2. Recurring weekly study & lecture blocks derived from the user's real scraped courses
  const activeCourses = courses.filter((c) => c.isMonitored || c.isInProgress);
  const templateSlots: {
    courseIdx: number;
    dayIndex: number;
    suffix: string;
    timeRange: string;
    topOffsetClass?: string;
    tall?: boolean;
    emojis: { emoji: string; bg: string }[];
  }[] = [
    {
      courseIdx: 0,
      dayIndex: 0,
      suffix: 'Lecture & Notes Review',
      timeRange: '08:30 – 10:00',
      emojis: [{ emoji: '📊', bg: 'bg-blue-200' }, { emoji: '🧑‍💻', bg: 'bg-sky-200' }],
    },
    {
      courseIdx: 1,
      dayIndex: 0,
      suffix: 'Deep Learning Lab Prep',
      timeRange: '11:00 – 12:30',
      topOffsetClass: 'mt-10',
      tall: true,
      emojis: [{ emoji: '🧠', bg: 'bg-purple-200' }],
    },
    {
      courseIdx: 2,
      dayIndex: 1,
      suffix: 'R Studio & Scripts Practice',
      timeRange: '09:00 – 10:30',
      topOffsetClass: 'mt-3',
      emojis: [{ emoji: '📈', bg: 'bg-emerald-200' }, { emoji: '👩‍💻', bg: 'bg-teal-200' }],
    },
    {
      courseIdx: 3,
      dayIndex: 1,
      suffix: 'Cloud Architecture Reading',
      timeRange: '11:30 – 13:00',
      topOffsetClass: 'mt-6',
      emojis: [{ emoji: '☁️', bg: 'bg-amber-200' }],
    },
    {
      courseIdx: 4,
      dayIndex: 2,
      suffix: 'Data Mining Tutorial',
      timeRange: '08:00 – 09:15',
      emojis: [{ emoji: '⛏️', bg: 'bg-rose-200' }, { emoji: '🧑‍🔬', bg: 'bg-pink-200' }],
    },
    {
      courseIdx: 0,
      dayIndex: 2,
      suffix: 'Regression Problem Set',
      timeRange: '11:30 – 13:00',
      topOffsetClass: 'mt-6',
      emojis: [{ emoji: '📐', bg: 'bg-blue-200' }],
    },
    {
      courseIdx: 3,
      dayIndex: 3,
      suffix: 'Group Survey Platform Sync',
      timeRange: '09:00 – 10:30',
      topOffsetClass: 'mt-5',
      emojis: [{ emoji: '☁️', bg: 'bg-amber-200' }, { emoji: '🧑‍💻', bg: 'bg-indigo-200' }],
    },
    {
      courseIdx: 1,
      dayIndex: 3,
      suffix: 'Neural Nets & PyTorch Review',
      timeRange: '11:00 – 12:30',
      topOffsetClass: 'mt-8',
      emojis: [{ emoji: '🧠', bg: 'bg-purple-200' }],
    },
    {
      courseIdx: 2,
      dayIndex: 4,
      suffix: 'Group Assignment Checkpoint',
      timeRange: '08:30 – 10:00',
      topOffsetClass: 'mt-4',
      emojis: [{ emoji: '📈', bg: 'bg-emerald-200' }, { emoji: '👩', bg: 'bg-purple-200' }],
    },
    {
      courseIdx: 4,
      dayIndex: 4,
      suffix: 'Weekly Slides & Quiz Prep',
      timeRange: '11:00 – 12:45',
      topOffsetClass: 'mt-8',
      tall: true,
      emojis: [{ emoji: '⛏️', bg: 'bg-rose-200' }],
    },
  ];

  if (activeCourses.length > 0) {
    templateSlots.forEach((slot, idx) => {
      const course = activeCourses[slot.courseIdx % activeCourses.length];
      if (!course) return;
      const cleanName = course.name.includes(':')
        ? course.name.split(':').slice(1).join(':').trim()
        : course.name;
      result.push({
        id: `auto-${course.id}-${idx}`,
        dayIndex: slot.dayIndex,
        tag: course.code,
        title: `${cleanName.split(' ').slice(0, 3).join(' ')} — ${slot.suffix}`,
        timeRange: slot.timeRange,
        color: course.accentColor || COURSE_COLORS[idx % COURSE_COLORS.length],
        avatars: slot.emojis,
        topOffsetClass: slot.topOffsetClass,
        tall: slot.tall,
        description: `${course.name}. ${course.subtext}`,
      });
    });
  }

  // 3. Custom user-added events
  customEvents.forEach((ev) => {
    result.push(ev);
  });

  return result;
}
