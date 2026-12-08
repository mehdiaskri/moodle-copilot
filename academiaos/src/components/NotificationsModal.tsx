import React, { useEffect } from 'react';
import { X, Bell, CheckCheck, FileText, ExternalLink, Sparkles } from 'lucide-react';
import type { AppNotification } from '../types.ts';

interface NotificationsModalProps {
  isOpen: boolean;
  notifications: AppNotification[];
  onClose: () => void;
  onMarkAllRead: () => void;
  onOpenCourseById: (courseId: string) => void;
}

function formatTimeAgo(iso: string): string {
  try {
    const dt = new Date(iso);
    const diffMs = Date.now() - dt.getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  } catch {
    return '';
  }
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  isOpen,
  notifications,
  onClose,
  onMarkAllRead,
  onOpenCourseById,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 ios-glass-backdrop"
      onClick={onClose}
    >
      <div
        className="ios-glass-modal rounded-3xl w-full max-w-lg p-6 relative flex flex-col max-h-[80vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-blue-50 border border-blue-200/70 flex items-center justify-center text-blue-600">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Moodle Sync Notifications</h3>
              <p className="text-[11px] text-slate-500">
                {unreadCount > 0 ? `${unreadCount} unread update${unreadCount > 1 ? 's' : ''}` : 'All caught up'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                onClick={onMarkAllRead}
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors"
              >
                <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
                Mark all read
              </button>
            )}
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 custom-scrollbar">
          {notifications.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Sparkles className="w-7 h-7 text-purple-400 mx-auto" />
              <p className="text-xs font-semibold text-slate-700">No sync updates yet</p>
              <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                When the daily 10 PM scraper or manual sync finds new slides or updated course files, they will appear here.
              </p>
            </div>
          ) : (
            notifications.map((item) => (
              <div
                key={item.id}
                className={`p-3.5 rounded-2xl border transition-colors ${
                  item.isRead
                    ? 'bg-slate-50/70 border-slate-200/70'
                    : 'bg-purple-50/70 border-purple-200/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-xl bg-white border border-slate-200/80 flex items-center justify-center text-purple-600 shrink-0 mt-0.5">
                      <FileText className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 break-words">{item.title}</div>
                      {item.body && (
                        <div className="text-[11px] text-slate-600 mt-0.5">{item.body}</div>
                      )}
                      <div className="text-[10px] text-slate-400 mt-1">{formatTimeAgo(item.createdAt)}</div>
                    </div>
                  </div>
                  {!item.isRead && (
                    <span className="w-2 h-2 rounded-full bg-purple-600 shrink-0 mt-1.5" />
                  )}
                </div>

                <div className="flex items-center gap-2 mt-2.5 pl-9">
                  {item.courseId && (
                    <button
                      onClick={() => {
                        onClose();
                        onOpenCourseById(item.courseId!);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      View Course Materials
                    </button>
                  )}
                  {item.resourceUrl && (
                    <a
                      href={item.resourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-semibold flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Moodle
                    </a>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
