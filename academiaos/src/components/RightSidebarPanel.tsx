import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  BookOpen,
  CalendarClock,
  SlidersHorizontal,
  Play,
  Pause,
  Paperclip,
  Mic,
  Send,
  Plus,
  Trash2,
  Check,
  RefreshCw,
  RotateCcw,
  Maximize2,
  Loader2,
} from 'lucide-react';
import type { AssignmentMilestone, Course } from '../types.ts';
import { sendSocraticQueryAPI } from '../utils/api-client.ts';
import { MathMarkdown } from './MathMarkdown.tsx';
import { formatCourseDisplay, formatShortDueDate, formatDueTime, toDateKey } from '../utils/scraped-data.ts';

interface RightSidebarPanelProps {
  weekMonday: Date;
  onShiftWeek: (delta: number) => void;
  onJumpToDate: (date: Date) => void;
  courses: Course[];
  assignments: AssignmentMilestone[];
  selectedDayIndex: number;
  onSelectDayIndex: (idx: number) => void;
  onViewAllEvents: () => void;
  onOpenFullAssistant: () => void;
  onOpenAddCourse: () => void;
  onSelectCourse: (course: Course) => void;
  onRemoveCourse: (courseId: string) => void;
  onRefreshAllCourses: () => void;
  isRefreshingCourses: boolean;
}

interface QuickChatMsg {
  id: string;
  sender: 'user' | 'assistant' | 'audio' | 'followup';
  text?: string;
}

const WAVE_HEIGHTS = [10, 18, 14, 8, 20, 12, 16, 22, 10, 6];

const UPCOMING_THEMES = [
  {
    bg: 'bg-pastel-emerald/60 border-pastel-emerald-border/80',
    iconBg: 'bg-emerald-100 text-emerald-700',
    Icon: FileText,
  },
  {
    bg: 'bg-pastel-amber/60 border-pastel-amber-border/80',
    iconBg: 'bg-amber-100 text-amber-700',
    Icon: CalendarClock,
  },
  {
    bg: 'bg-pastel-purple/60 border-pastel-purple-border/80',
    iconBg: 'bg-purple-100 text-purple-700',
    Icon: BookOpen,
  },
];

export const RightSidebarPanel: React.FC<RightSidebarPanelProps> = ({
  weekMonday,
  onShiftWeek,
  onJumpToDate,
  courses,
  assignments,
  selectedDayIndex,
  onSelectDayIndex,
  onViewAllEvents,
  onOpenFullAssistant,
  onOpenAddCourse,
  onSelectCourse,
  onRemoveCourse,
  onRefreshAllCourses,
  isRefreshingCourses,
}) => {
  const [isPlayingAudio, setIsPlayingAudio] = useState(true);
  const [chatInput, setChatInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const activeCourseCodes = useMemo(
    () => courses.slice(0, 4).map((c) => formatCourseDisplay(c).code),
    [courses]
  );

  const [chatMessages, setChatMessages] = useState<QuickChatMsg[]>(() => {
    const firstDue = assignments[0];
    const deadlineSummary = firstDue
      ? `Next up: ${firstDue.title} (${formatShortDueDate(firstDue.dueDateISO)}). Want me to block study time?`
      : 'Ask me about your synced Moodle deadlines, lecture slides, or exam prep!';
    return [
      { id: 'm1', sender: 'user', text: 'What Moodle deadlines are coming up next?' },
      { id: 'm2', sender: 'assistant', text: deadlineSummary },
      { id: 'm3', sender: 'audio' },
      {
        id: 'm4',
        sender: 'followup',
        text: "Sure. I'll balance your active semester lectures with focused assignment blocks.",
      },
    ];
  });

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [chatMessages, isSending]);

  const monthTitle = useMemo(
    () =>
      weekMonday.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      }),
    [weekMonday]
  );

  // Build 7-day strip (Mon–Sun) with real deadline indicator dots
  const miniCalDays = useMemo(() => {
    const deadlineKeys = new Set(
      assignments
        .map((a) => {
          const d = new Date(a.dueDateISO);
          return Number.isNaN(d.getTime()) ? '' : toDateKey(d);
        })
        .filter(Boolean)
    );

    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekMonday);
      d.setDate(weekMonday.getDate() + i);
      const key = toDateKey(d);
      const hasDeadline = deadlineKeys.has(key);
      const dots: string[] = [];
      if (hasDeadline) dots.push('bg-rose-500');
      if (i < 5) dots.push(i % 2 === 0 ? 'bg-purple-500' : 'bg-cyan-400');
      return {
        dayNum: d.getDate(),
        dayIdx: Math.min(5, i),
        isSun: i === 6,
        weekend: i >= 5,
        dots,
      };
    });
  }, [weekMonday, assignments]);

  // Top 3 real upcoming scraped assignments (falls back to most recent if all past)
  const upcomingAssignments = useMemo(() => {
    const now = Date.now();
    const sorted = [...assignments].sort(
      (a, b) => new Date(a.dueDateISO).getTime() - new Date(b.dueDateISO).getTime()
    );
    const future = sorted.filter((a) => new Date(a.dueDateISO).getTime() >= now);
    return (future.length > 0 ? future : sorted.slice(-3).reverse()).slice(0, 3);
  }, [assignments]);

  const handleSendQuickChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed || isSending) return;

    const historyPayload = chatMessages
      .filter((m) => m.text && m.sender !== 'audio')
      .slice(-10)
      .map((m) => ({
        role: (m.sender === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
        text: m.text!,
      }));

    setChatInput('');
    setChatMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, sender: 'user', text: trimmed },
    ]);
    setIsSending(true);

    try {
      const res = await sendSocraticQueryAPI(
        trimmed,
        'general',
        'gemini-3.5-flash-lite',
        historyPayload,
        { surface: 'sidebar', isPlanMode: false }
      );
      const courseListText =
        activeCourseCodes.length > 0 ? activeCourseCodes.join(', ') : 'your synced Moodle courses';
      const reply =
        res?.reply?.trim() ||
        `I checked your synced Moodle courses (${courseListText}). Start the local daemon for full AI answers grounded in your scraped materials.`;
      setChatMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, sender: 'assistant', text: reply },
      ]);
    } catch {
      const nextDue = upcomingAssignments[0];
      const fallbackText = nextDue
        ? `Your next scraped Moodle deadline is ${nextDue.title} (${formatShortDueDate(nextDue.dueDateISO)}). Click any upcoming card to jump to its week!`
        : 'Click any upcoming assignment card or synced subject to explore your course materials!';
      setChatMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          sender: 'assistant',
          text: fallbackText,
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const getCourseDotColor = (course: Course, index: number) => {
    const color = course.accentColor;
    if (color === 'blue' || (!color && index % 5 === 0))
      return { dot: 'bg-sky-500', text: 'text-sky-800', hover: 'hover:border-sky-300' };
    if (color === 'purple' || (!color && index % 5 === 1))
      return { dot: 'bg-purple-500', text: 'text-purple-800', hover: 'hover:border-purple-300' };
    if (color === 'emerald' || (!color && index % 5 === 2))
      return { dot: 'bg-emerald-500', text: 'text-emerald-800', hover: 'hover:border-emerald-300' };
    if (color === 'amber' || (!color && index % 5 === 3))
      return { dot: 'bg-amber-500', text: 'text-amber-800', hover: 'hover:border-amber-300' };
    return { dot: 'bg-rose-500', text: 'text-rose-800', hover: 'hover:border-rose-300' };
  };

  return (
    <aside className="w-full lg:w-80 xl:w-96 glass-panel border-t lg:border-t-0 lg:border-l border-white/60 flex flex-col shrink-0 overflow-y-auto">
      {/* LAYER 1: Mini Calendar & Real Upcoming Scraped Deadlines */}
      <div className="p-5 border-b border-white/70">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-bold text-slate-900 text-sm">{monthTitle}</h2>
          <div className="flex items-center gap-1">
            <button
              aria-label="Previous week"
              onClick={() => onShiftWeek(-1)}
              className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-white transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              aria-label="Next week"
              onClick={() => onShiftWeek(1)}
              className="w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-800 hover:bg-white transition-colors cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Mini Calendar Matrix */}
        <div className="grid grid-cols-7 text-center gap-1 mb-2 text-[11px]">
          <span className="text-slate-400 font-medium py-1">Mon</span>
          <span className="text-slate-400 font-medium py-1">Tue</span>
          <span className="text-slate-400 font-medium py-1">Wed</span>
          <span className="text-slate-400 font-medium py-1">Thu</span>
          <span className="text-slate-400 font-medium py-1">Fri</span>
          <span className="text-rose-400 font-medium py-1">Sat</span>
          <span className="text-rose-400 font-medium py-1">Sun</span>

          {miniCalDays.map((d, i) => {
            const isActive = !d.isSun && d.dayIdx === selectedDayIndex;
            return (
              <button
                key={i}
                onClick={() => onSelectDayIndex(d.dayIdx)}
                className={`py-1.5 flex flex-col items-center rounded-lg transition-colors cursor-pointer ${
                  isActive ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200/80' : 'hover:bg-white/70'
                }`}
              >
                <span
                  className={`${
                    isActive
                      ? 'text-blue-700 font-bold'
                      : d.weekend
                      ? 'text-rose-400 font-medium'
                      : 'text-slate-800 font-semibold'
                  }`}
                >
                  {d.dayNum}
                </span>
                <div className="flex gap-0.5 mt-0.5 h-1.5 items-center">
                  {d.dots.map((dot, idx) => (
                    <span key={idx} className={`w-1 h-1 rounded-full ${dot}`} />
                  ))}
                </div>
              </button>
            );
          })}
        </div>

        {/* Upcoming Scraped Deadlines */}
        <div className="mt-4 pt-4 border-t border-slate-200/60">
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-bold text-slate-800">Upcoming deadlines</span>
            <button
              onClick={onViewAllEvents}
              className="text-[11px] text-blue-600 hover:underline font-medium cursor-pointer"
            >
              View all
            </button>
          </div>
          <div className="space-y-2">
            {upcomingAssignments.map((assign, idx) => {
              const theme = UPCOMING_THEMES[idx % UPCOMING_THEMES.length];
              const Icon = theme.Icon;
              const code = assign.subjectCode || assign.courseCode;
              const dueDate = new Date(assign.dueDateISO);
              return (
                <button
                  key={assign.id}
                  onClick={() => {
                    if (!Number.isNaN(dueDate.getTime())) {
                      onJumpToDate(dueDate);
                    }
                  }}
                  className={`w-full text-left flex items-center gap-3 p-2 rounded-xl border transition-all hover:shadow-sm cursor-pointer ${theme.bg}`}
                >
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${theme.iconBg}`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h4 className="text-xs font-bold text-slate-800 truncate">
                      {code} • {assign.title}
                    </h4>
                    <p className="text-[10px] text-slate-500 truncate">
                      {formatShortDueDate(assign.dueDateISO)} • {formatDueTime(assign.dueDateISO)} ({assign.timeRemaining})
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* LAYER 2: AI Voice Assistant Hub */}
      <div className="p-5 border-b border-white/70">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-600 animate-pulse" />
            <h2 className="font-bold text-slate-900 text-sm">AI Assistant</h2>
          </div>
          <div className="flex items-center gap-1.5">
            {chatMessages.length > 0 && (
              <button
                onClick={() => setChatMessages([])}
                title="Clear chat"
                className="text-[10px] font-semibold text-slate-400 hover:text-rose-500 px-1.5 py-0.5 rounded-lg hover:bg-white/80 transition-colors cursor-pointer"
              >
                Clear
              </button>
            )}
            <button
              onClick={onOpenFullAssistant}
              title="Open Full Socratic AI Studio"
              className="text-slate-400 hover:text-blue-600 p-1 rounded-lg hover:bg-white/80 transition-colors cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onOpenFullAssistant}
              title="AI Model Settings"
              className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-white/80 transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="space-y-2.5 text-xs max-h-64 overflow-y-auto pr-1">
          {chatMessages.length === 0 && (
            <div className="text-center py-6 text-[11px] text-slate-400">
              Ask anything about your synced XMU Moodle courses, chapters, or deadlines.
            </div>
          )}
          {chatMessages.map((msg) => {
            if (msg.sender === 'user') {
              return (
                <div key={msg.id} className="flex justify-end">
                  <div className="bg-white text-slate-800 rounded-2xl rounded-tr-sm px-3.5 py-2 shadow-sm border border-slate-200/60 max-w-[85%] whitespace-pre-wrap break-words select-text">
                    {msg.text}
                  </div>
                </div>
              );
            }
            if (msg.sender === 'assistant') {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div className="bg-blue-600 text-white rounded-2xl rounded-tl-sm px-3.5 py-2.5 shadow-sm max-w-[92%] leading-relaxed break-words select-text">
                    <MathMarkdown content={msg.text || ''} variant="inverted" compact />
                  </div>
                </div>
              );
            }
            if (msg.sender === 'audio') {
              return (
                <div
                  key={msg.id}
                  className="bg-white/90 border border-blue-200/80 rounded-2xl p-2.5 shadow-sm flex items-center gap-2.5"
                >
                  <button
                    onClick={() => setIsPlayingAudio((p) => !p)}
                    aria-label={isPlayingAudio ? 'Pause audio snippet' : 'Play audio snippet'}
                    className="w-8 h-8 rounded-full bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-center shrink-0 transition-transform active:scale-90 cursor-pointer"
                  >
                    {isPlayingAudio ? (
                      <Pause className="w-3.5 h-3.5 fill-white" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                    )}
                  </button>
                  <div className="flex items-center gap-1 flex-1 h-6 px-1">
                    {WAVE_HEIGHTS.map((h, i) => (
                      <span
                        key={i}
                        className={`w-1 rounded-full wave-bar ${
                          !isPlayingAudio ? 'wave-bar-paused' : ''
                        } ${
                          i % 3 === 0
                            ? 'bg-blue-400'
                            : i % 3 === 1
                            ? 'bg-blue-500'
                            : 'bg-blue-600'
                        }`}
                        style={{ height: `${h}px` }}
                      />
                    ))}
                  </div>
                  <span className="text-[10px] font-semibold text-slate-500 pr-1">0:30</span>
                </div>
              );
            }
            return (
              <div key={msg.id} className="flex justify-start">
                <div className="bg-slate-100/90 text-slate-700 rounded-2xl rounded-tl-sm px-3.5 py-2 text-[11px] whitespace-pre-wrap break-words select-text">
                  {msg.text}
                </div>
              </div>
            );
          })}
          {isSending && (
            <div className="flex justify-start">
              <div className="bg-blue-50 border border-blue-200/70 text-blue-700 rounded-2xl px-3.5 py-2 text-[11px] flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>Thinking...</span>
              </div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        <form onSubmit={handleSendQuickChat} className="mt-3 relative flex items-center">
          <button
            type="button"
            onClick={onOpenFullAssistant}
            aria-label="Attach syllabus"
            className="absolute left-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            disabled={isSending}
            className="w-full pl-9 pr-10 py-2 bg-white/75 border border-slate-200/80 rounded-full text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/35 focus:bg-white transition-all disabled:opacity-60"
            placeholder={
              activeCourseCodes.length > 0
                ? `Ask about ${activeCourseCodes.slice(0, 3).join(', ')}...`
                : 'Ask about your synced courses & deadlines...'
            }
            type="text"
          />
          <button
            type="submit"
            disabled={isSending}
            aria-label={chatInput.trim() ? 'Send message' : 'Voice input'}
            className="absolute right-2 w-6 h-6 rounded-full bg-slate-900 text-white flex items-center justify-center hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            {chatInput.trim() ? <Send className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
          </button>
        </form>
      </div>

      {/* LAYER 3: Scraped Subjects & Course Manager */}
      <div className="p-5 flex-1">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-1.5">
            <h2 className="font-bold text-slate-900 text-xs tracking-tight uppercase">
              Scraped LMS Subjects
            </h2>
            <span className="text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200/70 px-1.5 py-0.5 rounded-full">
              {courses.length} Synced
            </span>
          </div>
          <button
            onClick={onOpenAddCourse}
            className="text-xs font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-0.5 cursor-pointer"
          >
            <Plus className="w-3 h-3 stroke-[2.5]" />
            <span>Add</span>
          </button>
        </div>

        <div className="space-y-2.5">
          {courses.map((course, idx) => {
            const palette = getCourseDotColor(course, idx);
            const isSyncing = course.noticeBadge?.type === 'amber';
            return (
              <div
                key={course.id}
                onClick={() => onSelectCourse(course)}
                className={`p-3 bg-white/80 rounded-2xl border border-slate-200/70 shadow-sm relative group ${palette.hover} transition-all cursor-pointer`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className={`w-2 h-2 rounded-full ${palette.dot}`} />
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider ${palette.text}`}
                      >
                        XMU Moodle • {course.code}
                      </span>
                    </div>
                    <h4 className="text-xs font-bold text-slate-800 truncate">{course.name}</h4>
                    <p className="text-[10px] text-slate-500 mt-0.5 truncate">{course.subtext}</p>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveCourse(course.id);
                    }}
                    className="text-slate-300 hover:text-rose-500 transition-colors p-1 cursor-pointer shrink-0"
                    title="Unsync course"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between text-[10px]">
                  {isSyncing ? (
                    <span className="text-amber-600 font-medium flex items-center gap-1">
                      <RefreshCw className="w-3 h-3 animate-spin" />
                      Syncing changes...
                    </span>
                  ) : (
                    <span className="text-emerald-600 font-medium flex items-center gap-1">
                      <Check className="w-3 h-3 stroke-[2.5]" />
                      Auto-scheduled
                    </span>
                  )}
                  <span className="text-slate-400">{course.lastScraped}</span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4">
          <button
            onClick={onRefreshAllCourses}
            disabled={isRefreshingCourses}
            className="w-full py-2.5 bg-blue-50 hover:bg-blue-100/80 text-blue-700 border border-blue-200/70 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${isRefreshingCourses ? 'animate-spin' : ''}`} />
            <span>
              {isRefreshingCourses ? 'Refreshing Syllabi...' : 'Refresh All Scraped Syllabi'}
            </span>
          </button>
        </div>
      </div>
    </aside>
  );
};
