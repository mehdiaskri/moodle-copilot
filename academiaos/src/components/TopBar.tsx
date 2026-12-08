import React, { useEffect, useRef } from 'react';
import { Sparkles, Search, Plus, UserPlus, MoreHorizontal } from 'lucide-react';
import type { DaemonTelemetry } from '../types.ts';

interface TopBarProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  telemetry: DaemonTelemetry;
  onBrandClick: () => void;
  onAddTask: () => void;
  onInvite: () => void;
  onOpenConfig: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  searchQuery,
  onSearchChange,
  telemetry,
  onBrandClick,
  onAddTask,
  onInvite,
  onOpenConfig,
}) => {
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <header className="h-16 px-4 sm:px-6 border-b ios-glass-chrome flex items-center justify-between gap-3 z-20 shrink-0">
      {/* Left: Logo & Global Search */}
      <div className="flex items-center gap-4 sm:gap-6 min-w-0">
        {/* Native macOS/iOS Cobalt App Icon */}
        <button
          onClick={onBrandClick}
          title="AcademiaOS Calendar Home"
          className="w-10 h-10 rounded-2xl bg-gradient-to-b from-blue-500 to-blue-600 p-[1.5px] shadow-[0_4px_12px_rgba(37,99,235,0.28)] flex items-center justify-center cursor-pointer transition-transform hover:scale-105 active:scale-95 shrink-0"
        >
          <div className="w-full h-full bg-white/10 rounded-[14px] flex items-center justify-center text-white">
            <Sparkles className="w-5 h-5 fill-white/90" />
          </div>
        </button>

        {/* Global Search Bar with Hotkey */}
        <div className="relative w-52 sm:w-72 md:w-96">
          <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
            <Search className="w-4 h-4" />
          </span>
          <input
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="w-full pl-10 pr-14 py-2 text-xs md:text-sm ios-glass-pill rounded-full focus:outline-none focus:ring-2 focus:ring-blue-500/35 transition-all text-slate-800 placeholder-slate-400"
            placeholder="Search tasks, courses, deadlines..."
            type="text"
          />
          <div className="absolute inset-y-0 right-0 pr-3 flex items-center pointer-events-none">
            <kbd className="px-2 py-0.5 text-[10px] font-semibold text-slate-500 bg-white/75 rounded-md border border-slate-200/70">
              ⌘ K
            </kbd>
          </div>
        </div>
      </div>

      {/* Center: Simulated Dynamic Island Notch */}
      <button
        onClick={onOpenConfig}
        title="Open Daemon & LMS Sync Configuration"
        className="hidden xl:flex items-center gap-2 px-4 py-1.5 rounded-full ios-glass-island hover:brightness-110 text-white text-xs transition-all active:scale-95 cursor-pointer"
      >
        <span className="relative flex h-2 w-2">
          <span
            className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
              telemetry.ipcReady ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <span
            className={`relative inline-flex rounded-full h-2 w-2 ${
              telemetry.ipcReady ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
        </span>
        <span className="font-medium text-slate-200">Autumn Semester '26</span>
        <span className="text-slate-500">•</span>
        <span className="text-slate-300">
          {telemetry.ipcReady ? 'Sync: LMS Active' : 'Local Cache Mode'}
        </span>
      </button>

      {/* Right: Action Buttons */}
      <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
        {/* Add Task Dark Button */}
        <button
          onClick={onAddTask}
          className="flex items-center gap-1.5 px-4 py-2 ios-glass-island hover:brightness-110 text-white rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
          <span>Add task</span>
        </button>

        {/* Invite Frosted Button */}
        <button
          onClick={onInvite}
          className="hidden sm:flex items-center gap-1.5 px-4 py-2 ios-glass-pill text-slate-700 rounded-full text-xs font-semibold transition-all active:scale-95 cursor-pointer"
        >
          <UserPlus className="w-3.5 h-3.5 text-slate-500" />
          <span>Invite</span>
        </button>

        {/* Options menu pill */}
        <button
          onClick={onOpenConfig}
          aria-label="Daemon & Preferences"
          title="Daemon & Preferences"
          className="w-9 h-9 rounded-full ios-glass-pill flex items-center justify-center text-slate-600 transition-all cursor-pointer active:scale-95"
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
