import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  QrCode,
  Layers,
  Users,
  IndianRupee,
  ClipboardCheck,
  BookOpen,
  FileText,
  Bell,
  CalendarDays,
  UserPlus,
  UserCheck,
  TrendingUp,
  CalendarOff,
  Settings,
  CheckSquare,
  Menu,
  X,
  LogOut,
  MessageSquare,
  ExternalLink,
  ShieldCheck,
  ScanLine,
  User as UserIcon,
} from 'lucide-react';
import { apiFetch, formatDateTime, type InstituteSettings, type LinkedChild, type User } from '../lib/api';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  end?: boolean;
}

interface StudentOtpNotice {
  id: string;
  studentName: string;
  mobile: string;
  email: string;
  otpCode: string;
  deliveredTo: string;
  expiresAt: string;
  createdAt: string;
}

interface PendingLiveRegNotice {
  id: string;
  name: string;
  phone: string;
  courses: string[];
  createdAt: string;
}

const SEEN_NOTIFS_KEY_PREFIX = 'laasya_seen_admin_notifs_';

function readSeenNotifIds(userId: string): string[] {
  try {
    const raw = window.localStorage.getItem(`${SEEN_NOTIFS_KEY_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeSeenNotifIds(userId: string, ids: string[]) {
  try {
    window.localStorage.setItem(`${SEEN_NOTIFS_KEY_PREFIX}${userId}`, JSON.stringify(ids));
  } catch {
    // ignore storage errors in restricted browsing contexts
  }
}

export function AppShell({
  user,
  institute,
  demoMode = false,
  pendingFeeCount = 0,
  pendingLiveRegCount = 0,
  linkedChildren = [],
  selectedChildId = '',
  onSelectChild,
  onDemoSwitch,
  onLogout,
  children,
}: {
  user: User;
  institute: InstituteSettings | null;
  demoMode?: boolean;
  pendingFeeCount?: number;
  pendingLiveRegCount?: number;
  linkedChildren?: LinkedChild[];
  selectedChildId?: string;
  onSelectChild?: (childId: string) => void;
  onDemoSwitch: (accountKey: 'owner' | 'student1' | 'student2' | 'parent1') => Promise<void>;
  onLogout: () => Promise<void>;
  children: React.ReactNode;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [studentOtps, setStudentOtps] = useState<StudentOtpNotice[]>([]);
  const [pendingRegs, setPendingRegs] = useState<PendingLiveRegNotice[]>([]);
  const [seenNotifIds, setSeenNotifIds] = useState<string[]>(() => readSeenNotifIds(user.id));
  const [openedNewIds, setOpenedNewIds] = useState<string[]>([]);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  const isStaff = user.role === 'owner';

  useEffect(() => {
    setSeenNotifIds(readSeenNotifIds(user.id));
  }, [user.id]);

  function markNotifIdsSeen(idsToMark: string[]) {
    if (idsToMark.length === 0) return;
    setSeenNotifIds((prev) => {
      const nextSet = new Set(prev);
      let changed = false;
      for (const id of idsToMark) {
        if (!nextSet.has(id)) {
          nextSet.add(id);
          changed = true;
        }
      }
      if (!changed) return prev;
      const next = Array.from(nextSet);
      writeSeenNotifIds(user.id, next);
      return next;
    });
  }

  useEffect(() => {
    if (!isStaff) return;
    let active = true;
    const fetchNotifs = () => {
      apiFetch<{
        studentOtps: StudentOtpNotice[];
        pendingLiveRegistrations?: PendingLiveRegNotice[];
      }>('/api/manage/notifications')
        .then((res) => {
          if (!active) return;
          const nextOtps = res.studentOtps || [];
          const nextRegs = res.pendingLiveRegistrations || [];
          setStudentOtps(nextOtps);
          setPendingRegs(nextRegs);
          const activeKeys = new Set([
            ...nextOtps.map((o) => `otp:${o.id}`),
            ...nextRegs.map((r) => `reg:${r.id}`),
          ]);
          setSeenNotifIds((prev) => {
            const nextSet = new Set(prev.filter((k) => activeKeys.has(k)));
            if (location.pathname === '/manage/live-registrations') {
              for (const r of nextRegs) nextSet.add(`reg:${r.id}`);
            }
            const next = Array.from(nextSet);
            if (next.length !== prev.length || next.some((v, i) => v !== prev[i])) {
              writeSeenNotifIds(user.id, next);
              return next;
            }
            return prev;
          });
        })
        .catch(() => {});
    };
    fetchNotifs();
    const timer = setInterval(fetchNotifs, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isStaff, location.pathname, user.id, pendingLiveRegCount]);

  useEffect(() => {
    if (isStaff && location.pathname === '/manage/live-registrations' && pendingRegs.length > 0) {
      markNotifIdsSeen(pendingRegs.map((r) => `reg:${r.id}`));
      setOpenedNewIds([]);
    }
  }, [isStaff, location.pathname, pendingRegs]);

  const seenSet = new Set(seenNotifIds);
  const allNotifIds = [
    ...pendingRegs.map((r) => `reg:${r.id}`),
    ...studentOtps.map((o) => `otp:${o.id}`),
  ];
  const unseenNotifCount = allNotifIds.filter((id) => !seenSet.has(id)).length;
  const openedNewSet = new Set(openedNewIds);

  const visibleRegs = pendingRegs.filter(
    (r) => !seenSet.has(`reg:${r.id}`) || openedNewSet.has(`reg:${r.id}`)
  );
  const visibleOtps = studentOtps.filter(
    (o) => !seenSet.has(`otp:${o.id}`) || openedNewSet.has(`otp:${o.id}`)
  );
  const visibleNotifCount = visibleRegs.length + visibleOtps.length;

  function closeNotifPopover() {
    setNotifOpen(false);
    setOpenedNewIds([]);
  }

  function handleToggleNotifBell() {
    if (!notifOpen) {
      const currentlyUnseen = allNotifIds.filter((id) => !seenSet.has(id));
      setOpenedNewIds(currentlyUnseen);
      markNotifIdsSeen(allNotifIds);
      setNotifOpen(true);
    } else {
      closeNotifPopover();
    }
  }

  useEffect(() => {
    if (!notifOpen) return;
    function onDocMouseDown(e: MouseEvent) {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        closeNotifPopover();
      }
    }
    function onDocKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        closeNotifPopover();
      }
    }
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onDocKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onDocKeyDown);
    };
  }, [notifOpen]);

  const ownerGroups: Array<{ group: string; items: NavItem[] }> = [
    {
      group: 'Overview',
      items: [
        { to: '/manage', label: 'Dashboard', icon: LayoutDashboard, end: true },
        {
          to: '/manage/live-registrations',
          label: 'Live Registration',
          icon: UserCheck,
          badge: pendingRegs.length || pendingLiveRegCount,
        },
        { to: '/manage/attendance', label: 'Attendance', icon: QrCode, end: true },
        { to: '/manage/attendance/manual', label: 'Manual Attendance', icon: CheckSquare },
        { to: '/manage/fees', label: 'Fees', icon: IndianRupee, badge: pendingFeeCount },
        { to: '/manage/enquiries', label: 'Enquiries', icon: UserPlus },
      ],
    },
    {
      group: 'Academics',
      items: [
        { to: '/manage/batches', label: 'Batches', icon: Layers },
        { to: '/manage/students', label: 'Students', icon: Users },
        { to: '/manage/tests', label: 'Tests & Marks', icon: ClipboardCheck },
        { to: '/manage/homework', label: 'Homework', icon: BookOpen },
        { to: '/manage/materials', label: 'Notes', icon: FileText },
        { to: '/manage/reports', label: 'Progress reports', icon: TrendingUp },
      ],
    },
    {
      group: 'Operations',
      items: [
        { to: '/manage/notices', label: 'Notices', icon: Bell },
        { to: '/manage/timetable', label: 'Timetable', icon: CalendarDays },
        { to: '/manage/holidays', label: 'Holidays', icon: CalendarOff },
      ],
    },
    {
      group: 'Administration',
      items: [
        { to: '/demo/whatsapp', label: 'WhatsApp logs', icon: MessageSquare },
        { to: '/manage/settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const studentItems: NavItem[] = [
    { to: '/app', label: 'Home', icon: LayoutDashboard, end: true },
    { to: '/app/scan', label: 'Scan QR', icon: ScanLine },
    { to: '/app/attendance', label: 'Attendance', icon: QrCode },
    { to: '/app/tests', label: 'Tests & Marks', icon: ClipboardCheck },
    { to: '/app/homework', label: 'Homework', icon: BookOpen },
    { to: '/app/materials', label: 'Notes', icon: FileText },
    { to: '/app/timetable', label: 'Timetable', icon: CalendarDays },
    { to: '/app/notices', label: 'Notices', icon: Bell },
    { to: '/app/profile', label: 'My Profile', icon: UserIcon },
  ];

  const parentItems: NavItem[] = [
    { to: '/app', label: 'Home', icon: LayoutDashboard, end: true },
    { to: '/app/fees', label: 'Fees & UPI', icon: IndianRupee },
    { to: '/app/report', label: 'Progress Report', icon: TrendingUp },
    { to: '/app/attendance', label: 'Attendance', icon: QrCode },
    { to: '/app/tests', label: 'Tests & Marks', icon: ClipboardCheck },
    { to: '/app/homework', label: 'Homework', icon: BookOpen },
    { to: '/app/timetable', label: 'Timetable', icon: CalendarDays },
    { to: '/app/notices', label: 'Notices', icon: Bell },
  ];

  const mobileBottomItems: NavItem[] = isStaff
    ? [
        { to: '/manage', label: 'Dashboard', icon: LayoutDashboard, end: true },
        { to: '/manage/attendance', label: 'Attendance', icon: QrCode, end: true },
        { to: '/manage/fees', label: 'Fees', icon: IndianRupee, badge: pendingFeeCount },
        { to: '/manage/students', label: 'Students', icon: Users },
      ]
    : user.role === 'student'
      ? [
          { to: '/app', label: 'Home', icon: LayoutDashboard, end: true },
          { to: '/app/scan', label: 'Scan QR', icon: ScanLine },
          { to: '/app/tests', label: 'Marks', icon: ClipboardCheck },
          { to: '/app/homework', label: 'Tasks', icon: BookOpen },
        ]
      : [
          { to: '/app', label: 'Home', icon: LayoutDashboard, end: true },
          { to: '/app/fees', label: 'Pay Fees', icon: IndianRupee },
          { to: '/app/report', label: 'Report', icon: TrendingUp },
          { to: '/app/attendance', label: 'Attendance', icon: QrCode },
        ];

  const activeSwitchKey =
    user.role === 'owner'
      ? 'owner'
      : user.role === 'parent'
        ? 'parent1'
        : user.loginId === '9000111203'
          ? 'student2'
          : 'student1';

  const renderNavContent = (onItemClick?: () => void) => (
    <div className="flex h-full flex-col">
      <div className="border-b border-gray-200 px-4 py-3.5">
        <p className="truncate text-sm font-semibold text-gray-900">
          {institute?.name || 'Laasya Innovations'}
        </p>
        <p className="truncate text-[11px] text-gray-500">
          {user.role === 'owner'
            ? 'Admin'
            : user.role === 'student'
              ? 'Student'
              : 'Parent'}
        </p>
      </div>

      {user.role === 'parent' && linkedChildren.length > 0 && (
        <div className="border-b border-gray-200 bg-gray-50/70 px-3 py-2.5">
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-gray-500">
            Selected Student
          </label>
          <div className="mt-1">
            <select
              value={selectedChildId}
              onChange={(e) => onSelectChild?.(e.target.value)}
              className="w-full whitespace-nowrap rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-900 focus:border-[var(--brand-primary)] focus:outline-none"
            >
              {linkedChildren.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.rollNo})
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-2.5 py-3">
        {isStaff ? (
          <div className="space-y-4">
            {ownerGroups.map((grp) => (
              <div key={grp.group}>
                <p className="mb-1 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                  {grp.group}
                </p>
                <div className="space-y-0.5">
                  {grp.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end}
                        onClick={onItemClick}
                        className={({ isActive }) =>
                          `flex items-center justify-between rounded-md px-2.5 py-2 text-sm transition ${
                            isActive
                              ? 'bg-[var(--brand-primary-soft)] font-medium text-[var(--brand-primary)]'
                              : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
                          }`
                        }
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className="h-4 w-4 shrink-0" />
                          <span>{item.label}</span>
                        </span>
                        {typeof item.badge === 'number' && item.badge > 0 && (
                          <span className="rounded-full bg-[var(--brand-primary)] px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums">
                            {item.badge}
                          </span>
                        )}
                      </NavLink>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-0.5">
            {(user.role === 'student' ? studentItems : parentItems).map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={onItemClick}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition ${
                      isActive
                        ? 'bg-[var(--brand-primary-soft)] font-medium text-[var(--brand-primary)]'
                        : 'text-gray-700 hover:bg-gray-100 hover:text-gray-900'
                    }`
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        )}
      </nav>

      <div className="border-t border-gray-200 p-3 text-xs">
        {isStaff && (
          <a
            href="/live-register"
            target="_blank"
            rel="noreferrer"
            className="mb-1.5 flex items-center justify-between rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-gray-700 hover:bg-gray-100"
          >
            <span>Live Registration Form</span>
            <ExternalLink className="h-3.5 w-3.5 text-gray-400" />
          </a>
        )}
        <a
          href="/enquire"
          target="_blank"
          rel="noreferrer"
          className="mb-2 flex items-center justify-between rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-gray-700 hover:bg-gray-100"
        >
          <span>Public Enquiry Form</span>
          <ExternalLink className="h-3.5 w-3.5 text-gray-400" />
        </a>
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <p className="truncate font-medium text-gray-900">{user.name}</p>
            <p className="truncate text-[11px] text-gray-500">ID: {user.loginId}</p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8F9FA] text-gray-900">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden w-60 shrink-0 border-r border-gray-200 bg-white lg:block">
        <div className="sticky top-0 h-screen">{renderNavContent()}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-gray-900/40" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-3.5 rounded-md p-1 text-gray-500 hover:bg-gray-100"
            >
              <X className="h-4 w-4" />
            </button>
            {renderNavContent(() => setMobileMenuOpen(false))}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="no-print sticky top-0 z-30 border-b border-gray-200 bg-white">
          <div className="flex h-14 items-center justify-between gap-2 px-3 sm:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-gray-200 text-gray-700 hover:bg-gray-50 lg:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex min-w-0 items-center lg:hidden">
                <span className="truncate text-sm font-semibold text-gray-900">
                  {institute?.name || 'Laasya Innovations'}
                </span>
              </div>
              <div className="hidden items-center gap-2 text-xs text-gray-500 lg:flex">
                <ShieldCheck className="h-3.5 w-3.5 text-gray-400" />
                <span>
                  {user.role === 'student'
                    ? 'Isolated Student View (Peer profiles hidden)'
                    : user.role === 'parent'
                      ? institute?.name || 'Laasya Innovations'
                      : `${institute?.name || 'Laasya Innovations'} — ${institute?.hours || 'Mon - Sat'}`}
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              {isStaff && (
                <div className="relative" ref={notifContainerRef}>
                  <button
                    type="button"
                    aria-label="Admin Notifications"
                    onClick={handleToggleNotifBell}
                    className="relative inline-flex h-8 w-8 items-center justify-center rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                  >
                    <Bell className="h-4 w-4" />
                    {unseenNotifCount > 0 && (
                      <span className="absolute -right-1 -top-1 rounded-full bg-red-700 px-1 text-[10px] font-semibold text-white tabular-nums">
                        {unseenNotifCount}
                      </span>
                    )}
                  </button>

                  {notifOpen && (
                    <div className="absolute right-0 z-50 mt-2 w-80 rounded-lg border border-gray-200 bg-white p-3 shadow-lg">
                      <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                        <span className="text-xs font-semibold text-gray-900">
                          Admin Notifications{visibleNotifCount > 0 ? ` (${visibleNotifCount})` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={closeNotifPopover}
                          className="text-gray-400 hover:text-gray-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-2 max-h-72 space-y-2.5 overflow-y-auto">
                        {visibleRegs.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                                New Live Registrations ({visibleRegs.length})
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  markNotifIdsSeen(allNotifIds);
                                  closeNotifPopover();
                                  navigate('/manage/live-registrations');
                                }}
                                className="text-[11px] font-medium text-[var(--brand-primary)] hover:underline"
                              >
                                Review all
                              </button>
                            </div>
                            {visibleRegs.slice(0, 5).map((r) => (
                              <button
                                key={r.id}
                                type="button"
                                onClick={() => {
                                  markNotifIdsSeen([`reg:${r.id}`]);
                                  closeNotifPopover();
                                  navigate('/manage/live-registrations');
                                }}
                                className="w-full rounded-md border border-blue-200 bg-blue-50 p-2.5 text-left text-xs transition hover:bg-blue-100"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-gray-900">{r.name}</span>
                                  <span className="font-mono text-[11px] text-blue-900">{r.phone}</span>
                                </div>
                                <p className="mt-0.5 truncate text-[11px] text-gray-600">
                                  {r.courses.length > 0 ? r.courses.join(', ') : 'New registration'} ·{' '}
                                  {formatDateTime(r.createdAt)}
                                </p>
                              </button>
                            ))}
                          </div>
                        )}

                        {visibleOtps.length > 0 && (
                          <div className="space-y-1.5">
                            <span className="block text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                              Student Forgot Password OTPs ({visibleOtps.length})
                            </span>
                            {visibleOtps.map((o) => (
                              <div
                                key={o.id}
                                className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs"
                              >
                                <div className="flex items-center justify-between">
                                  <span className="font-semibold text-gray-900">{o.studentName}</span>
                                  <span className="font-mono font-bold tracking-wider text-amber-900">
                                    OTP: {o.otpCode}
                                  </span>
                                </div>
                                <p className="mt-0.5 text-gray-700">Mobile: {o.mobile}</p>
                                <p className="mt-0.5 text-[11px] text-gray-500">
                                  {o.email ? `Also emailed to ${o.email}` : 'No email linked (Admin OTP)'} ·{' '}
                                  {formatDateTime(o.createdAt)}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}

                        {visibleNotifCount === 0 && (
                          <p className="py-4 text-center text-xs text-gray-500">
                            No new notifications right now.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {user.role === 'parent' && linkedChildren.length > 0 && (
                <div className="hidden items-center gap-1.5 sm:flex">
                  <span className="whitespace-nowrap text-xs text-gray-500">Child:</span>
                  <select
                    aria-label="Switch child"
                    value={selectedChildId}
                    onChange={(e) => onSelectChild?.(e.target.value)}
                    className="h-8 truncate whitespace-nowrap rounded-md border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-800 focus:border-[var(--brand-primary)] focus:outline-none"
                  >
                    {linkedChildren.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {demoMode ? (
                <div className="flex items-center gap-1.5">
                  <span className="hidden whitespace-nowrap text-xs text-gray-500 sm:inline">View as:</span>
                  <select
                    aria-label="Switch portal role"
                    value={activeSwitchKey}
                    onChange={async (e) => {
                      const key = e.target.value as 'owner' | 'student1' | 'student2' | 'parent1';
                      await onDemoSwitch(key);
                      if (key === 'owner') navigate('/manage');
                      else navigate('/app');
                    }}
                    className="h-8 max-w-[160px] truncate whitespace-nowrap rounded-md border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-800 focus:border-[var(--brand-primary)] focus:outline-none sm:max-w-none"
                  >
                    <option value="owner">Admin</option>
                    <option value="student1">Student: Aarav Reddy</option>
                    <option value="student2">Student: Ananya Sharma</option>
                    <option value="parent1">Parent: Srinivas Reddy</option>
                  </select>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              )}
            </div>
          </div>

          {user.role === 'parent' && linkedChildren.length > 0 && (
            <div className="flex items-center justify-between gap-2 border-t border-gray-100 bg-gray-50 px-3 py-1.5 sm:hidden">
              <span className="whitespace-nowrap text-[11px] font-medium text-gray-500">Child:</span>
              <select
                aria-label="Switch child mobile"
                value={selectedChildId}
                onChange={(e) => onSelectChild?.(e.target.value)}
                className="flex-1 whitespace-nowrap rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-900 focus:border-[var(--brand-primary)] focus:outline-none"
              >
                {linkedChildren.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.rollNo})
                  </option>
                ))}
              </select>
            </div>
          )}
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 px-3 py-4 pb-24 sm:px-6 sm:py-6 lg:pb-8">
          {children}
        </main>

        {/* Mobile Bottom Navigation */}
        <nav
          aria-label="Mobile navigation"
          className="no-print fixed bottom-0 left-0 right-0 z-30 flex items-center justify-around border-t border-gray-200 bg-white px-1 py-1.5 lg:hidden"
        >
          {mobileBottomItems.map((item) => {
            const Icon = item.icon;
            const active = item.end
              ? location.pathname === item.to
              : location.pathname.startsWith(item.to);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={`relative flex min-h-[44px] min-w-[56px] flex-col items-center justify-center rounded-md px-2 py-1 text-[11px] ${
                  active ? 'font-semibold text-[var(--brand-primary)]' : 'text-gray-600'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="mt-0.5 truncate">{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="absolute right-2 top-1 rounded-full bg-[var(--brand-primary)] px-1 text-[9px] font-semibold text-white">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="flex min-h-[44px] min-w-[56px] flex-col items-center justify-center rounded-md px-2 py-1 text-[11px] text-gray-600"
          >
            <Menu className="h-4 w-4" />
            <span className="mt-0.5">All Tabs</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
