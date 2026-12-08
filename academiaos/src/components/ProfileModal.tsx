import React from 'react';
import { X } from 'lucide-react';
import type { AssignmentMilestone, Course } from '../types.ts';

interface ProfileModalProps {
  courses: Course[];
  assignments: AssignmentMilestone[];
  onClose: () => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  courses,
  assignments,
  onClose,
}) => {
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 ios-glass-backdrop"
      onClick={onClose}
    >
      <div
        className="ios-glass-modal rounded-3xl w-full max-w-lg p-6 relative"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className="absolute top-5 right-5 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Profile Header */}
        <div className="flex items-center gap-3.5 mb-5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-b from-blue-500 to-blue-600 p-[1.5px] shadow-md">
            <div className="w-full h-full bg-white rounded-[14px] flex items-center justify-center font-extrabold text-sm text-blue-700">
              EK
            </div>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-900">Elena Kim</h3>
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/80">
                Autumn '26
              </span>
            </div>
            <p className="text-xs text-slate-500">Computer Science &amp; Interactive Design</p>
          </div>
        </div>

        {/* Academic Stats */}
        <div className="grid grid-cols-3 gap-2.5 text-xs mb-5">
          <div className="bg-pastel-emerald/60 p-3 rounded-2xl border border-pastel-emerald-border text-center">
            <span className="text-slate-600 text-[10px] font-semibold block">Semester GPA</span>
            <span className="text-base font-extrabold text-emerald-800">3.94</span>
          </div>
          <div className="bg-pastel-blue/60 p-3 rounded-2xl border border-pastel-blue-border text-center">
            <span className="text-slate-600 text-[10px] font-semibold block">Synced Courses</span>
            <span className="text-base font-extrabold text-slate-900">{courses.length} Active</span>
          </div>
          <div className="bg-pastel-amber/60 p-3 rounded-2xl border border-pastel-amber-border text-center">
            <span className="text-slate-600 text-[10px] font-semibold block">Deadlines</span>
            <span className="text-base font-extrabold text-amber-900">{assignments.length} Open</span>
          </div>
        </div>

        {/* Coursework */}
        <div className="space-y-2.5">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
            Current Term Coursework
          </span>
          <div className="space-y-1.5">
            {courses.map((course) => (
              <div
                key={course.id}
                className="p-3 rounded-2xl bg-slate-50 border border-slate-200/70 flex items-center justify-between text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-bold text-purple-700 shrink-0">{course.code}</span>
                  <span className="text-slate-700 truncate">{course.name}</span>
                </div>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                    course.isMonitored
                      ? 'text-emerald-700 bg-pastel-emerald'
                      : 'text-slate-500 bg-slate-200/70'
                  }`}
                >
                  {course.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
