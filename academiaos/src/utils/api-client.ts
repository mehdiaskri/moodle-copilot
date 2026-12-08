/**
 * AcademiaOS Local Daemon API & WebSocket Client.
 *
 * Connects the React UI to the local Python FastAPI/WebSocket daemon (local_api.py)
 * running at http://127.0.0.1:8765 and ws://127.0.0.1:8765.
 */

import type {
  AppNotification,
  AssignmentMilestone,
  Course,
  CourseMaterial,
  DaemonTelemetry,
  SocraticSource,
  StorageStats,
} from '../types.ts';

const API_BASE = 'http://127.0.0.1:8765';
const WS_ENDPOINT = 'ws://127.0.0.1:8765/ws';

export interface SocraticQueryResponse {
  query: string;
  reply: string;
  sources?: SocraticSource[];
  contextDocument?: string;
  modelUsed?: string;
  surface?: 'lab' | 'sidebar';
  isPlanMode?: boolean;
  quotaExhausted?: boolean;
}

/**
 * Safely parse JSON from a response, guarding against empty string responses ("")
 * or non-JSON payloads that cause "SyntaxError: Unexpected end of JSON input".
 */
async function parseJsonSafely<T>(res: Response, fallback: T): Promise<T> {
  try {
    if (!res.ok) return fallback;
    const text = await res.text();
    if (!text || !text.trim()) return fallback;
    return JSON.parse(text) as T;
  } catch (err) {
    console.warn('[AcademiaOS] Handled empty or invalid JSON response gracefully:', err);
    return fallback;
  }
}

/**
 * Fetch telemetry data from local SQLite bridge
 */
export async function fetchTelemetry(): Promise<DaemonTelemetry | null> {
  try {
    const res = await fetch(`${API_BASE}/api/telemetry`, { signal: AbortSignal.timeout(2000) });
    return await parseJsonSafely<DaemonTelemetry | null>(res, null);
  } catch {
    return null;
  }
}

/**
 * Fetch courses from SQLite database (default: in-progress for this semester)
 */
export async function fetchCourses(classification?: string): Promise<Course[] | null> {
  try {
    const url = classification ? `${API_BASE}/api/courses?classification=${encodeURIComponent(classification)}` : `${API_BASE}/api/courses`;
    const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
    const data = await parseJsonSafely<Course[] | null>(res, null);
    return Array.isArray(data) && data.length > 0 ? data : null;
  } catch {
    return null;
  }
}

/**
 * Toggle monitoring for a course in SQLite
 */
export async function toggleCourseMonitoringAPI(
  courseId: string,
  isMonitored: boolean
): Promise<{ success: boolean; course?: Course; telemetry?: DaemonTelemetry }> {
  try {
    const res = await fetch(`${API_BASE}/api/courses/${courseId}/toggle-monitor`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_monitored: isMonitored }),
      signal: AbortSignal.timeout(3000),
    });
    return await parseJsonSafely(res, { success: false });
  } catch {
    return { success: false };
  }
}

/**
 * Fetch assignments from SQLite database with parsed rubrics and milestones
 */
export async function fetchAssignments(): Promise<AssignmentMilestone[] | null> {
  try {
    const res = await fetch(`${API_BASE}/api/assignments`, { signal: AbortSignal.timeout(2500) });
    const data = await parseJsonSafely<AssignmentMilestone[] | null>(res, null);
    return Array.isArray(data) && data.length > 0 ? data : null;
  } catch {
    return null;
  }
}

/**
 * Update a rubric check item status in SQLite
 */
export async function updateRubricItemAPI(
  assignmentId: string,
  rubricId: string,
  checked: boolean,
  earnedPts?: number
): Promise<{ success: boolean; assignment?: AssignmentMilestone }> {
  try {
    const res = await fetch(`${API_BASE}/api/assignments/${assignmentId}/rubric`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rubric_id: rubricId,
        checked,
        earned_pts: earnedPts,
      }),
      signal: AbortSignal.timeout(3000),
    });
    return await parseJsonSafely(res, { success: false });
  } catch {
    return { success: false };
  }
}

/**
 * Trigger full Moodle Mobile / moodle-dl synchronization
 */
export async function triggerMoodleSyncAPI(): Promise<{ success: boolean; result?: any; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/moodle/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(60000),
    });
    return await parseJsonSafely(res, { success: false });
  } catch (err: any) {
    return { success: false, error: err?.message || 'Sync failed' };
  }
}

/**
 * Trigger Phase 1 scraping & Phase 2 SHA-256 deduplication
 */
export async function triggerScrapeAPI(
  courseId: string
): Promise<{ success: boolean; message: string; telemetry?: DaemonTelemetry }> {
  try {
    const res = await fetch(`${API_BASE}/api/scrape`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ course_id: courseId }),
    });
    return await parseJsonSafely(res, { success: false, message: 'The daemon could not complete the scrape.' });
  } catch {
    return { success: false, message: 'Could not reach the local daemon. Start it and try again.' };
  }
}

/**
 * Run Phase 3 LangGraph Assignment Extraction Agent
 */
export async function runAgentPipelineAPI(
  prompt: string,
  courseId = 'CS-520',
  modelId = 'gemini-3.5-flash-lite',
  isPlanMode = false,
  rawText?: string
): Promise<{
  success: boolean;
  db_record_id?: number;
  modelUsed?: string;
  mode?: string;
  isPlanMode?: boolean;
  error?: string;
  assignment?: AssignmentMilestone;
  telemetry?: DaemonTelemetry;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/pipeline/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt,
        course_id: courseId,
        model_id: modelId,
        is_plan_mode: isPlanMode,
        raw_text: rawText,
      }),
      signal: AbortSignal.timeout(45000),
    });
    return await parseJsonSafely(res, { success: false, error: 'Daemon returned an empty response.' });
  } catch (err: any) {
    return { success: false, error: err?.message || 'Could not reach local daemon.' };
  }
}

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface SocraticQueryOptions {
  surface?: 'lab' | 'sidebar';
  isPlanMode?: boolean;
}

/**
 * Query Socratic reasoning engine with optional session history, surface mode, and plan mode
 */
export async function sendSocraticQueryAPI(
  query: string,
  topic = 'general',
  modelId = 'gemini-3.5-flash-lite',
  history: ChatHistoryTurn[] = [],
  options: SocraticQueryOptions = {}
): Promise<SocraticQueryResponse | null> {
  try {
    const res = await fetch(`${API_BASE}/api/socratic/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        topic,
        model_id: modelId,
        history,
        surface: options.surface ?? 'lab',
        is_plan_mode: Boolean(options.isPlanMode),
      }),
      signal: AbortSignal.timeout(45000), // Allow 45s for LLM synthesis
    });
    return await parseJsonSafely(res, null);
  } catch (err) {
    console.warn('[AcademiaOS] sendSocraticQueryAPI error:', err);
    return null;
  }
}

/**
 * Fetch authentication and cookie status from local daemon
 */
export async function fetchAuthStatus(): Promise<{
  authenticated: boolean;
  cookie_count: number;
  provider: string;
  message: string;
  has_moodle_session?: boolean;
  cookies_summary?: string[];
} | null> {
  try {
    const res = await fetch(`${API_BASE}/api/auth/status`, { signal: AbortSignal.timeout(2500) });
    return await parseJsonSafely(res, null);
  } catch {
    return null;
  }
}

async function getDaemonWriteHeaders(): Promise<Record<string, string>> {
  const response = await fetch(`${API_BASE}/api/auth/daemon-token`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(3000),
  });
  const credentials = await parseJsonSafely<{ token: string } | null>(response, null);
  if (!credentials?.token) {
    throw new Error('The local daemon did not authorize this app.');
  }
  return { 'Content-Type': 'application/json', 'X-Daemon-Token': credentials.token };
}

/**
 * Save / update session token in cookies.json
 */
export async function saveAuthSession(
  moodleSession?: string,
  cookies?: Record<string, string>
): Promise<{ success: boolean; message: string; cookie_count?: number }> {
  try {
    const res = await fetch(`${API_BASE}/api/auth/session`, {
      method: 'POST',
      headers: await getDaemonWriteHeaders(),
      body: JSON.stringify({ moodle_session: moodleSession, cookies }),
      signal: AbortSignal.timeout(3000),
    });
    return await parseJsonSafely(res, { success: false, message: 'Server error saving session' });
  } catch (err: any) {
    return { success: false, message: err?.message || 'Network error' };
  }
}

/**
 * Purge materials cache in SQLite
 */
export async function purgeCacheAPI(): Promise<{ success: boolean; telemetry?: DaemonTelemetry; message?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/cache/purge`, {
      method: 'POST',
      headers: await getDaemonWriteHeaders(),
      signal: AbortSignal.timeout(3000),
    });
    return await parseJsonSafely(res, { success: false });
  } catch {
    return { success: false };
  }
}

/**
 * Fetch indexed Moodle materials for a specific course
 */
export async function fetchCourseMaterialsAPI(courseId: string): Promise<{
  courseId: string;
  courseUrl?: string | null;
  lastScraped?: string | null;
  materials: CourseMaterial[];
} | null> {
  try {
    const res = await fetch(`${API_BASE}/api/courses/${encodeURIComponent(courseId)}/materials`, {
      signal: AbortSignal.timeout(4000),
    });
    return await parseJsonSafely(res, null);
  } catch {
    return null;
  }
}

/**
 * Fetch a cached material file as a Blob URL (authorized with X-Daemon-Token)
 */
export async function fetchMaterialBlobUrlAPI(materialId: number): Promise<string | null> {
  try {
    const headers = await getDaemonWriteHeaders();
    delete headers['Content-Type'];
    const res = await fetch(`${API_BASE}/api/materials/${materialId}/file`, {
      headers,
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

/**
 * Open a cached material with the OS default app or reveal it in the file explorer
 */
export async function openMaterialExternallyAPI(
  materialId: number,
  reveal = false
): Promise<{ success: boolean; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/materials/${materialId}/open`, {
      method: 'POST',
      headers: await getDaemonWriteHeaders(),
      body: JSON.stringify({ reveal }),
      signal: AbortSignal.timeout(5000),
    });
    return await parseJsonSafely(res, { success: false, error: 'Could not open file.' });
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error' };
  }
}

/**
 * Re-download an evicted or missing material on demand from Moodle
 */
export async function redownloadMaterialAPI(
  materialId: number
): Promise<{ success: boolean; material?: CourseMaterial; error?: string }> {
  try {
    const res = await fetch(`${API_BASE}/api/materials/${materialId}/download`, {
      method: 'POST',
      headers: await getDaemonWriteHeaders(),
      signal: AbortSignal.timeout(30000),
    });
    return await parseJsonSafely(res, { success: false, error: 'Could not download file from Moodle.' });
  } catch (err: any) {
    return { success: false, error: err?.message || 'Download failed' };
  }
}

/**
 * Fetch persistent in-app sync & deadline notifications
 */
export async function fetchNotificationsAPI(): Promise<{
  notifications: AppNotification[];
  unreadCount: number;
} | null> {
  try {
    const res = await fetch(`${API_BASE}/api/notifications`, { signal: AbortSignal.timeout(3000) });
    return await parseJsonSafely(res, null);
  } catch {
    return null;
  }
}

/**
 * Mark one or all notifications as read
 */
export async function markNotificationsReadAPI(notificationId?: number): Promise<{ success: boolean }> {
  try {
    const res = await fetch(`${API_BASE}/api/notifications/read`, {
      method: 'POST',
      headers: await getDaemonWriteHeaders(),
      body: JSON.stringify({ notification_id: notificationId ?? null }),
      signal: AbortSignal.timeout(3000),
    });
    return await parseJsonSafely(res, { success: false });
  } catch {
    return { success: false };
  }
}

/**
 * Fetch real downloads/ disk usage & cleanup candidate counts
 */
export async function fetchStorageStatsAPI(days = 30): Promise<StorageStats | null> {
  try {
    const res = await fetch(`${API_BASE}/api/storage/stats?days=${days}`, {
      signal: AbortSignal.timeout(3000),
    });
    return await parseJsonSafely(res, null);
  } catch {
    return null;
  }
}

/**
 * Clean cached files on disk by semester, age, or all
 */
export async function cleanupStorageAPI(
  mode: 'past_semester' | 'older_than_days' | 'all',
  days = 30
): Promise<{
  success: boolean;
  deletedFiles?: number;
  freedBytes?: number;
  stats?: StorageStats;
  telemetry?: DaemonTelemetry;
}> {
  try {
    const res = await fetch(`${API_BASE}/api/storage/cleanup`, {
      method: 'POST',
      headers: await getDaemonWriteHeaders(),
      body: JSON.stringify({ mode, days }),
      signal: AbortSignal.timeout(10000),
    });
    return await parseJsonSafely(res, { success: false });
  } catch {
    return { success: false };
  }
}

/**
 * Retrieve Slurm GPU Cluster status
 */
export async function fetchSlurmStatus(): Promise<any | null> {
  try {
    const res = await fetch(`${API_BASE}/api/slurm/status`, { signal: AbortSignal.timeout(2500) });
    return await parseJsonSafely(res, null);
  } catch {
    return null;
  }
}

/**
 * Establish WebSocket connection for real-time telemetry and streaming events
 */
export function connectDaemonWebSocket(
  onMessage: (data: any) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  let ws: WebSocket | null = null;
  let retryTimer: any = null;
  let isClosedManually = false;

  function connect() {
    if (isClosedManually) return;
    try {
      ws = new WebSocket(WS_ENDPOINT);

      ws.onopen = () => {
        onStatusChange?.(true);
        try {
          ws?.send(JSON.stringify({ action: 'ping' }));
        } catch {
          // ignore
        }
      };

      ws.onmessage = (event) => {
        try {
          if (!event.data || typeof event.data !== 'string' || !event.data.trim()) {
            return;
          }
          const parsed = JSON.parse(event.data);
          onMessage(parsed);
        } catch {
          if (event.data) {
            onMessage(event.data);
          }
        }
      };

      ws.onerror = () => {
        onStatusChange?.(false);
      };

      ws.onclose = () => {
        onStatusChange?.(false);
        if (!isClosedManually) {
          retryTimer = setTimeout(connect, 4000);
        }
      };
    } catch {
      onStatusChange?.(false);
      if (!isClosedManually) {
        retryTimer = setTimeout(connect, 4000);
      }
    }
  }

  connect();

  return () => {
    isClosedManually = true;
    clearTimeout(retryTimer);
    if (ws) {
      ws.close();
    }
  };
}
