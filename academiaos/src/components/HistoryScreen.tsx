import React from 'react';
import { Clock, CheckCircle2, RefreshCw, Database, Radio } from 'lucide-react';
import type { Course, DaemonTelemetry } from '../types.ts';

interface HistoryScreenProps {
  courses: Course[];
  telemetry: DaemonTelemetry;
  onRefreshAll: () => void;
  isRefreshing: boolean;
}

export const HistoryScreen: React.FC<HistoryScreenProps> = ({
  courses,
  telemetry,
  onRefreshAll,
  isRefreshing,
}) => {
  const historyLogs = [
    {
      id: 'h-1',
      time: 'Just now',
      title: 'Weekly timetable auto-balanced',
      detail: 'Protected Wed 14 (09:00 – 10:30) as open focus slot.',
      badge: 'AI Planner',
      tone: 'bg-pastel-purple border-pastel-purple-border text-purple-800',
    },
    ...courses.map((c, i) => ({
      id: `h-c-${c.id}`,
      time: c.lastScraped,
      title: `${c.name} synced`,
      detail: c.subtext,
      badge: c.platform || (i % 2 === 0 ? 'Canvas LMS' : 'Moodle Sync'),
      tone:
        i % 3 === 0
          ? 'bg-pastel-blue border-pastel-blue-border text-sky-800'
          : i % 3 === 1
          ? 'bg-pastel-emerald border-pastel-emerald-border text-emerald-800'
          : 'bg-pastel-amber border-pastel-amber-border text-amber-800',
    })),
  ];

  return (
    <main className="flex-1 flex flex-col min-w-0 overflow-y-auto p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-slate-900">
            Schedule &amp; Sync History
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Audit trail of LMS scrapes, syllabus updates, and AI schedule adjustments.
          </p>
        </div>

        <button
          onClick={onRefreshAll}
          disabled={isRefreshing}
          className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shadow-md cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span>Run Sync Now</span>
        </button>
      </div>

      {/* Daemon Health Strip */}
      <div className="glass-card rounded-3xl p-4 mb-6 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex items-center gap-2.5">
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              telemetry.ipcReady ? 'bg-emerald-500' : 'bg-amber-400'
            }`}
          />
          <span className="font-bold text-slate-800">
            {telemetry.ipcReady ? 'Local FastAPI Daemon Connected' : 'Running on Local Cache'}
          </span>
          <span className="text-slate-400 font-mono text-[11px]">{telemetry.daemonEndpoint}</span>
        </div>
        <div className="flex items-center gap-4 text-slate-600">
          <span className="flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-purple-500" />
            {telemetry.sqliteItemsCount} cached items
          </span>
          <span className="flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5 text-emerald-500" />
            {telemetry.latencyMs}ms latency
          </span>
        </div>
      </div>

      {/* Timeline List */}
      <div className="space-y-3">
        {historyLogs.map((log) => (
          <div
            key={log.id}
            className="glass-card rounded-2xl p-4 flex items-center justify-between gap-4 hover:bg-white/85 transition-colors"
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-white shadow-sm flex items-center justify-center text-emerald-600 shrink-0 mt-0.5">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-0.5">
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${log.tone}`}>
                    {log.badge}
                  </span>
                  <span className="text-[11px] text-slate-400 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {log.time}
                  </span>
                </div>
                <h4 className="text-sm font-bold text-slate-900 truncate">{log.title}</h4>
                <p className="text-xs text-slate-500 truncate">{log.detail}</p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </main>
  );
};
