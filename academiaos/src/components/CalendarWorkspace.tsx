import React, { useState, useMemo } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns,
  Calendar as CalendarIcon,
  List,
  SlidersHorizontal,
  Plus,
  Clock,
  Trash2,
  X,
} from 'lucide-react';
import type { PastelColor, ScheduleEvent } from '../types.ts';

interface CalendarWorkspaceProps {
  weekMonday: Date;
  onShiftWeek: (deltaWeeks: number) => void;
  onResetToToday: () => void;
  events: ScheduleEvent[];
  searchQuery: string;
  selectedDayIndex: number;
  onSelectDayIndex: (idx: number) => void;
  onAddTaskForDay: (dayIndex: number, defaultTime?: string) => void;
  onDeleteEvent: (eventId: string) => void;
  onOpenConfig: () => void;
  viewMode: 'grid' | 'day' | 'list';
  onViewModeChange: (mode: 'grid' | 'day' | 'list') => void;
}

const PASTEL_STYLES: Record<
  PastelColor,
  { card: string; tag: string; extraPill: string }
> = {
  blue: {
    card: 'bg-pastel-blue border-pastel-blue-border/80',
    tag: 'text-sky-700/85',
    extraPill: 'text-blue-600',
  },
  cyan: {
    card: 'bg-pastel-cyan border-pastel-cyan-border/80',
    tag: 'text-cyan-800/85',
    extraPill: 'text-cyan-700',
  },
  purple: {
    card: 'bg-pastel-purple border-pastel-purple-border/80',
    tag: 'text-purple-700/85',
    extraPill: 'text-purple-700',
  },
  peach: {
    card: 'bg-pastel-peach border-pastel-peach-border/80',
    tag: 'text-rose-700/85',
    extraPill: 'text-rose-600',
  },
  amber: {
    card: 'bg-pastel-amber border-pastel-amber-border/80',
    tag: 'text-amber-800/85',
    extraPill: 'text-amber-700',
  },
  rose: {
    card: 'bg-pastel-rose border-pastel-rose-border/80',
    tag: 'text-pink-700/85',
    extraPill: 'text-pink-700',
  },
  emerald: {
    card: 'bg-pastel-emerald border-pastel-emerald-border/80',
    tag: 'text-emerald-800/85',
    extraPill: 'text-emerald-700',
  },
  orange: {
    card: 'bg-pastel-orange border-pastel-orange-border/80',
    tag: 'text-amber-900/85',
    extraPill: 'text-orange-700',
  },
};

const HOURS = [
  '8:00 AM',
  '9:00 AM',
  '10:00 AM',
  '11:00 AM',
  '12:00 PM',
  '1:00 PM',
  '2:00 PM',
];

const SHORT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const CalendarWorkspace: React.FC<CalendarWorkspaceProps> = ({
  weekMonday,
  onShiftWeek,
  onResetToToday,
  events,
  searchQuery,
  selectedDayIndex,
  onSelectDayIndex,
  onAddTaskForDay,
  onDeleteEvent,
  onOpenConfig,
  viewMode,
  onViewModeChange,
}) => {
  const [selectedEvent, setSelectedEvent] = useState<ScheduleEvent | null>(null);

  const weekMeta = useMemo(() => {
    const days = SHORT_DAYS.map((name, idx) => {
      const d = new Date(weekMonday);
      d.setDate(weekMonday.getDate() + idx);
      return {
        label: `${name} ${d.getDate()}`,
        quiet: idx === 5,
        date: d,
      };
    });
    const monthLabel = weekMonday.toLocaleDateString('en-US', {
      month: 'long',
      year: 'numeric',
    });
    return { monthLabel, days };
  }, [weekMonday]);

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return events;
    return events.filter(
      (ev) =>
        ev.title.toLowerCase().includes(q) ||
        ev.tag.toLowerCase().includes(q) ||
        ev.timeRange.toLowerCase().includes(q) ||
        (ev.description && ev.description.toLowerCase().includes(q))
    );
  }, [events, searchQuery]);

  const renderEventCard = (ev: ScheduleEvent) => {
    const style = PASTEL_STYLES[ev.color] || PASTEL_STYLES.blue;
    return (
      <div
        key={ev.id}
        onClick={() => setSelectedEvent(ev)}
        className={`${style.card} border rounded-2xl p-3 shadow-sm hover:shadow-md transition-all cursor-pointer group hover:-translate-y-0.5 ${
          ev.isScrapedDeadline ? 'ring-2 ring-rose-400/70' : ''
        } ${ev.topOffsetClass && viewMode === 'grid' && !ev.isScrapedDeadline ? ev.topOffsetClass : ''}`}
      >
        <span
          className={`text-[10px] font-bold tracking-wider uppercase block mb-0.5 ${
            ev.isScrapedDeadline ? 'text-rose-700' : style.tag
          }`}
        >
          {ev.tag}
        </span>
        <h3 className="font-bold text-xs text-slate-800 leading-snug line-clamp-2">{ev.title}</h3>
        <p className={`text-[11px] text-slate-500 font-medium mt-0.5 ${ev.tall ? 'mb-5' : 'mb-3'}`}>
          {ev.timeRange}
        </p>
        <div className="flex items-center justify-between">
          <div className="flex items-center -space-x-1.5">
            {ev.avatars.map((av, i) => (
              <span
                key={i}
                className={`w-5 h-5 rounded-full ${av.bg} text-[10px] flex items-center justify-center ring-1 ring-white`}
              >
                {av.emoji}
              </span>
            ))}
          </div>
          {ev.isScrapedDeadline ? (
            <span className="text-[9px] font-bold text-rose-700 bg-white/80 px-1.5 py-0.5 rounded-full">
              Moodle
            </span>
          ) : (
            ev.extraCount &&
            ev.extraCount > 0 && (
              <span
                className={`text-[10px] font-bold ${style.extraPill} bg-white/65 px-1.5 py-0.5 rounded-full`}
              >
                +{ev.extraCount}
              </span>
            )
          )}
        </div>
      </div>
    );
  };

  return (
    <main className="flex-1 flex flex-col min-w-0 overflow-y-auto overflow-x-hidden p-4 md:p-6">
      {/* Schedule View Controls Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        {/* Month & Chevron controls */}
        <div className="flex items-center gap-3">
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-slate-900">
            {weekMeta.monthLabel}
          </h1>
          <div className="flex items-center bg-white/75 border border-slate-200/80 rounded-full p-0.5 shadow-sm">
            <button
              onClick={() => onShiftWeek(-1)}
              aria-label="Previous week"
              className="w-7 h-7 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-white transition-all active:scale-90 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onShiftWeek(1)}
              aria-label="Next week"
              className="w-7 h-7 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-white transition-all active:scale-90 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            onClick={onResetToToday}
            className="px-3 py-1.5 rounded-full bg-white/75 hover:bg-white border border-slate-200/80 text-[11px] font-semibold text-slate-600 hover:text-slate-900 shadow-sm transition-colors cursor-pointer"
          >
            This Week
          </button>
        </div>

        {/* View Switchers & Modes */}
        <div className="flex items-center gap-1.5 bg-white/65 p-1 rounded-2xl border border-slate-200/70 shadow-sm">
          <button
            onClick={() => onViewModeChange('grid')}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
              viewMode === 'grid'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-500 hover:text-slate-800 hover:bg-white/80'
            }`}
            title="Column Grid View"
          >
            <Columns className="w-4 h-4" />
          </button>
          <button
            onClick={() => onViewModeChange('day')}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
              viewMode === 'day'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-500 hover:text-slate-800 hover:bg-white/80'
            }`}
            title="Day Focus View"
          >
            <CalendarIcon className="w-4 h-4" />
          </button>
          <button
            onClick={() => onViewModeChange('list')}
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-all cursor-pointer ${
              viewMode === 'list'
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-500 hover:text-slate-800 hover:bg-white/80'
            }`}
            title="List View"
          >
            <List className="w-4 h-4" />
          </button>
          <div className="w-[1px] h-5 bg-slate-200 mx-0.5" />
          <button
            onClick={onOpenConfig}
            className="w-9 h-9 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-white/80 flex items-center justify-center transition-colors cursor-pointer"
            title="Schedule & Daemon Preferences"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Weekly Days Pill Bar */}
      <div className="grid grid-cols-6 gap-2.5 sm:gap-3 mb-4 text-center">
        {weekMeta.days.map((day, idx) => {
          const isSelected = selectedDayIndex === idx;
          const hasDeadline = filteredEvents.some((e) => e.dayIndex === idx && e.isScrapedDeadline);
          return (
            <button
              key={day.label}
              onClick={() => onSelectDayIndex(idx)}
              className={`py-2.5 px-2 sm:px-3 rounded-2xl shadow-sm transition-all cursor-pointer border relative ${
                isSelected
                  ? 'bg-slate-900 text-white border-slate-900 shadow-md'
                  : day.quiet
                  ? 'bg-white/45 border-white/60 text-slate-400 hover:bg-white/70'
                  : 'bg-white/80 border-white text-slate-700 hover:bg-white'
              }`}
            >
              <span className="text-xs font-semibold block truncate">{day.label}</span>
              {hasDeadline && (
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500 absolute top-2 right-2.5" />
              )}
            </button>
          );
        })}
      </div>

      {/* Timetable & Events Canvas */}
      {viewMode === 'grid' && (
        <div className="relative bg-white/70 backdrop-blur-md rounded-3xl border border-white/80 p-4 shadow-glass overflow-x-auto min-h-[700px] flex-1">
          {/* Grid Background lines for hours */}
          <div className="absolute inset-0 pt-8 pb-6 flex flex-col justify-between pointer-events-none opacity-45 px-4">
            {HOURS.map((hr) => (
              <div
                key={hr}
                className="border-b border-dashed border-slate-300 w-full flex justify-end pr-2"
              >
                <span className="text-[10px] text-slate-400 -mt-2.5 bg-white/85 px-1.5 rounded">
                  {hr}
                </span>
              </div>
            ))}
          </div>

          {/* 6-Day Schedule Grid */}
          <div className="grid grid-cols-6 gap-3 relative z-10 min-w-[720px] pb-6">
            {[0, 1, 2, 3, 4, 5].map((dayIdx) => {
              const dayEvents = filteredEvents.filter((e) => e.dayIndex === dayIdx);
              const isSat = dayIdx === 5;

              if (isSat && dayEvents.length === 0) {
                return (
                  <div key={dayIdx} className="flex flex-col gap-4 opacity-85">
                    <div className="border border-dashed border-slate-200/90 rounded-2xl p-4 text-center mt-12 bg-white/30">
                      <span className="text-xs text-slate-400 font-medium block">
                        No active lectures scheduled
                      </span>
                      <div className="mt-3">
                        <button
                          onClick={() => onAddTaskForDay(5, '10:00 – 12:00')}
                          className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 bg-white/85 hover:bg-white px-3 py-1.5 rounded-full shadow-sm transition-all cursor-pointer"
                        >
                          + Block Focus Time
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div key={dayIdx} className="flex flex-col gap-4">
                  {dayEvents.map((ev, idx) => (
                    <React.Fragment key={ev.id}>
                      {renderEventCard(ev)}
                      {/* Insert the signature dashed "+ Available" slot on Wed after first block */}
                      {dayIdx === 2 && idx === 0 && (
                        <button
                          onClick={() => onAddTaskForDay(2, '09:30 – 11:00')}
                          className="border-2 border-dashed border-slate-300/80 hover:border-blue-400 bg-white/40 hover:bg-white/85 rounded-2xl p-4 flex flex-col items-center justify-center transition-all cursor-pointer min-h-[88px] group"
                        >
                          <div className="w-8 h-8 rounded-full bg-white shadow-sm flex items-center justify-center text-slate-400 group-hover:text-blue-600 group-hover:scale-110 transition-all">
                            <Plus className="w-4 h-4" />
                          </div>
                          <span className="text-[11px] font-medium text-slate-400 group-hover:text-slate-600 mt-1">
                            Available
                          </span>
                        </button>
                      )}
                    </React.Fragment>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Day Focus View */}
      {viewMode === 'day' && (
        <div className="bg-white/75 backdrop-blur-md rounded-3xl border border-white/80 p-5 shadow-glass flex-1">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-200/60">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {weekMeta.days[selectedDayIndex]?.label} — Focus Schedule
              </h2>
              <p className="text-xs text-slate-500">
                {filteredEvents.filter((e) => e.dayIndex === selectedDayIndex).length} scheduled blocks
              </p>
            </div>
            <button
              onClick={() => onAddTaskForDay(selectedDayIndex)}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add to {weekMeta.days[selectedDayIndex]?.label}</span>
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filteredEvents
              .filter((e) => e.dayIndex === selectedDayIndex)
              .map((ev) => renderEventCard(ev))}
            {filteredEvents.filter((e) => e.dayIndex === selectedDayIndex).length === 0 && (
              <div className="col-span-full py-12 text-center border-2 border-dashed border-slate-200 rounded-2xl bg-white/40">
                <p className="text-sm font-medium text-slate-500 mb-3">
                  Open day! No tasks or classes scheduled yet.
                </p>
                <button
                  onClick={() => onAddTaskForDay(selectedDayIndex)}
                  className="px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm cursor-pointer"
                >
                  + Schedule Focus Block
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* List View */}
      {viewMode === 'list' && (
        <div className="bg-white/75 backdrop-blur-md rounded-3xl border border-white/80 p-5 shadow-glass flex-1 space-y-3">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-bold text-slate-900">
              This Week&apos;s Sessions &amp; Deadlines ({filteredEvents.length})
            </h2>
            {searchQuery && (
              <span className="text-xs text-blue-600 font-medium">
                Filtered by &quot;{searchQuery}&quot;
              </span>
            )}
          </div>
          <div className="space-y-2.5">
            {filteredEvents.map((ev) => {
              const style = PASTEL_STYLES[ev.color] || PASTEL_STYLES.blue;
              const dayLabel = weekMeta.days[ev.dayIndex]?.label || 'This Week';
              return (
                <div
                  key={ev.id}
                  onClick={() => setSelectedEvent(ev)}
                  className={`${style.card} border rounded-2xl p-3.5 flex items-center justify-between gap-4 cursor-pointer hover:shadow-md transition-all`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <span className={`text-[10px] font-bold uppercase tracking-wider ${style.tag}`}>
                        {ev.tag}
                      </span>
                      <span className="text-[10px] text-slate-500 font-semibold bg-white/70 px-2 py-0.5 rounded-full">
                        {dayLabel}
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-800 truncate">{ev.title}</h3>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-semibold text-slate-600 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {ev.timeRange}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Event Detail Popover Modal */}
      {selectedEvent && (
        <div
          className="fixed inset-0 ios-glass-backdrop z-50 flex items-center justify-center p-4"
          onClick={() => setSelectedEvent(null)}
        >
          <div
            className="ios-glass-modal rounded-3xl p-6 max-w-md w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 bg-blue-50 border border-blue-200/70 px-2.5 py-0.5 rounded-full">
                  {selectedEvent.tag}
                </span>
                <h3 className="text-lg font-bold text-slate-900 mt-2">{selectedEvent.title}</h3>
              </div>
              <button
                onClick={() => setSelectedEvent(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-500 font-medium mb-4">
              <Clock className="w-3.5 h-3.5 text-blue-600" />
              <span>
                {weekMeta.days[selectedEvent.dayIndex]?.label} • {selectedEvent.timeRange}
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 rounded-2xl p-3.5 border border-slate-100 mb-5">
              {selectedEvent.description ||
                'Synced Moodle academic block with automatic conflict checking.'}
            </p>
            <div className="flex items-center justify-between">
              {!selectedEvent.isScrapedDeadline ? (
                <button
                  onClick={() => {
                    onDeleteEvent(selectedEvent.id);
                    setSelectedEvent(null);
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove block</span>
                </button>
              ) : (
                <span className="text-[11px] font-semibold text-rose-600">
                  Synced from XMU Moodle
                </span>
              )}
              <button
                onClick={() => setSelectedEvent(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
