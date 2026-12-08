import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import type { PastelColor, ScheduleEvent } from '../types.ts';

interface AddTaskModalProps {
  isOpen: boolean;
  defaultDayIndex: number;
  defaultTimeRange?: string;
  onClose: () => void;
  onAddEvent: (event: ScheduleEvent) => void;
}

const DAY_LABELS = ['Mon 12', 'Tue 13', 'Wed 14', 'Thu 15', 'Fri 16', 'Sat 17'];

const PASTEL_CHOICES: { color: PastelColor; swatch: string; ring: string }[] = [
  { color: 'blue', swatch: 'bg-pastel-blue', ring: 'border-blue-400' },
  { color: 'purple', swatch: 'bg-pastel-purple', ring: 'border-purple-400' },
  { color: 'peach', swatch: 'bg-pastel-peach', ring: 'border-rose-400' },
  { color: 'amber', swatch: 'bg-pastel-amber', ring: 'border-amber-400' },
  { color: 'emerald', swatch: 'bg-pastel-emerald', ring: 'border-emerald-400' },
  { color: 'cyan', swatch: 'bg-pastel-cyan', ring: 'border-cyan-400' },
  { color: 'orange', swatch: 'bg-pastel-orange', ring: 'border-orange-400' },
];

export const AddTaskModal: React.FC<AddTaskModalProps> = ({
  isOpen,
  defaultDayIndex,
  defaultTimeRange = '09:30 – 10:45',
  onClose,
  onAddEvent,
}) => {
  const [title, setTitle] = useState('');
  const [tag, setTag] = useState('Focus Block');
  const [dayIndex, setDayIndex] = useState(defaultDayIndex);
  const [timeRange, setTimeRange] = useState(defaultTimeRange);
  const [color, setColor] = useState<PastelColor>('purple');
  const [description, setDescription] = useState('');

  useEffect(() => {
    setDayIndex(defaultDayIndex);
    if (defaultTimeRange) setTimeRange(defaultTimeRange);
  }, [defaultDayIndex, defaultTimeRange, isOpen]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (isOpen) window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onAddEvent({
      id: `ev-${Date.now()}`,
      dayIndex,
      tag: tag.trim() || 'Study Session',
      title: title.trim(),
      timeRange: timeRange.trim() || '10:00 – 11:00',
      color,
      avatars: [
        { emoji: '🧑‍💻', bg: 'bg-purple-300' },
        { emoji: '👩', bg: 'bg-amber-300' },
      ],
      description: description.trim() || undefined,
    });
    setTitle('');
    setDescription('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 ios-glass-backdrop z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="ios-glass-modal rounded-3xl p-6 max-w-md w-full"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-bold text-slate-900">Schedule New Task or Block</h3>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
              Task Title
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. CS 301 Problem Set 4 Deep Work"
              className="w-full px-3.5 py-2.5 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-purple-400 focus:outline-none bg-white text-slate-800"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                Course / Tag
              </label>
              <input
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                placeholder="CS 301 Lab"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-purple-400 focus:outline-none bg-white text-slate-800"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
                Time Slot
              </label>
              <input
                value={timeRange}
                onChange={(e) => setTimeRange(e.target.value)}
                placeholder="09:30 – 10:45"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-purple-400 focus:outline-none bg-white text-slate-800"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
              Day
            </label>
            <div className="grid grid-cols-6 gap-1.5">
              {DAY_LABELS.map((d, idx) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDayIndex(idx)}
                  className={`py-1.5 rounded-xl text-[11px] font-semibold transition-all cursor-pointer ${
                    dayIndex === idx
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {d.split(' ')[0]}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
              Card Accent
            </label>
            <div className="flex items-center gap-2 pt-1">
              {PASTEL_CHOICES.map((c) => (
                <button
                  key={c.color}
                  type="button"
                  onClick={() => setColor(c.color)}
                  className={`w-6 h-6 rounded-full ${c.swatch} cursor-pointer transition-transform ${
                    color === c.color
                      ? `border-2 ${c.ring} scale-110 shadow-sm`
                      : 'border border-slate-200 hover:scale-105'
                  }`}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
              Notes (Optional)
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="Goals, deliverables, or meeting link..."
              className="w-full px-3.5 py-2 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-purple-400 focus:outline-none bg-white text-slate-800 resize-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl shadow-md cursor-pointer"
            >
              Add to Calendar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
