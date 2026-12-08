import React, { useEffect, useState } from 'react';
import { X, Settings, Database, Activity, Check, Trash2, HardDrive, CalendarOff, Archive } from 'lucide-react';
import type { DaemonTelemetry, StorageStats } from '../types.ts';
import {
  fetchTelemetry,
  fetchStorageStatsAPI,
  cleanupStorageAPI,
} from '../utils/api-client.ts';

interface ConfigModalProps {
  telemetry: DaemonTelemetry;
  onClose: () => void;
  onUpdateTelemetry: (newTelem: Partial<DaemonTelemetry>) => void;
}

function formatMB(bytes: number): string {
  if (!bytes) return '0 MB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ConfigModal: React.FC<ConfigModalProps> = ({
  telemetry,
  onClose,
  onUpdateTelemetry,
}) => {
  const [daemonUrl, setDaemonUrl] = useState(telemetry.daemonEndpoint);
  const [isPinging, setIsPinging] = useState(false);
  const [pingResult, setPingResult] = useState<string | null>(null);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [cleaningMode, setCleaningMode] = useState<string | null>(null);
  const [cleanupResult, setCleanupResult] = useState<string | null>(null);

  useEffect(() => {
    void fetchStorageStatsAPI(30).then((stats) => {
      if (stats) setStorageStats(stats);
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleTestPing = async () => {
    setIsPinging(true);
    setPingResult(null);
    const start = performance.now();
    try {
      const telem = await fetchTelemetry();
      const latency = Math.round(performance.now() - start);
      setIsPinging(false);
      if (telem) {
        onUpdateTelemetry({ latencyMs: latency, daemonEndpoint: daemonUrl, ipcReady: true });
        setPingResult(`Pong! Latency: ${latency}ms (FastAPI + SQLite daemon online)`);
      } else {
        setPingResult('Daemon unreachable at ' + daemonUrl);
      }
    } catch {
      setIsPinging(false);
      setPingResult('Connection refused to daemon endpoint.');
    }
  };

  const handleCleanup = async (mode: 'past_semester' | 'older_than_days' | 'all') => {
    setCleaningMode(mode);
    setCleanupResult(null);
    try {
      const res = await cleanupStorageAPI(mode, 30);
      if (res.success) {
        if (res.stats) setStorageStats(res.stats);
        if (res.telemetry) onUpdateTelemetry(res.telemetry);
        setCleanupResult(
          `Cleaned ${res.deletedFiles ?? 0} file${(res.deletedFiles ?? 0) === 1 ? '' : 's'} (${formatMB(
            res.freedBytes ?? 0
          )} freed). Auto-sync won't re-download evicted files.`
        );
      } else {
        setCleanupResult('Cleanup failed. Make sure the local daemon is running.');
      }
    } finally {
      setCleaningMode(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 ios-glass-backdrop"
      onClick={onClose}
    >
      <div
        className="ios-glass-modal rounded-3xl w-full max-w-lg p-6 relative max-h-[88vh] overflow-y-auto custom-scrollbar"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className="absolute top-5 right-5 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2.5 mb-4">
          <div className="w-9 h-9 rounded-2xl bg-pastel-purple flex items-center justify-center text-purple-700">
            <Settings className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">Daemon &amp; Storage Preferences</h3>
            <p className="text-[11px] text-slate-500">Local FastAPI bridge &amp; offline Moodle file cache</p>
          </div>
        </div>

        <div className="space-y-4 text-xs">
          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/70 space-y-2">
            <label className="text-slate-700 font-bold block">WebSocket Daemon URI</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={daemonUrl}
                onChange={(e) => setDaemonUrl(e.target.value)}
                className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-2 text-slate-800 outline-none focus:ring-2 focus:ring-purple-400/40 font-mono text-xs"
              />
              <button
                onClick={handleTestPing}
                disabled={isPinging}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Activity className={`w-3.5 h-3.5 ${isPinging ? 'animate-spin' : ''}`} />
                Test
              </button>
            </div>
            {pingResult && (
              <div className="text-[11px] text-emerald-700 font-medium flex items-center gap-1 pt-1">
                <Check className="w-3.5 h-3.5" />
                {pingResult}
              </div>
            )}
          </div>

          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/70 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-slate-700 font-bold flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-purple-600" />
                Offline Downloads &amp; Storage Cleanup
              </span>
              <span className="text-slate-900 font-bold bg-white px-2.5 py-0.5 rounded-full border border-slate-200">
                {storageStats ? formatMB(storageStats.totalBytes) : `${telemetry.sqliteItemsCount} records`}
              </span>
            </div>

            {storageStats && (
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-white p-2 rounded-xl border border-slate-200/70">
                  <div className="text-sm font-bold text-slate-900">{storageStats.cachedFiles}</div>
                  <div className="text-[10px] text-slate-500">Cached files</div>
                </div>
                <div className="bg-white p-2 rounded-xl border border-slate-200/70">
                  <div className="text-sm font-bold text-amber-600">{storageStats.evictedFiles}</div>
                  <div className="text-[10px] text-slate-500">On-demand</div>
                </div>
                <div className="bg-white p-2 rounded-xl border border-slate-200/70">
                  <div className="text-sm font-bold text-purple-700">{telemetry.sqliteItemsCount}</div>
                  <div className="text-[10px] text-slate-500">DB records</div>
                </div>
              </div>
            )}

            <p className="text-[11px] text-slate-500 leading-relaxed">
              Cleaned files are freed from disk and won&apos;t be re-downloaded by the daily scraper, but remain listed in your courses for 1-click on-demand download.
            </p>

            <div className="space-y-2 pt-1">
              <button
                onClick={() => void handleCleanup('past_semester')}
                disabled={cleaningMode !== null}
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white hover:bg-purple-50 text-slate-800 border border-slate-200 font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <span className="flex items-center gap-2">
                  <Archive className="w-3.5 h-3.5 text-purple-600" />
                  <span>{cleaningMode === 'past_semester' ? 'Cleaning...' : 'Clean Past Semester Courses'}</span>
                </span>
                <span className="text-[11px] text-slate-500">
                  {storageStats
                    ? `${storageStats.pastSemesterFiles} files • ${formatMB(storageStats.pastSemesterBytes)}`
                    : ''}
                </span>
              </button>

              <button
                onClick={() => void handleCleanup('older_than_days')}
                disabled={cleaningMode !== null}
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white hover:bg-amber-50 text-slate-800 border border-slate-200 font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <span className="flex items-center gap-2">
                  <CalendarOff className="w-3.5 h-3.5 text-amber-600" />
                  <span>{cleaningMode === 'older_than_days' ? 'Cleaning...' : 'Clean Files Older Than 30 Days'}</span>
                </span>
                <span className="text-[11px] text-slate-500">
                  {storageStats
                    ? `${storageStats.olderFiles} files • ${formatMB(storageStats.olderBytes)}`
                    : ''}
                </span>
              </button>

              <button
                onClick={() => void handleCleanup('all')}
                disabled={cleaningMode !== null}
                className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-pastel-peach hover:bg-rose-100 text-rose-700 border border-pastel-peach-border font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{cleaningMode === 'all' ? 'Clearing...' : 'Clear All Cached Downloads'}</span>
                </span>
                <span className="text-[11px]">
                  {storageStats ? formatMB(storageStats.totalBytes) : ''}
                </span>
              </button>
            </div>

            {cleanupResult && (
              <div className="text-[11px] text-emerald-700 font-medium flex items-start gap-1.5 pt-1 bg-emerald-50/70 p-2.5 rounded-xl border border-emerald-200">
                <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{cleanupResult}</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 px-1">
            <Database className="w-3.5 h-3.5 text-slate-400" />
            <span>Auto-sync runs daily at 10:00 PM + startup catch-up if missed.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
