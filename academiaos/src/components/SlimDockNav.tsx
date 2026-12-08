import React from 'react';
import {
  LayoutGrid,
  Bookmark,
  MessageCircle,
  TrendingUp,
  Clock,
  Plus,
  Bell,
  GraduationCap,
} from 'lucide-react';
import type { ActiveScreen } from '../types.ts';

interface SlimDockNavProps {
  activeScreen: ActiveScreen;
  onScreenChange: (screen: ActiveScreen) => void;
  onInvite: () => void;
  onOpenProfile: () => void;
  onShowNotifications: () => void;
  hasUnreadNotifications?: boolean;
  showXmumPortal?: boolean;
}

const NAV_ITEMS: { id: ActiveScreen; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'command', label: 'Calendar View', icon: LayoutGrid },
  { id: 'courses', label: 'Synced LMS Courses', icon: Bookmark },
  { id: 'socratic', label: 'AI Study Assistant', icon: MessageCircle },
  { id: 'analytics', label: 'Rubrics & Analytics', icon: TrendingUp },
  { id: 'history', label: 'Schedule History', icon: Clock },
];

export const SlimDockNav: React.FC<SlimDockNavProps> = ({
  activeScreen,
  onScreenChange,
  onInvite,
  onOpenProfile,
  onShowNotifications,
  hasUnreadNotifications = true,
  showXmumPortal = false,
}) => {
  const navItems = showXmumPortal
    ? [...NAV_ITEMS, { id: 'xmum' as ActiveScreen, label: 'XMUM Personal Portal', icon: GraduationCap }]
    : NAV_ITEMS;

  return (
    <nav className="w-16 sm:w-[72px] ios-glass-chrome border-r flex flex-col items-center justify-between py-5 shrink-0 z-10">
      {/* Top App Icons */}
      <div className="flex flex-col items-center gap-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeScreen === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onScreenChange(item.id)}
              title={item.label}
              className={`w-11 h-11 rounded-2xl flex items-center justify-center relative group transition-all cursor-pointer active:scale-95 ${
                isActive
                  ? 'ios-glass-island text-white'
                  : 'bg-transparent hover:bg-white/75 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon className="w-5 h-5" />
              {item.id === 'command' && (
                <span className="absolute -right-0.5 top-0.5 w-2.5 h-2.5 rounded-full bg-blue-600 ring-2 ring-white" />
              )}
            </button>
          );
        })}
      </div>

      {/* Bottom Stack: User Avatars & Notification */}
      <div className="flex flex-col items-center gap-3">
        {/* Collaborator Avatar stack */}
        <div className="flex flex-col -space-y-2 items-center">
          <div
            className="w-8 h-8 rounded-full ring-2 ring-white bg-gradient-to-tr from-amber-200 to-amber-300 flex items-center justify-center text-xs shadow-sm cursor-pointer hover:scale-110 hover:z-10 transition-transform"
            title="Alex M. • Online"
          >
            🧑‍💻
          </div>
          <div
            className="w-8 h-8 rounded-full ring-2 ring-white bg-gradient-to-tr from-rose-200 to-pink-300 flex items-center justify-center text-xs shadow-sm cursor-pointer hover:scale-110 hover:z-10 transition-transform"
            title="Sarah K. • Designing"
          >
            👩‍🎨
          </div>
          <div
            className="w-8 h-8 rounded-full ring-2 ring-white bg-gradient-to-tr from-emerald-200 to-teal-300 flex items-center justify-center text-xs shadow-sm cursor-pointer hover:scale-110 hover:z-10 transition-transform"
            title="Leo P. • Researching"
          >
            🧑‍🔬
          </div>
        </div>

        {/* Add Member button */}
        <button
          onClick={onInvite}
          className="w-8 h-8 rounded-full bg-white/75 hover:bg-white text-slate-600 border border-dashed border-slate-300 flex items-center justify-center transition-colors cursor-pointer active:scale-90"
          title="Invite Teammate"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>

        <div className="w-6 h-[1px] bg-slate-200/80 my-0.5" />

        {/* Notifications */}
        <button
          onClick={onShowNotifications}
          className="w-10 h-10 rounded-2xl hover:bg-white/85 text-slate-500 hover:text-slate-800 flex items-center justify-center relative transition-colors cursor-pointer"
          title="Notifications"
        >
          <Bell className="w-5 h-5" />
          {hasUnreadNotifications && (
            <span className="w-2 h-2 rounded-full bg-rose-500 absolute top-2 right-2.5 ring-2 ring-white" />
          )}
        </button>

        {/* Current User Profile */}
        <button
          onClick={onOpenProfile}
          title="Student Profile & GPA"
          className="w-10 h-10 rounded-2xl bg-gradient-to-b from-blue-500 to-blue-600 p-[1.5px] shadow-sm cursor-pointer hover:ring-2 hover:ring-blue-300 transition-all active:scale-95"
        >
          <div className="w-full h-full bg-white rounded-[14px] flex items-center justify-center font-bold text-xs text-blue-700">
            EK
          </div>
        </button>
      </div>
    </nav>
  );
};
