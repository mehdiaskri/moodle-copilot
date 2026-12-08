export interface Course {
  id: string;
  code: string;
  name: string;
  url?: string;
  subtext: string;
  status: 'Headless Active' | 'Paused' | 'In Progress';
  isMonitored: boolean;
  isInProgress?: boolean;
  lastScraped: string;
  noticeBadge: {
    text: string;
    type: 'amber' | 'emerald' | 'sky' | 'muted';
  };
  syllabusSummary?: string;
  discussionCount?: number;
  platform?: 'Moodle Sync' | 'Canvas LMS' | 'Blackboard API';
  accentColor?: PastelColor;
}

export interface RubricCheckItem {
  id: string;
  label: string;
  earnedPts: number;
  maxPts: number;
  checked: boolean;
  statusText: string;
  statusTone: 'emerald' | 'amber' | 'muted';
}

export interface AssignmentSubMilestone {
  title: string;
  targetOffsetDays: number;
  description: string;
}

export interface SocraticSource {
  courseCode: string;
  fileName: string;
}

export interface AssignmentMilestone {
  id: string;
  courseCode: string;
  courseCategory: string;
  courseId?: string;
  subjectCode?: string;
  subjectName?: string;
  courseName?: string;
  title: string;
  dueDateISO: string;
  timeRemaining: string;
  checklist?: RubricCheckItem[];
  summary?: string;
  socraticHint?: string;
  milestones?: AssignmentSubMilestone[];
  hasSlurm?: boolean;
  milestoneTitle?: string;
  milestoneBatchInfo?: string;
  progressPercent?: number;
  slurmGpuStatus?: string;
}

export interface DaemonTelemetry {
  ipcReady: boolean;
  daemonEndpoint: string;
  sqliteItemsCount: number;
  latencyMs: number;
  lastSyncTimestamp: string;
}

export type PastelColor =
  | 'blue'
  | 'cyan'
  | 'purple'
  | 'peach'
  | 'amber'
  | 'rose'
  | 'emerald'
  | 'orange';

export interface ScheduleEvent {
  id: string;
  dayIndex: number; // 0 = Mon, 1 = Tue, 2 = Wed, 3 = Thu, 4 = Fri, 5 = Sat
  tag: string;
  title: string;
  timeRange: string;
  color: PastelColor;
  avatars: { emoji: string; bg: string }[];
  extraCount?: number;
  topOffsetClass?: string;
  tall?: boolean;
  description?: string;
  isScrapedDeadline?: boolean;
}

export type ActiveScreen = 'command' | 'courses' | 'socratic' | 'analytics' | 'history' | 'sync' | 'slurm' | 'xmum';

export interface ModelOption {
  id: string;
  name: string;
  provider: 'anthropic' | 'google' | 'openai' | 'deepseek';
  isThinking: boolean;
  badge: string;
}

export interface CourseMaterial {
  id: number;
  courseId: string;
  fileName: string;
  extension: string;
  isPdf: boolean;
  sectionName: string;
  moduleName?: string | null;
  resourceUrl: string;
  fileSizeBytes: number;
  syncedAt?: string | null;
  timeModified?: number | null;
  isCached: boolean;
  evictedAt?: string | null;
}

export interface AppNotification {
  id: number;
  courseId?: string | null;
  kind: string;
  title: string;
  body?: string | null;
  resourceUrl?: string | null;
  materialId?: number | null;
  createdAt: string;
  isRead: boolean;
}

export interface StorageStats {
  totalBytes: number;
  cachedFiles: number;
  evictedFiles: number;
  untrackedFiles: number;
  pastSemesterFiles: number;
  pastSemesterBytes: number;
  olderThanDays: number;
  olderFiles: number;
  olderBytes: number;
}
