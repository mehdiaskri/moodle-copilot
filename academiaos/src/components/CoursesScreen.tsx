import React from 'react';
import {
  Plus,
  RefreshCw,
  Check,
  Pause,
  BookOpen,
  MessageSquare,
  Sparkles,
} from 'lucide-react';
import type { Course } from '../types.ts';

interface CoursesScreenProps {
  courses: Course[];
  scrapingCourseId: string | null;
  togglingCourseId: string | null;
  onToggleCourse: (courseId: string) => void;
  onTriggerScrape: (courseId: string) => void;
  onSelectCourse: (course: Course) => void;
  onOpenAddCourse: () => void;
  onRefreshAll: () => void;
  isRefreshingAll: boolean;
}

const CARD_THEMES = [
  'bg-pastel-blue/50 border-pastel-blue-border',
  'bg-pastel-emerald/50 border-pastel-emerald-border',
  'bg-pastel-amber/50 border-pastel-amber-border',
  'bg-pastel-purple/50 border-pastel-purple-border',
];

export const CoursesScreen: React.FC<CoursesScreenProps> = ({
  courses,
  scrapingCourseId,
  togglingCourseId,
  onToggleCourse,
  onTriggerScrape,
  onSelectCourse,
  onOpenAddCourse,
  onRefreshAll,
  isRefreshingAll,
}) => {
  return (
    <main className="flex-1 flex flex-col min-w-0 overflow-y-auto p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-slate-900">
            Synced LMS Courses
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Headless Moodle, Canvas &amp; Blackboard syllabus feeds auto-scheduled onto your calendar.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={onRefreshAll}
            disabled={isRefreshingAll}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/80 hover:bg-white border border-slate-200/80 text-slate-700 text-xs font-semibold shadow-sm transition-all cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-blue-600 ${isRefreshingAll ? 'animate-spin' : ''}`} />
            <span>{isRefreshingAll ? 'Syncing All...' : 'Sync All LMS'}</span>
          </button>
          <button
            onClick={onOpenAddCourse}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-md transition-all cursor-pointer active:scale-95"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Connect Course</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {courses.map((course, idx) => {
          const isScraping = scrapingCourseId === course.id;
          const isToggling = togglingCourseId === course.id;
          const theme = CARD_THEMES[idx % CARD_THEMES.length];

          return (
            <div
              key={course.id}
              onClick={() => onSelectCourse(course)}
              className="glass-card rounded-3xl p-5 shadow-glass-subtle hover:shadow-glass transition-all cursor-pointer flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border ${theme} text-slate-800`}
                    >
                      {course.code}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">
                      {course.platform || 'Moodle Sync'}
                    </span>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleCourse(course.id);
                    }}
                    disabled={isToggling}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
                      course.isMonitored
                        ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200/80'
                        : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                    }`}
                  >
                    {course.isMonitored ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Active</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3 h-3" />
                        <span>Paused</span>
                      </>
                    )}
                  </button>
                </div>

                <h3 className="text-base font-bold text-slate-900">{course.name}</h3>
                <p className="text-xs text-slate-500 mt-1">{course.subtext}</p>

                {course.syllabusSummary && (
                  <p className="text-xs text-slate-600 mt-3 leading-relaxed bg-white/70 rounded-2xl p-3 border border-white">
                    {course.syllabusSummary}
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200/60 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3 text-[11px] text-slate-500">
                  <span className="flex items-center gap-1">
                    <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                    {course.lastScraped}
                  </span>
                  <span className="flex items-center gap-1">
                    <MessageSquare className="w-3.5 h-3.5 text-slate-500" />
                    {course.discussionCount ?? 6} threads
                  </span>
                </div>

                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onTriggerScrape(course.id);
                  }}
                  disabled={isScraping}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold text-[11px] transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className={`w-3 h-3 ${isScraping ? 'animate-spin' : ''}`} />
                  <span>{isScraping ? 'Scraping...' : 'Rescrape'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
};
