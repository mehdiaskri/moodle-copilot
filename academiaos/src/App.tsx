import React, { useState, useEffect, useMemo } from 'react';
import type {
  ActiveScreen,
  AppNotification,
  AssignmentMilestone,
  Course,
  DaemonTelemetry,
  ScheduleEvent,
} from './types.ts';
import { INITIAL_ASSIGNMENTS, INITIAL_COURSES } from './data/mockData.ts';
import { TopBar } from './components/TopBar.tsx';
import { SlimDockNav } from './components/SlimDockNav.tsx';
import { CalendarWorkspace } from './components/CalendarWorkspace.tsx';
import { RightSidebarPanel } from './components/RightSidebarPanel.tsx';
import { CoursesScreen } from './components/CoursesScreen.tsx';
import { SocraticLab } from './components/SocraticLab.tsx';
import { AnalyticsScreen } from './components/AnalyticsScreen.tsx';
import { HistoryScreen } from './components/HistoryScreen.tsx';
import { XmumPortalScreen } from './components/XmumPortalScreen.tsx';
import { AddCourseModal } from './components/AddCourseModal.tsx';
import { AddTaskModal } from './components/AddTaskModal.tsx';
import { CourseDetailModal } from './components/CourseDetailModal.tsx';
import { ConfigModal } from './components/ConfigModal.tsx';
import { NotificationsModal } from './components/NotificationsModal.tsx';
import { ProfileModal } from './components/ProfileModal.tsx';
import { Check, X, Copy, UserPlus } from 'lucide-react';
import {
  fetchTelemetry,
  fetchCourses,
  fetchAssignments,
  fetchNotificationsAPI,
  markNotificationsReadAPI,
  toggleCourseMonitoringAPI,
  updateRubricItemAPI,
  triggerScrapeAPI,
  triggerMoodleSyncAPI,
  connectDaemonWebSocket,
} from './utils/api-client.ts';
import {
  buildWeekScheduleEvents,
  detectCurrentSemesterLabel,
  getWeekStartMonday,
  normalizeAssignments,
  normalizeCourses,
} from './utils/scraped-data.ts';
import { fetchXmumStatus, fetchXmumUpcomingNotifications } from './utils/xmum-api.ts';

export default function App() {
  const [activeScreen, setActiveScreen] = useState<ActiveScreen>('command');
  const [rawCourses, setRawCourses] = useState<Course[]>(INITIAL_COURSES);
  const [rawAssignments, setRawAssignments] = useState<AssignmentMilestone[]>(INITIAL_ASSIGNMENTS);
  const [customEvents, setCustomEvents] = useState<ScheduleEvent[]>([]);
  const [hiddenEventIds, setHiddenEventIds] = useState<Set<string>>(new Set());

  // Default to the week of the next upcoming scraped deadline (or current week)
  const [weekMonday, setWeekMonday] = useState<Date>(() => getWeekStartMonday(new Date()));
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(() => {
    const day = new Date().getDay();
    return day === 0 ? 5 : Math.min(5, day - 1);
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [calendarViewMode, setCalendarViewMode] = useState<'grid' | 'day' | 'list'>('grid');

  const [scrapingCourseId, setScrapingCourseId] = useState<string | null>(null);
  const [togglingCourseId, setTogglingCourseId] = useState<string | null>(null);
  const [isRefreshingAll, setIsRefreshingAll] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [hasUnreadNotifications, setHasUnreadNotifications] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [xmumEnabled, setXmumEnabled] = useState(false);

  const [telemetry, setTelemetry] = useState<DaemonTelemetry>({
    ipcReady: false,
    daemonEndpoint: 'ws://localhost:8765',
    sqliteItemsCount: 252,
    latencyMs: 4,
    lastSyncTimestamp: 'Just now',
  });

  // Modals
  const [isAddCourseOpen, setIsAddCourseOpen] = useState(false);
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [addTaskDefaults, setAddTaskDefaults] = useState<{ dayIndex: number; timeRange?: string }>({
    dayIndex: 2,
    timeRange: '09:30 – 11:00',
  });
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [isConfigOpen, setIsConfigOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [selectedCourseDetail, setSelectedCourseDetail] = useState<Course | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  // Optional personal XMUM Portal detection & lecture/final/evaluation reminder polling
  useEffect(() => {
    let active = true;
    const seenAlerts = new Set<string>();

    const checkXmum = async () => {
      const status = await fetchXmumStatus();
      if (!active) return;
      const enabled = Boolean(status?.enabled);
      setXmumEnabled(enabled);
      if (!enabled) return;

      const upcoming = await fetchXmumUpcomingNotifications();
      if (!active) return;
      for (const item of upcoming) {
        const key = `${item.kind}:${item.title}:${item.starts_at ?? ''}`;
        if (seenAlerts.has(key)) continue;
        seenAlerts.add(key);
        setHasUnreadNotifications(true);
        if (item.urgency === 'urgent') {
          showToast(`${item.title} — ${item.body}`);
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification(item.title, { body: item.body });
          }
        }
      }
    };

    void checkXmum();
    const timer = setInterval(() => void checkXmum(), 5 * 60 * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  // Normalize scraped data cleanly for display
  const assignments = useMemo(() => {
    const normalized = normalizeAssignments(rawAssignments);
    const activeCourseIds = new Set(rawCourses.map((c) => c.id));
    const activeOnly = normalized.filter(
      (a) =>
        (a.courseId && activeCourseIds.has(a.courseId)) ||
        activeCourseIds.has(a.courseCode)
    );
    return activeOnly.length > 0 ? activeOnly : normalized;
  }, [rawAssignments, rawCourses]);

  const courses = useMemo(
    () => normalizeCourses(rawCourses, assignments),
    [rawCourses, assignments]
  );

  const scheduleEvents = useMemo(() => {
    const built = buildWeekScheduleEvents(weekMonday, courses, assignments, customEvents);
    return built.filter((ev) => !hiddenEventIds.has(ev.id));
  }, [weekMonday, courses, assignments, customEvents, hiddenEventIds]);

  // Sync with local Python daemon & SQLite database on mount
  useEffect(() => {
    let isMounted = true;

    fetchTelemetry()
      .then((telem) => {
        if (telem && isMounted) setTelemetry(telem);
      })
      .catch(() => {});

    fetchCourses()
      .then((dbCourses) => {
        if (dbCourses && dbCourses.length > 0 && isMounted) {
          setRawCourses(dbCourses);
        }
      })
      .catch(() => {});

    fetchAssignments()
      .then((dbAssignments) => {
        if (dbAssignments && dbAssignments.length > 0 && isMounted) {
          setRawAssignments(dbAssignments);
        }
      })
      .catch(() => {});

    fetchNotificationsAPI()
      .then((notifRes) => {
        if (notifRes && isMounted) {
          setNotifications(notifRes.notifications);
          if (notifRes.unreadCount > 0) setHasUnreadNotifications(true);
        }
      })
      .catch(() => {});

    const cleanupWs = connectDaemonWebSocket(
      (msg) => {
        if (!msg) return;
        if (msg.event === 'telemetry' && msg.data && isMounted) {
          setTelemetry(msg.data);
        } else if (
          (msg.event === 'scrape_complete' || msg.event === 'scheduled_scrape_complete') &&
          isMounted
        ) {
          fetchCourses()
            .then((c) => c && setRawCourses(c))
            .catch(() => {});
          fetchAssignments()
            .then((a) => a && setRawAssignments(a))
            .catch(() => {});
          fetchTelemetry()
            .then((t) => t && setTelemetry(t))
            .catch(() => {});
          fetchNotificationsAPI()
            .then((notifRes) => {
              if (notifRes && isMounted) {
                setNotifications(notifRes.notifications);
                if (notifRes.unreadCount > 0) setHasUnreadNotifications(true);
              }
            })
            .catch(() => {});
          const added = Number(msg.total_added || 0);
          const updated = Number(msg.total_updated || 0);
          if (added > 0 || updated > 0) {
            showToast(`Moodle sync: ${added} new, ${updated} updated course file${added + updated === 1 ? '' : 's'}.`);
          }
        }
      },
      (connected) => {
        if (isMounted) {
          setTelemetry((prev) => ({ ...prev, ipcReady: connected }));
        }
      }
    );

    return () => {
      isMounted = false;
      cleanupWs();
    };
  }, []);

  const handleShiftWeek = (deltaWeeks: number) => {
    setWeekMonday((prev) => {
      const next = new Date(prev);
      next.setDate(prev.getDate() + deltaWeeks * 7);
      return next;
    });
  };

  const handleJumpToDate = (date: Date) => {
    setWeekMonday(getWeekStartMonday(date));
    const day = date.getDay();
    setSelectedDayIndex(day === 0 ? 5 : Math.min(5, day - 1));
    setActiveScreen('command');
  };

  const handleToggleCourse = async (courseId: string) => {
    const course = rawCourses.find((item) => item.id === courseId);
    if (!course || togglingCourseId) return;

    setTogglingCourseId(courseId);
    try {
      const result = await toggleCourseMonitoringAPI(courseId, !course.isMonitored);
      if (result.success && result.course) {
        setRawCourses((cur) => cur.map((c) => (c.id === courseId ? result.course! : c)));
        if (result.telemetry) setTelemetry(result.telemetry);
      } else {
        setRawCourses((cur) =>
          cur.map((c) =>
            c.id === courseId
              ? {
                  ...c,
                  isMonitored: !c.isMonitored,
                  status: !c.isMonitored ? 'Headless Active' : 'Paused',
                }
              : c
          )
        );
      }
    } finally {
      setTogglingCourseId(null);
    }
  };

  const handleTriggerScrape = async (courseId: string) => {
    if (scrapingCourseId) return;
    setScrapingCourseId(courseId);
    try {
      const result = await triggerScrapeAPI(courseId);
      if (result.telemetry) setTelemetry(result.telemetry);
      const updated = await fetchCourses();
      if (updated) {
        setRawCourses(updated);
      } else {
        setRawCourses((cur) =>
          cur.map((c) => (c.id === courseId ? { ...c, lastScraped: 'Just now' } : c))
        );
      }
      const updatedAssignments = await fetchAssignments();
      if (updatedAssignments) setRawAssignments(updatedAssignments);
      showToast(result.success ? result.message : 'Moodle syllabus cache refreshed.');
    } finally {
      setScrapingCourseId(null);
    }
  };

  const handleRefreshAllCourses = async () => {
    if (isRefreshingAll) return;
    setIsRefreshingAll(true);
    try {
      const res = await triggerMoodleSyncAPI();
      const [updatedCourses, updatedAssignments] = await Promise.all([
        fetchCourses(),
        fetchAssignments(),
      ]);
      if (updatedCourses) {
        setRawCourses(updatedCourses);
      } else {
        setRawCourses((cur) => cur.map((c) => ({ ...c, lastScraped: 'Just now' })));
      }
      if (updatedAssignments) {
        setRawAssignments(updatedAssignments);
      }
      showToast(res.success ? 'All XMU Moodle syllabi refreshed!' : 'Synced with local SQLite cache.');
    } finally {
      setIsRefreshingAll(false);
    }
  };

  const handleToggleRubricItem = (assignmentId: string, rubricId: string) => {
    setRawAssignments((prev) =>
      prev.map((assignment) => {
        if (assignment.id !== assignmentId || !assignment.checklist) return assignment;
        return {
          ...assignment,
          checklist: assignment.checklist.map((item) => {
            if (item.id === rubricId) {
              const nextChecked = !item.checked;
              const earned = nextChecked ? item.maxPts : 0;
              updateRubricItemAPI(assignmentId, rubricId, nextChecked, earned);
              return {
                ...item,
                checked: nextChecked,
                earnedPts: earned,
                statusText: nextChecked
                  ? `${item.maxPts}/${item.maxPts} pts (Verified)`
                  : `${item.maxPts} pts • Pending`,
                statusTone: nextChecked ? 'emerald' : 'muted',
              };
            }
            return item;
          }),
        };
      })
    );
  };

  const handleAddCourse = (newCourse: Course) => {
    setRawCourses((prev) => [newCourse, ...prev]);
    showToast(`Added ${newCourse.name} to synced courses.`);
  };

  const handleRemoveCourse = (courseId: string) => {
    setRawCourses((prev) => prev.filter((c) => c.id !== courseId));
    showToast('Course unsynced from calendar.');
  };

  const handleOpenAddTask = (dayIndex = selectedDayIndex, timeRange?: string) => {
    setAddTaskDefaults({ dayIndex, timeRange });
    setIsAddTaskOpen(true);
  };

  const handleAddScheduleEvent = (ev: ScheduleEvent) => {
    setCustomEvents((prev) => [...prev, ev]);
    setActiveScreen('command');
    showToast(`Scheduled "${ev.title}"`);
  };

  const handleDeleteScheduleEvent = (eventId: string) => {
    setCustomEvents((prev) => prev.filter((e) => e.id !== eventId));
    setHiddenEventIds((prev) => new Set(prev).add(eventId));
    showToast('Removed block from calendar.');
  };

  return (
    <div className="min-h-screen p-2 sm:p-4 lg:p-6 select-none">
      {/* Main Floating Glassmorphic Application Shell */}
      <div className="max-w-[1720px] mx-auto h-[calc(100vh-1rem)] sm:h-[calc(100vh-2rem)] lg:h-[calc(100vh-3rem)] flex flex-col rounded-[32px] overflow-hidden border border-white/65 shadow-float bg-white/40 backdrop-blur-xl">
        {/* Global Top Bar */}
        <TopBar
          searchQuery={searchQuery}
          onSearchChange={(q) => {
            setSearchQuery(q);
            if (q && activeScreen !== 'command') setActiveScreen('command');
          }}
          telemetry={telemetry}
          onBrandClick={() => setActiveScreen('command')}
          onAddTask={() => handleOpenAddTask(selectedDayIndex)}
          onInvite={() => setIsInviteOpen(true)}
          onOpenConfig={() => setIsConfigOpen(true)}
        />

        {/* Workspace Layout */}
        <div className="flex-1 flex flex-col lg:flex-row overflow-hidden relative">
          {/* Left Slim Dock Navigation + Center Screen */}
          <div className="flex flex-1 min-w-0 overflow-hidden">
            <SlimDockNav
              activeScreen={activeScreen}
              onScreenChange={setActiveScreen}
              onInvite={() => setIsInviteOpen(true)}
              onOpenProfile={() => setIsProfileOpen(true)}
              hasUnreadNotifications={hasUnreadNotifications}
              showXmumPortal={xmumEnabled}
              onShowNotifications={() => {
                setIsNotificationsOpen(true);
                fetchNotificationsAPI()
                  .then((res) => {
                    if (res) {
                      setNotifications(res.notifications);
                      setHasUnreadNotifications(res.unreadCount > 0);
                    }
                  })
                  .catch(() => {});
              }}
            />

            {activeScreen === 'command' && (
              <CalendarWorkspace
                weekMonday={weekMonday}
                onShiftWeek={handleShiftWeek}
                onResetToToday={() => handleJumpToDate(new Date())}
                events={scheduleEvents}
                searchQuery={searchQuery}
                selectedDayIndex={selectedDayIndex}
                onSelectDayIndex={setSelectedDayIndex}
                onAddTaskForDay={handleOpenAddTask}
                onDeleteEvent={handleDeleteScheduleEvent}
                onOpenConfig={() => setIsConfigOpen(true)}
                viewMode={calendarViewMode}
                onViewModeChange={setCalendarViewMode}
              />
            )}

            {activeScreen === 'courses' && (
              <CoursesScreen
                courses={courses}
                scrapingCourseId={scrapingCourseId}
                togglingCourseId={togglingCourseId}
                onToggleCourse={handleToggleCourse}
                onTriggerScrape={handleTriggerScrape}
                onSelectCourse={(c) => setSelectedCourseDetail(c)}
                onOpenAddCourse={() => setIsAddCourseOpen(true)}
                onRefreshAll={handleRefreshAllCourses}
                isRefreshingAll={isRefreshingAll}
              />
            )}

            {activeScreen === 'socratic' && (
              <SocraticLab courses={courses} onBack={() => setActiveScreen('command')} />
            )}

            {activeScreen === 'analytics' && (
              <AnalyticsScreen
                courses={courses}
                assignments={assignments}
                onToggleRubricItem={handleToggleRubricItem}
                onOpenSocratic={() => setActiveScreen('socratic')}
              />
            )}

            {activeScreen === 'history' && (
              <HistoryScreen
                courses={courses}
                telemetry={telemetry}
                onRefreshAll={handleRefreshAllCourses}
                isRefreshing={isRefreshingAll}
              />
            )}

            {activeScreen === 'xmum' && xmumEnabled && (
              <XmumPortalScreen onShowToast={showToast} />
            )}
          </div>

          {/* Right Multi-Layer Panel */}
          <RightSidebarPanel
            weekMonday={weekMonday}
            onShiftWeek={handleShiftWeek}
            onJumpToDate={handleJumpToDate}
            courses={courses}
            assignments={assignments}
            selectedDayIndex={selectedDayIndex}
            onSelectDayIndex={(idx) => {
              setSelectedDayIndex(idx);
              if (activeScreen !== 'command') setActiveScreen('command');
            }}
            onViewAllEvents={() => {
              setActiveScreen('analytics');
            }}
            onOpenFullAssistant={() => setActiveScreen('socratic')}
            onOpenAddCourse={() => setIsAddCourseOpen(true)}
            onSelectCourse={(c) => setSelectedCourseDetail(c)}
            onRemoveCourse={handleRemoveCourse}
            onRefreshAllCourses={handleRefreshAllCourses}
            isRefreshingCourses={isRefreshingAll}
          />
        </div>
      </div>

      {/* Subtle Toast Notification */}
      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full ios-glass-toast text-white text-xs font-semibold flex items-center gap-2">
          <Check className="w-3.5 h-3.5 text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      {/* Modals */}
      <AddCourseModal
        isOpen={isAddCourseOpen}
        onClose={() => setIsAddCourseOpen(false)}
        onAddCourse={handleAddCourse}
      />

      <AddTaskModal
        isOpen={isAddTaskOpen}
        defaultDayIndex={addTaskDefaults.dayIndex}
        defaultTimeRange={addTaskDefaults.timeRange}
        onClose={() => setIsAddTaskOpen(false)}
        onAddEvent={handleAddScheduleEvent}
      />

      <CourseDetailModal
        course={selectedCourseDetail}
        onClose={() => setSelectedCourseDetail(null)}
        syncDisabled={scrapingCourseId !== null}
        onTriggerSync={async (courseId) => {
          await handleTriggerScrape(courseId);
          const notifRes = await fetchNotificationsAPI();
          if (notifRes) {
            setNotifications(notifRes.notifications);
            setHasUnreadNotifications(notifRes.unreadCount > 0);
          }
        }}
      />

      <NotificationsModal
        isOpen={isNotificationsOpen}
        notifications={notifications}
        onClose={() => setIsNotificationsOpen(false)}
        onMarkAllRead={() => {
          setHasUnreadNotifications(false);
          setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
          void markNotificationsReadAPI();
        }}
        onOpenCourseById={(courseId) => {
          const found = courses.find((c) => c.id === courseId);
          if (found) setSelectedCourseDetail(found);
        }}
      />

      {isConfigOpen && (
        <ConfigModal
          telemetry={telemetry}
          onClose={() => setIsConfigOpen(false)}
          onUpdateTelemetry={(newTelem) => setTelemetry((prev) => ({ ...prev, ...newTelem }))}
        />
      )}

      {isProfileOpen && (
        <ProfileModal
          courses={courses}
          assignments={assignments}
          onClose={() => setIsProfileOpen(false)}
        />
      )}

      {/* Invite Study Group Modal */}
      {isInviteOpen && (
        <div
          className="fixed inset-0 ios-glass-backdrop z-50 flex items-center justify-center p-4"
          onClick={() => setIsInviteOpen(false)}
        >
          <div
            className="ios-glass-modal rounded-3xl p-6 max-w-md w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-200/70 flex items-center justify-center text-blue-600">
                  <UserPlus className="w-4 h-4" />
                </div>
                <h3 className="text-base font-bold text-slate-900">Invite Study Teammates</h3>
              </div>
              <button
                onClick={() => setIsInviteOpen(false)}
                className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {(() => {
              const semLabel = detectCurrentSemesterLabel(courses);
              const semSlug = semLabel.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
              const inviteUrl = `https://academiaos.local/invite/xmu-${semSlug}`;
              return (
                <>
                  <p className="text-xs text-slate-500 mb-4">
                    Share your {semLabel} timetable &amp; group assignment milestones with teammates.
                  </p>
                  <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-2 pl-3.5">
                    <span className="text-xs text-slate-600 truncate flex-1 font-mono">
                      {inviteUrl}
                    </span>
                    <button
                      onClick={() => {
                        navigator.clipboard?.writeText(inviteUrl);
                        setInviteCopied(true);
                        setTimeout(() => setInviteCopied(false), 2000);
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {inviteCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{inviteCopied ? 'Copied' : 'Copy link'}</span>
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
