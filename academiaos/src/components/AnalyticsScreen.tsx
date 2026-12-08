import React from 'react';
import {
  CheckCircle2,
  Circle,
  Sparkles,
  Clock,
  TrendingUp,
  Award,
  Cpu,
} from 'lucide-react';
import type { AssignmentMilestone, Course } from '../types.ts';

interface AnalyticsScreenProps {
  courses: Course[];
  assignments: AssignmentMilestone[];
  onToggleRubricItem: (assignmentId: string, rubricId: string) => void;
  onOpenSocratic: () => void;
}

export const AnalyticsScreen: React.FC<AnalyticsScreenProps> = ({
  courses,
  assignments,
  onToggleRubricItem,
  onOpenSocratic,
}) => {
  const totalRubricPts = assignments.reduce(
    (sum, a) => sum + (a.checklist?.reduce((s, item) => s + item.maxPts, 0) || 0),
    0
  );
  const earnedRubricPts = assignments.reduce(
    (sum, a) =>
      sum + (a.checklist?.reduce((s, item) => s + (item.checked ? item.maxPts : 0), 0) || 0),
    0
  );
  const completionPct =
    totalRubricPts > 0 ? Math.round((earnedRubricPts / totalRubricPts) * 100) : 72;

  return (
    <main className="flex-1 flex flex-col min-w-0 overflow-y-auto p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-slate-900">
            Rubrics &amp; Study Analytics
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Track verified rubric milestones, deadline velocity, and weekly focus balance.
          </p>
        </div>
        <button
          onClick={onOpenSocratic}
          className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-md cursor-pointer transition-all"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Ask AI Study Coach</span>
        </button>
      </div>

      {/* Top Pastel KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="bg-pastel-blue/75 border border-pastel-blue-border rounded-3xl p-4 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-blue-800/80">
              Rubric Completion
            </span>
            <Award className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-extrabold text-slate-900">{completionPct}%</div>
          <p className="text-[11px] text-slate-600 mt-0.5">
            {earnedRubricPts} / {totalRubricPts || 100} verified points
          </p>
        </div>

        <div className="bg-pastel-blue/75 border border-pastel-blue-border rounded-3xl p-4 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-sky-800/80">
              Active Courses
            </span>
            <TrendingUp className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-2xl font-extrabold text-slate-900">{courses.length}</div>
          <p className="text-[11px] text-slate-600 mt-0.5">
            {courses.filter((c) => c.isMonitored).length} auto-monitored via daemon
          </p>
        </div>

        <div className="bg-pastel-emerald/75 border border-pastel-emerald-border rounded-3xl p-4 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800/80">
              Weekly Focus Time
            </span>
            <Clock className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-extrabold text-slate-900">14.5 hrs</div>
          <p className="text-[11px] text-slate-600 mt-0.5">+2.4 hrs vs last week</p>
        </div>
      </div>

      {/* Interactive Assignment Rubric Cards */}
      <div className="space-y-4">
        {assignments.map((assignment) => (
          <div
            key={assignment.id}
            className="glass-card rounded-3xl p-5 shadow-glass-subtle space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/70">
                    {assignment.subjectCode || assignment.courseCode}
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">
                    {assignment.courseName || assignment.courseCategory}
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-900">{assignment.title}</h3>
              </div>
              <span className="text-xs font-semibold text-amber-700 bg-pastel-amber px-3 py-1 rounded-full border border-pastel-amber-border">
                {assignment.timeRemaining}
              </span>
            </div>

            {assignment.checklist && assignment.checklist.length > 0 && (
              <div className="space-y-2">
                {assignment.checklist.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => onToggleRubricItem(assignment.id, item.id)}
                    className={`w-full flex items-center justify-between gap-3 p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                      item.checked
                        ? 'bg-pastel-emerald/45 border-pastel-emerald-border'
                        : 'bg-white/75 border-slate-200/70 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {item.checked ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span
                        className={`text-xs font-semibold truncate ${
                          item.checked ? 'text-slate-600 line-through' : 'text-slate-800'
                        }`}
                      >
                        {item.label}
                      </span>
                    </div>
                    <span
                      className={`text-[11px] font-semibold shrink-0 px-2 py-0.5 rounded-full ${
                        item.checked
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {item.statusText}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {assignment.socraticHint && (
              <div className="bg-pastel-blue/45 border border-pastel-blue-border rounded-2xl p-3 text-xs text-slate-700 flex items-start gap-2">
                <Sparkles className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-slate-900">AI Hint:</strong> {assignment.socraticHint}
                </span>
              </div>
            )}

            {assignment.hasSlurm && assignment.progressPercent !== undefined && (
              <div className="bg-white/70 border border-slate-200/70 rounded-2xl p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-blue-600" />
                    {assignment.milestoneTitle}
                  </span>
                  <span className="font-bold text-blue-700">{assignment.progressPercent}%</span>
                </div>
                <div className="w-full h-2 bg-slate-200/80 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full transition-all"
                    style={{ width: `${assignment.progressPercent}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>{assignment.milestoneBatchInfo}</span>
                  <span>{assignment.slurmGpuStatus}</span>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </main>
  );
};
