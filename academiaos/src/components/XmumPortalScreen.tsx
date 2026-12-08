import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calculator,
  Calendar,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GraduationCap,
  Plus,
  RefreshCw,
  Trash2,
  AlertTriangle,
  Clock,
} from 'lucide-react';
import {
  fetchXmumSnapshot,
  fetchXmumUpcomingNotifications,
  forecastXmumGpa,
  getXmumIcsExportUrl,
  triggerXmumSync,
  type XmumGpaForecastResponse,
  type XmumPlannedCourse,
  type XmumPortalSnapshot,
  type XmumUpcomingNotification,
} from '../utils/xmum-api.ts';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const GRADE_OPTIONS = ['A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F'];

interface XmumPortalScreenProps {
  onShowToast: (msg: string) => void;
}

export const XmumPortalScreen: React.FC<XmumPortalScreenProps> = ({ onShowToast }) => {
  const [activeTab, setActiveTab] = useState<'schedule' | 'gpa' | 'alerts'>('schedule');
  const [snapshot, setSnapshot] = useState<XmumPortalSnapshot | null>(null);
  const [notifications, setNotifications] = useState<XmumUpcomingNotification[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [hideGpa, setHideGpa] = useState(true);

  // Future GPA Calculator state
  const [baselineCgpa, setBaselineCgpa] = useState<string>('3.50');
  const [earnedCredits, setEarnedCredits] = useState<string>('60');
  const [plannedCourses, setPlannedCourses] = useState<XmumPlannedCourse[]>([
    { course_code: 'COURSE 1', course_name: 'Sample Course', credits: 3, expected_grade: 'A' },
    { course_code: 'COURSE 2', course_name: 'Sample Course 2', credits: 3, expected_grade: 'A-' },
  ]);
  const [forecast, setForecast] = useState<XmumGpaForecastResponse | null>(null);

  const loadData = async () => {
    const [snap, notifs] = await Promise.all([
      fetchXmumSnapshot(),
      fetchXmumUpcomingNotifications(),
    ]);
    if (snap) {
      setSnapshot(snap);
      if (snap.gpa.current_cgpa > 0) setBaselineCgpa(snap.gpa.current_cgpa.toFixed(2));
      if (snap.gpa.earned_credits > 0) setEarnedCredits(String(snap.gpa.earned_credits));
      if (snap.course_credits.length > 0) setPlannedCourses(snap.course_credits);
    }
    setNotifications(notifs);
  };

  useEffect(() => {
    void loadData();
  }, []);

  // Recompute GPA forecast whenever calculator inputs change
  useEffect(() => {
    const cgpaNum = parseFloat(baselineCgpa);
    const creditsNum = parseFloat(earnedCredits);
    const validCourses = plannedCourses.filter((c) => c.credits > 0);
    if (Number.isNaN(cgpaNum) || Number.isNaN(creditsNum) || validCourses.length === 0) {
      setForecast(null);
      return;
    }
    let cancelled = false;
    void forecastXmumGpa({
      current_cgpa: Math.min(4, Math.max(0, cgpaNum)),
      earned_credits: Math.max(0, creditsNum),
      planned_courses: validCourses,
    }).then((res) => {
      if (!cancelled && res) setForecast(res);
    });
    return () => {
      cancelled = true;
    };
  }, [baselineCgpa, earnedCredits, plannedCourses]);

  const handleSync = async () => {
    setIsSyncing(true);
    const res = await triggerXmumSync();
    setIsSyncing(false);
    if (!res.ok) {
      onShowToast(res.error || 'XMUM sync failed. Run python -m xmum_portal.auth first.');
      return;
    }
    if (res.snapshot) setSnapshot(res.snapshot);
    const notifs = await fetchXmumUpcomingNotifications();
    setNotifications(notifs);
    onShowToast('XMUM Portal synced successfully.');
  };

  const handleEnableBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') {
      onShowToast('Browser notifications are not supported in this environment.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      new Notification('AcademiaOS • XMUM Reminders Enabled', {
        body: 'You will be notified before upcoming lectures, finals, and evaluations.',
      });
      onShowToast('Desktop notifications enabled!');
    } else {
      onShowToast('Notification permission was not granted.');
    }
  };

  const groupedTimetable = useMemo(() => {
    const map: Record<number, typeof snapshot extends null ? never : XmumPortalSnapshot['timetable']> = {};
    for (const slot of snapshot?.timetable ?? []) {
      if (!map[slot.day_of_week]) map[slot.day_of_week] = [];
      map[slot.day_of_week].push(slot);
    }
    return map;
  }, [snapshot]);

  const addPlannedCourse = () => {
    setPlannedCourses((prev) => [
      ...prev,
      {
        course_code: `COURSE ${prev.length + 1}`,
        course_name: '',
        credits: 3,
        expected_grade: 'A',
      },
    ]);
  };

  const updatePlannedCourse = (idx: number, patch: Partial<XmumPlannedCourse>) => {
    setPlannedCourses((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
  };

  const removePlannedCourse = (idx: number) => {
    setPlannedCourses((prev) => prev.filter((_, i) => i !== idx));
  };

  return (
    <main className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
      {/* Header */}
      <div className="glass-panel rounded-3xl p-5 border border-white/70 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-slate-900 text-white flex items-center justify-center shadow-md">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-slate-900">XMUM Personal Portal</h1>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-700">
                Optional Module
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {snapshot?.last_synced_at
                ? `Last synced: ${new Date(snapshot.last_synced_at).toLocaleString()}`
                : 'Not synced yet — run python -m xmum_portal.auth to capture session cookies.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setHideGpa((v) => !v)}
            className="px-3 py-2 rounded-xl bg-white/80 hover:bg-white border border-slate-200 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
            title="Toggle GPA Privacy Blur"
          >
            {hideGpa ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>{hideGpa ? 'Show GPA' : 'Hide GPA'}</span>
          </button>

          <a
            href={getXmumIcsExportUrl()}
            download="xmum_schedule.ics"
            className="px-3 py-2 rounded-xl bg-white/80 hover:bg-white border border-slate-200 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export .ics</span>
          </a>

          <button
            onClick={() => void handleSync()}
            disabled={isSyncing}
            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-sm"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Sync Portal'}</span>
          </button>
        </div>
      </div>

      {/* Lecturer Evaluation Reminder Banner (Read-Only) */}
      {snapshot?.evaluation?.is_available && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
            <div>
              <p className="text-xs font-bold text-amber-900">Lecturer Evaluation Reminder</p>
              <p className="text-xs text-amber-800">{snapshot.evaluation.message}</p>
            </div>
          </div>
          <a
            href={snapshot.evaluation.portal_url}
            target="_blank"
            rel="noreferrer"
            className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
          >
            <span>Open Portal</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {/* Quick Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="glass-panel rounded-2xl p-4 border border-white/70">
          <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Current CGPA</p>
          <p className={`text-2xl font-bold text-slate-900 mt-1 transition-all ${hideGpa ? 'blur-sm select-none' : ''}`}>
            {snapshot?.gpa?.current_cgpa ? snapshot.gpa.current_cgpa.toFixed(2) : '—'}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {snapshot?.gpa?.earned_credits ? `${snapshot.gpa.earned_credits} earned credits` : 'Sync or enter in calculator'}
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-4 border border-white/70">
          <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Weekly Classes</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{snapshot?.timetable?.length ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">Timetable slots synced</p>
        </div>

        <div className="glass-panel rounded-2xl p-4 border border-white/70">
          <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">Upcoming Finals</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{snapshot?.finals?.length ?? 0}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {snapshot?.finals?.length ? 'Exam schedule available' : 'Not published yet'}
          </p>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="flex items-center gap-2">
        {[
          { id: 'schedule', label: 'Timetable & Finals', icon: Calendar },
          { id: 'gpa', label: 'Future GPA Calculator', icon: Calculator },
          { id: 'alerts', label: `Reminders (${notifications.length})`, icon: Bell },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as typeof activeTab)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-white/70 hover:bg-white text-slate-600 border border-slate-200/80'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: Timetable & Finals */}
      {activeTab === 'schedule' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2 glass-panel rounded-3xl p-5 border border-white/70 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Weekly Timetable</h2>
            {(snapshot?.timetable?.length ?? 0) === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No timetable slots synced yet. Capture your portal HTML snapshot with{' '}
                <code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800">python -m xmum_portal.auth</code>{' '}
                so we can wire the exact selectors.
              </p>
            ) : (
              <div className="space-y-3">
                {Object.entries(groupedTimetable).map(([dayIdx, slots]) => (
                  <div key={dayIdx} className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      {DAY_NAMES[Number(dayIdx)] ?? `Day ${dayIdx}`}
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {slots.map((slot, i) => (
                        <div
                          key={`${slot.course_code}-${i}`}
                          className="rounded-2xl bg-white/85 border border-slate-200/70 p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-900">{slot.course_code}</span>
                            <span className="text-[11px] font-medium text-slate-600 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {slot.start_time}–{slot.end_time}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 mt-0.5 truncate">{slot.course_name}</p>
                          <p className="text-[11px] text-slate-500 mt-1">
                            {slot.venue || 'TBA'} • {slot.class_type}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="glass-panel rounded-3xl p-5 border border-white/70 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Upcoming Finals</h2>
            {(snapshot?.finals?.length ?? 0) === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No final exam schedule available yet. When XMUM publishes finals, they will appear here with countdown reminders.
              </p>
            ) : (
              <div className="space-y-2.5">
                {snapshot?.finals.map((exam, i) => (
                  <div
                    key={`${exam.course_code}-${i}`}
                    className="rounded-2xl bg-rose-50/70 border border-rose-200/70 p-3"
                  >
                    <p className="text-xs font-bold text-rose-950">{exam.course_code}</p>
                    <p className="text-xs text-rose-900 mt-0.5">{exam.course_name}</p>
                    <p className="text-[11px] text-rose-700 mt-1 font-medium">
                      {exam.exam_date} • {exam.start_time}–{exam.end_time}
                    </p>
                    <p className="text-[11px] text-rose-600 mt-0.5">
                      {exam.venue || 'Venue TBA'}
                      {exam.seat_number ? ` • Seat ${exam.seat_number}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Future GPA / CGPA Calculator */}
      {activeTab === 'gpa' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2 glass-panel rounded-3xl p-5 border border-white/70 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Future GPA / CGPA Simulator</h2>
              <button
                onClick={addPlannedCourse}
                className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Course</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[11px] font-semibold text-slate-600">Current CGPA</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="4"
                  value={baselineCgpa}
                  onChange={(e) => setBaselineCgpa(e.target.value)}
                  className="mt-1 w-full rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs text-slate-900"
                />
              </label>
              <label className="block">
                <span className="text-[11px] font-semibold text-slate-600">Earned Credits So Far</span>
                <input
                  type="number"
                  step="1"
                  min="0"
                  value={earnedCredits}
                  onChange={(e) => setEarnedCredits(e.target.value)}
                  className="mt-1 w-full rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs text-slate-900"
                />
              </label>
            </div>

            <div className="space-y-2">
              {plannedCourses.map((course, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-12 gap-2 items-center bg-white/80 border border-slate-200/70 rounded-2xl p-2.5"
                >
                  <input
                    type="text"
                    value={course.course_code}
                    onChange={(e) => updatePlannedCourse(idx, { course_code: e.target.value })}
                    placeholder="Course Code"
                    className="col-span-4 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    min="1"
                    max="12"
                    step="0.5"
                    value={course.credits}
                    onChange={(e) =>
                      updatePlannedCourse(idx, { credits: parseFloat(e.target.value) || 0 })
                    }
                    className="col-span-3 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-xs"
                    title="Credit Hours"
                  />
                  <select
                    value={course.expected_grade}
                    onChange={(e) => updatePlannedCourse(idx, { expected_grade: e.target.value })}
                    className="col-span-4 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-xs font-semibold"
                  >
                    {GRADE_OPTIONS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                  <button
                    onClick={() => removePlannedCourse(idx)}
                    className="col-span-1 flex items-center justify-center text-slate-400 hover:text-rose-600 cursor-pointer"
                    title="Remove course"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="glass-panel rounded-3xl p-5 border border-white/70 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">Projected Result</h2>
            {forecast ? (
              <div className="space-y-3">
                <div className="rounded-2xl bg-slate-900 text-white p-4">
                  <p className="text-[11px] text-slate-300 uppercase tracking-wide">Projected New CGPA</p>
                  <p className="text-3xl font-bold mt-1">{forecast.projected_cgpa.toFixed(3)}</p>
                  <p
                    className={`text-xs font-semibold mt-1 ${
                      forecast.cgpa_delta >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {forecast.cgpa_delta >= 0 ? '+' : ''}
                    {forecast.cgpa_delta.toFixed(3)} from {forecast.baseline_cgpa.toFixed(2)}
                  </p>
                </div>

                <div className="rounded-2xl bg-white/85 border border-slate-200/70 p-3.5 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Semester GPA</span>
                    <span className="font-bold text-slate-900">{forecast.projected_semester_gpa.toFixed(3)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Planned Credits</span>
                    <span className="font-semibold text-slate-800">{forecast.planned_credits}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Total Credits After</span>
                    <span className="font-semibold text-slate-800">{forecast.total_credits_after}</span>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Enter your current CGPA, earned credits, and planned courses to simulate your future CGPA.
              </p>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Notifications & Reminders */}
      {activeTab === 'alerts' && (
        <div className="glass-panel rounded-3xl p-5 border border-white/70 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Lecture, Finals & Evaluation Reminders</h2>
              <p className="text-xs text-slate-500">
                Checks lectures starting within 30 mins, finals within 14 days, and open evaluation windows.
              </p>
            </div>
            <button
              onClick={() => void handleEnableBrowserNotifications()}
              className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>Enable Desktop Alerts</span>
            </button>
          </div>

          {notifications.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">
              No imminent lectures, finals, or evaluation alerts right now.
            </p>
          ) : (
            <div className="space-y-2.5">
              {notifications.map((n, idx) => (
                <div
                  key={idx}
                  className={`rounded-2xl p-3.5 border ${
                    n.urgency === 'urgent'
                      ? 'bg-rose-50 border-rose-200'
                      : 'bg-amber-50 border-amber-200'
                  }`}
                >
                  <p className="text-xs font-bold text-slate-900">{n.title}</p>
                  <p className="text-xs text-slate-700 mt-0.5">{n.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </main>
  );
};
