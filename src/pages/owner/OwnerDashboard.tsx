import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Users,
  UserX,
  IndianRupee,
  Clock,
  QrCode,
  ClipboardCheck,
  UserPlus,
  UserCheck,
  Power,
  ArrowRight,
  CheckCircle2,
} from 'lucide-react';
import { apiFetch, formatDate, formatINR, type LiveRegistrationState } from '../../lib/api';
import { Button, Card, PageHeader, StatCard, StatusBadge } from '../../components/UI';

interface DashboardData {
  today: string;
  dayName: string;
  isSundayClosed: boolean;
  metrics: {
    totalStudents: number;
    activeBatches: number;
    feesCollectedMonth: number;
    pendingVerificationCount: number;
    dueFeesTotal: number;
    dueFeesCount: number;
    absentTodayCount: number;
    pendingLiveRegistrationsCount?: number;
  };
  liveRegistration?: LiveRegistrationState & { pendingCount: number };
  todayClasses: Array<{
    id: string;
    code: string;
    name: string;
    courses: string[];
    teacherName: string | null;
    startTime: string;
    endTime: string;
    room: string;
    enrolledCount: number;
    presentCount: number;
    lateCount: number;
    absentCount: number;
    activeQr: { id: string; session_code: string } | null;
  }>;
  absentToday: Array<{
    id: string;
    batch_name: string;
    roll_no: string;
    student_name: string;
    parent_name: string;
    parent_phone: string;
  }>;
  pendingPayments: Array<{
    id: string;
    student_name: string;
    roll_no: string;
    batch_name: string;
    amount: number;
    utr: string;
    paid_at: string;
  }>;
  newEnquiries: Array<{
    id: string;
    name: string;
    phone: string;
    courses: string[];
    status: string;
    demo_date: string | null;
  }>;
  draftTests: Array<{
    id: string;
    title: string;
    batch_name: string;
    subject: string;
    max_marks: number;
  }>;
}

export function OwnerDashboard({ onRefreshCounts }: { onRefreshCounts: () => void }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [togglingLiveReg, setTogglingLiveReg] = useState(false);
  const navigate = useNavigate();

  async function load() {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<DashboardData>('/api/manage/dashboard');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function quickVerify(invoiceId: string) {
    setVerifyingId(invoiceId);
    try {
      await apiFetch(`/api/manage/fees/${invoiceId}/verify`, { method: 'POST' });
      await load();
      onRefreshCounts();
    } finally {
      setVerifyingId(null);
    }
  }

  async function toggleLiveRegistration(enabled: boolean) {
    setTogglingLiveReg(true);
    try {
      await apiFetch('/api/manage/live-registrations/toggle', {
        method: 'POST',
        body: JSON.stringify({ enabled, resetWindow30Days: enabled && !data?.liveRegistration?.isOpen }),
      });
      await load();
      onRefreshCounts();
    } finally {
      setTogglingLiveReg(false);
    }
  }

  if (loading) {
    return <div className="py-12 text-center text-sm text-gray-500">Loading admin dashboard...</div>;
  }

  if (error || !data) {
    return (
      <Card>
        <div className="py-8 text-center">
          <p className="text-sm font-medium text-red-700">{error || 'Dashboard data unavailable.'}</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={load}>
            Retry
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Owner Dashboard"
        subtitle={`${data.dayName}, ${formatDate(data.today)} — ${
          data.isSundayClosed ? 'Sunday (Campus Closed)' : 'Institute Operational'
        }`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => navigate('/manage/attendance')}>
              <QrCode className="h-3.5 w-3.5" />
              QR Attendance
            </Button>
            <Button size="sm" onClick={() => navigate('/manage/fees/review')}>
              <IndianRupee className="h-3.5 w-3.5" />
              Review Payments ({data.metrics.pendingVerificationCount})
            </Button>
          </>
        }
      />

      {/* Live Student Self-Registration Quick Control */}
      {data.liveRegistration && (
        <Card>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <UserCheck className="h-4 w-4 text-[var(--brand-primary)]" />
                <span className="text-sm font-semibold text-gray-900">
                  Live Student Registration (30-Day Window)
                </span>
                <StatusBadge
                  status={data.liveRegistration.isOpen ? 'active' : 'closed'}
                  label={
                    data.liveRegistration.isOpen
                      ? `ON · ${data.liveRegistration.daysRemaining}d left`
                      : 'OFF'
                  }
                />
                {data.liveRegistration.pendingCount > 0 && (
                  <StatusBadge
                    status="pending_verification"
                    label={`${data.liveRegistration.pendingCount} Pending Approval`}
                  />
                )}
              </div>
              <p className="text-xs text-gray-600">
                {data.liveRegistration.isOpen
                  ? 'Students can self-register from the Login page. Approve genuine students to auto-enable their portal (ID: mobile, Temp Pass: last 4 digits).'
                  : 'Turn ON to let up to 200 existing students submit their registration details for your approval.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={data.liveRegistration.isOpen ? 'outline' : 'primary'}
                disabled={togglingLiveReg}
                onClick={() => toggleLiveRegistration(!data.liveRegistration?.isOpen)}
              >
                <Power className="h-3.5 w-3.5" />
                {data.liveRegistration.isOpen ? 'Turn OFF' : 'Turn ON'}
              </Button>
              <Button size="sm" onClick={() => navigate('/manage/live-registrations')}>
                Open Panel ({data.liveRegistration.pendingCount})
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Top Metrics */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Students"
          value={data.metrics.totalStudents}
          subtext={`${data.metrics.activeBatches} active batches`}
          icon={<Users className="h-4 w-4" />}
          onClick={() => navigate('/manage/students')}
        />
        <StatCard
          label="Absent Today"
          value={data.metrics.absentTodayCount}
          subtext="Across scheduled sessions"
          icon={<UserX className="h-4 w-4" />}
          onClick={() => navigate('/manage/attendance')}
        />
        <StatCard
          label="Fees Collected (Month)"
          value={formatINR(data.metrics.feesCollectedMonth)}
          subtext={`${formatINR(data.metrics.dueFeesTotal)} due (${data.metrics.dueFeesCount} invoices)`}
          icon={<IndianRupee className="h-4 w-4" />}
          onClick={() => navigate('/manage/fees')}
        />
        <StatCard
          label="Payments to Verify"
          value={data.metrics.pendingVerificationCount}
          subtext="Awaiting Owner confirmation"
          icon={<Clock className="h-4 w-4" />}
          onClick={() => navigate('/manage/fees/review')}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Today's Classes */}
        <Card className="lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-gray-900">Today&apos;s Classes</h2>
              <p className="text-xs text-gray-500">Mon - Sat schedule (9:00 AM - 7:00 PM)</p>
            </div>
            <Link
              to="/manage/attendance"
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-primary)] hover:underline"
            >
              Manage Attendance <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="divide-y divide-gray-100">
            {data.todayClasses.map((cls) => (
              <div key={cls.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-medium text-gray-500">{cls.code}</span>
                    <p className="text-sm font-medium text-gray-900">{cls.name}</p>
                    {cls.activeQr && <StatusBadge status="active" label="QR Live" />}
                  </div>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {cls.startTime} - {cls.endTime} | {cls.room} | {cls.teacherName || 'Faculty'}
                  </p>
                </div>
                <div className="flex items-center gap-3 self-start sm:self-center">
                  <div className="text-right text-xs tabular-nums">
                    <span className="font-medium text-emerald-700">{cls.presentCount + cls.lateCount} Present</span>
                    <span className="mx-1.5 text-gray-300">/</span>
                    <span className="text-gray-600">{cls.enrolledCount} Total</span>
                  </div>
                  <Button
                    size="sm"
                    variant={cls.activeQr ? 'primary' : 'outline'}
                    onClick={() => navigate(`/manage/attendance?start=${cls.id}`)}
                  >
                    {cls.activeQr ? 'Open QR' : 'Start QR'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Payments to Verify */}
        <Card className="lg:col-span-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-gray-900">Payments to Verify</h2>
              <p className="text-xs text-gray-500">One-tap confirm to issue PDF receipt</p>
            </div>
            <Link
              to="/manage/fees/review"
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--brand-primary)] hover:underline"
            >
              View All <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {data.pendingPayments.length === 0 ? (
            <p className="py-6 text-center text-xs text-gray-500">All UPI payments have been verified.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {data.pendingPayments.slice(0, 5).map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-gray-900">{p.student_name}</p>
                    <p className="truncate text-xs text-gray-500">
                      {formatINR(p.amount)} | <span className="font-mono">{p.utr || 'UPI'}</span>
                    </p>
                  </div>
                  <Button
                    size="sm"
                    disabled={verifyingId === p.id}
                    onClick={() => quickVerify(p.id)}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {verifyingId === p.id ? 'Saving...' : 'Received'}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Absent Today */}
        <Card className="lg:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-900">Who Is Absent Today</h2>
            <Link to="/manage/attendance" className="text-xs font-medium text-[var(--brand-primary)] hover:underline">
              Register
            </Link>
          </div>
          {data.absentToday.length === 0 ? (
            <p className="py-4 text-xs text-gray-500">No absences recorded today yet.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {data.absentToday.map((a) => (
                <div key={a.id} className="py-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-gray-900">{a.student_name}</span>
                    <StatusBadge status="absent" />
                  </div>
                  <p className="mt-0.5 text-gray-500">{a.batch_name}</p>
                  <p className="mt-0.5 text-gray-500">
                    Parent: {a.parent_name} ({a.parent_phone})
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Draft Tests */}
        <Card className="lg:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-900">Tests Ready to Publish</h2>
            <Link to="/manage/tests" className="text-xs font-medium text-[var(--brand-primary)] hover:underline">
              Tests & Marks
            </Link>
          </div>
          {data.draftTests.length === 0 ? (
            <p className="py-4 text-xs text-gray-500">No pending draft tests.</p>
          ) : (
            <div className="space-y-2.5">
              {data.draftTests.map((t) => (
                <div key={t.id} className="rounded-md border border-gray-200 bg-gray-50/70 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-gray-900">{t.title}</p>
                      <p className="text-xs text-gray-500">
                        {t.batch_name} | Max: {t.max_marks}
                      </p>
                    </div>
                    <StatusBadge status="draft" />
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2.5 w-full"
                    onClick={() => navigate('/manage/tests')}
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" />
                    Enter Marks & Publish
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Recent Enquiries */}
        <Card className="lg:col-span-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-900">Recent Enquiries</h2>
            <Link to="/manage/enquiries" className="text-xs font-medium text-[var(--brand-primary)] hover:underline">
              Pipeline
            </Link>
          </div>
          {data.newEnquiries.length === 0 ? (
            <p className="py-4 text-xs text-gray-500">No new enquiries right now.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {data.newEnquiries.map((e) => (
                <div key={e.id} className="py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-gray-900">{e.name}</span>
                    <StatusBadge status={e.status} />
                  </div>
                  <p className="mt-0.5 text-gray-600">{e.courses.join(', ')}</p>
                  <p className="mt-0.5 text-gray-500">{e.phone}</p>
                </div>
              ))}
            </div>
          )}
          <Button
            size="sm"
            variant="outline"
            className="mt-2 w-full"
            onClick={() => navigate('/manage/enquiries')}
          >
            <UserPlus className="h-3.5 w-3.5" />
            Manage Enquiries
          </Button>
        </Card>
      </div>
    </div>
  );
}
