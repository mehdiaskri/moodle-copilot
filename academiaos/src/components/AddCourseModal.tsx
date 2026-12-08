import React, { useState, useEffect } from 'react';
import { X } from 'lucide-react';
import type { Course, PastelColor } from '../types.ts';

interface AddCourseModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddCourse: (course: Course) => void;
}

const COLOR_OPTIONS: { color: PastelColor; bg: string; ring: string }[] = [
  { color: 'blue', bg: 'bg-pastel-blue', ring: 'border-blue-400' },
  { color: 'peach', bg: 'bg-pastel-peach', ring: 'border-rose-400' },
  { color: 'purple', bg: 'bg-pastel-purple', ring: 'border-purple-400' },
  { color: 'amber', bg: 'bg-pastel-amber', ring: 'border-amber-400' },
  { color: 'emerald', bg: 'bg-pastel-emerald', ring: 'border-emerald-400' },
];

export const AddCourseModal: React.FC<AddCourseModalProps> = ({
  isOpen,
  onClose,
  onAddCourse,
}) => {
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [selectedColor, setSelectedColor] = useState<PastelColor>('blue');
  const [status, setStatus] = useState<'idle' | 'syncing' | 'done'>('idle');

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
    if (!title.trim() || status !== 'idle') return;
    setStatus('syncing');

    setTimeout(() => {
      const platform = url.toLowerCase().includes('moodle')
        ? 'Moodle Sync'
        : url.toLowerCase().includes('blackboard')
        ? 'Blackboard API'
        : 'Canvas LMS';
      const code = title.split(/[:-]/)[0]?.trim() || title.slice(0, 8).toUpperCase();

      onAddCourse({
        id: `course-${Date.now()}`,
        code,
        name: title.trim(),
        subtext: url.trim() ? `Feed: ${url.trim().slice(0, 34)}...` : 'Next: Syllabus Parsing Complete',
        status: 'Headless Active',
        isMonitored: true,
        lastScraped: 'Just now',
        platform,
        accentColor: selectedColor,
        noticeBadge: {
          text: 'Auto-scheduled',
          type: 'emerald',
        },
        syllabusSummary: `Automatically extracted from ${platform}. Weekly lectures, labs, and assignment milestones synced to your calendar.`,
        discussionCount: 4,
      });

      setStatus('done');
      setTimeout(() => {
        setTitle('');
        setUrl('');
        setStatus('idle');
        onClose();
      }, 500);
    }, 650);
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
          <h3 className="text-base font-bold text-slate-900">Connect New Course / Syllabus</h3>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-500 mb-4 leading-relaxed">
          Paste your LMS syllabus URL, Canvas course code, or iCal calendar feed. AcademiaOS will
          automatically extract weekly timetable slots.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
              Course Title
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-purple-400 focus:outline-none bg-white text-slate-800"
              placeholder="e.g. BIO 110 - Cellular Biology"
              type="text"
              required
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
              LMS URL or Syllabus Feed
            </label>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs border border-slate-200 rounded-xl focus:ring-2 focus:ring-purple-400 focus:outline-none bg-white text-slate-800"
              placeholder="https://moodle.institution.edu/course/..."
              type="text"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block mb-1">
              Color Palette Tag
            </label>
            <div className="flex items-center gap-2.5 pt-1">
              {COLOR_OPTIONS.map((opt) => (
                <button
                  key={opt.color}
                  type="button"
                  onClick={() => setSelectedColor(opt.color)}
                  className={`w-7 h-7 rounded-full ${opt.bg} cursor-pointer transition-transform ${
                    selectedColor === opt.color
                      ? `border-2 ${opt.ring} scale-110 shadow-sm`
                      : 'border border-slate-200 hover:scale-105'
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="mt-6 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={status !== 'idle'}
              className="px-4 py-2 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 rounded-xl shadow-md transition-all cursor-pointer disabled:opacity-75"
            >
              {status === 'syncing'
                ? 'Syncing...'
                : status === 'done'
                ? 'Scraped Successfully!'
                : 'Scrape & Add Course'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
