import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  MapPinOff,
  ScanLine,
  ShieldCheck,
  Send,
  QrCode,
} from 'lucide-react';
import { apiFetch, formatDate, formatDateTime } from '../../lib/api';
import { Button, Card, PageHeader, ScoreTrendChart, StatCard, StatusBadge } from '../../components/UI';

interface StudentHomeData {
  profile: {
    id: string;
    roll_no: string;
    name: string;
    phone: string;
    email: string;
    join_date: string;
    status: string;
    parent_name: string;
    parent_phone: string;
  };
  batches: Array<{
    id: string;
    code: string;
    name: string;
    courses: string[];
    days: string;
    start_time: string;
    end_time: string;
    room: string;
    teacher_name: string | null;
  }>;
  attendancePercentage: number;
  attendanceHistory: Array<{
    id: string;
    batch_name: string;
    date: string;
    status: string;
    source: string;
    distance_m: number | null;
    marked_at: string;
  }>;
  activeQrSessions: Array<{
    id: string;
    batch_id: string;
    batch_name: string;
    batch_code: string;
    date: string;
    radius_m: number;
    my_status: string | null;
  }>;
  tests: Array<{
    testId: string;
    title: string;
    subject: string;
    testDate: string;
    maxMarks: number;
    marks: number | null;
    absent: boolean;
    percentage: number;
    grade: string;
    rank: number | null;
    totalParticipants: number;
    remarks: string;
  }>;
  homework: Array<{
    id: string;
    batch_name: string;
    subject: string;
    title: string;
    description: string;
    due_date: string;
    my_status: string;
    my_note: string | null;
  }>;
  notes: Array<{
    id: string;
    course: string;
    title: string;
    summary: string;
    content: string;
    resource_type: string;
  }>;
  notices: Array<{
    id: string;
    title: string;
    body: string;
    priority: string;
    batch_name: string | null;
    created_at: string;
  }>;
  timetable: Array<{
    id: string;
    batch_name: string;
    day_of_week: string;
    start_time: string;
    end_time: string;
    subject: string;
    room: string;
    teacher_name: string;
  }>;
  campusSettings: {
    name: string;
    geofence_radius_m: number;
  };
}

export function StudentPortal({ demoMode = false }: { demoMode?: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [data, setData] = useState<StudentHomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [sessionCodeInput, setSessionCodeInput] = useState('');
  const [batchCodeInputs, setBatchCodeInputs] = useState<Record<string, string>>({});
  const [scanResult, setScanResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [scanning, setScanning] = useState(false);

  async function load() {
    try {
      const res = await apiFetch<StudentHomeData>('/api/student/home');
      setData(res);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [location.pathname]);

  async function handleGpsScan(sessionId?: string, code?: string) {
    const cleanCode = (code ?? (sessionId ? batchCodeInputs[sessionId] || '' : sessionCodeInput)).trim().toUpperCase();
    if (!demoMode && !cleanCode) {
      setScanResult({
        ok: false,
        message: "Enter today's 6-character classroom QR code shown by your instructor.",
      });
      return;
    }
    setScanning(true);
    setScanResult(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setScanResult({ ok: false, message: 'Device GPS is not supported in this browser.' });
      setScanning(false);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await apiFetch<{ accepted: boolean; batchName: string; distanceMeters: number }>(
            '/api/student/scan',
            {
              method: 'POST',
              body: JSON.stringify({
                sessionId: sessionId || undefined,
                sessionCode: cleanCode || undefined,
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
              }),
            }
          );
          setScanResult({
            ok: true,
            message: `Checked in to ${res.batchName} (${res.distanceMeters}m from campus).`,
          });
          setSessionCodeInput('');
          if (sessionId) {
            setBatchCodeInputs((prev) => ({ ...prev, [sessionId]: '' }));
          }
          await load();
        } catch (err) {
          setScanResult({
            ok: false,
            message: err instanceof Error ? err.message : 'Scan rejected',
          });
        } finally {
          setScanning(false);
        }
      },
      (geoErr) => {
        setScanResult({
          ok: false,
          message: `Location permission denied (${geoErr.message}). Enable GPS to mark attendance.`,
        });
        setScanning(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  async function handleScan(
    mode: 'inside_campus' | 'outside_campus',
    sessionId?: string,
    code?: string
  ) {
    setScanning(true);
    setScanResult(null);
    try {
      const res = await apiFetch<{ accepted: boolean; batchName: string; distanceMeters: number }>(
        '/api/student/scan',
        {
          method: 'POST',
          body: JSON.stringify({
            sessionId: sessionId || undefined,
            sessionCode: code || sessionCodeInput || undefined,
            mode,
          }),
        }
      );
      setScanResult({
        ok: true,
        message: `Checked in to ${res.batchName} (${res.distanceMeters}m from campus).`,
      });
      await load();
    } catch (err) {
      setScanResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Scan rejected',
      });
    } finally {
      setScanning(false);
    }
  }

  async function submitHomework(hwId: string) {
    await apiFetch(`/api/student/homework/${hwId}/submit`, {
      method: 'POST',
      body: JSON.stringify({ note: 'Completed and submitted via Student Portal' }),
    });
    await load();
  }

  if (loading || !data) {
    return <div className="py-12 text-center text-sm text-gray-500">Loading student portal...</div>;
  }

  const sub = location.pathname.replace(/^\/app\/?/, '').split('/')[0] || 'home';

  // /app/scan (Step 3)
  if (sub === 'scan') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Scan Campus QR Attendance"
          subtitle={`Geofence enabled: scans must be within ${data.campusSettings?.geofence_radius_m || 150}m of ${data.campusSettings?.name || 'Laasya Innovations'}.`}
        />

        {scanResult && (
          <div
            className={`flex items-start gap-2.5 rounded-md border px-4 py-3 text-xs font-medium ${
              scanResult.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {scanResult.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            ) : (
              <MapPinOff className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
            )}
            <span>{scanResult.message}</span>
          </div>
        )}

        {data.activeQrSessions.length === 0 ? (
          <Card>
            <div className="py-4 text-center">
              <QrCode className="mx-auto h-8 w-8 text-gray-400" />
              <h2 className="mt-2 text-sm font-semibold text-gray-900">No Active QR Session in Your Batches</h2>
              <p className="mt-1 text-xs text-gray-500">
                Ask your instructor to click &quot;Start QR&quot; in Attendance, or enter a live session code below.
              </p>
              <div className="mx-auto mt-4 flex max-w-sm flex-col gap-2 sm:flex-row">
                <input
                  value={sessionCodeInput}
                  onChange={(e) => setSessionCodeInput(e.target.value.toUpperCase())}
                  placeholder="Enter 6-char code"
                  className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-center font-mono text-sm uppercase"
                />
                {demoMode ? (
                  <Button
                    size="sm"
                    disabled={!sessionCodeInput || scanning}
                    onClick={() => handleScan('inside_campus', undefined, sessionCodeInput)}
                  >
                    Simulate scan
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={!sessionCodeInput || scanning}
                    onClick={() => handleGpsScan(undefined, sessionCodeInput)}
                  >
                    {scanning ? 'Locating...' : 'Verify & Check In'}
                  </Button>
                )}
              </div>
              {demoMode && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!sessionCodeInput || scanning}
                  className="mt-2"
                  onClick={() => handleScan('outside_campus', undefined, sessionCodeInput)}
                >
                  Simulate scan from outside campus
                </Button>
              )}
            </div>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {data.activeQrSessions.map((sess) => (
              <Card key={sess.id}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono text-xs text-gray-500">{sess.batch_code}</span>
                    <h3 className="text-base font-semibold text-gray-900">{sess.batch_name}</h3>
                    <p className="mt-0.5 text-xs text-gray-500">
                      Date: {sess.date} | Campus radius: {sess.radius_m}m
                    </p>
                  </div>
                  {sess.my_status ? (
                    <StatusBadge status={sess.my_status} />
                  ) : (
                    <StatusBadge status="active" label="Open" />
                  )}
                </div>

                {!sess.my_status && (
                  <div className="mt-4 space-y-2">
                    {demoMode ? (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Button
                          size="sm"
                          disabled={scanning}
                          onClick={() => handleScan('inside_campus', sess.id)}
                          className="flex-1"
                        >
                          <ScanLine className="h-3.5 w-3.5" />
                          Simulate scan
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={scanning}
                          onClick={() => handleScan('outside_campus', sess.id)}
                          className="flex-1"
                        >
                          <MapPinOff className="h-3.5 w-3.5" />
                          From outside campus
                        </Button>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          value={batchCodeInputs[sess.id] || ''}
                          onChange={(e) =>
                            setBatchCodeInputs((prev) => ({
                              ...prev,
                              [sess.id]: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6),
                            }))
                          }
                          placeholder="Enter today's 6-char QR code"
                          maxLength={6}
                          className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-center font-mono text-sm uppercase tracking-widest focus:border-[var(--brand-primary)] focus:outline-none"
                        />
                        <Button
                          size="sm"
                          disabled={scanning || (batchCodeInputs[sess.id] || '').trim().length < 6}
                          onClick={() => handleGpsScan(sess.id, batchCodeInputs[sess.id])}
                        >
                          <ScanLine className="h-3.5 w-3.5" />
                          {scanning ? 'Verifying...' : 'Verify QR & GPS'}
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  }

  // /app/attendance
  if (sub === 'attendance') {
    return (
      <div className="space-y-6">
        <PageHeader title="My Attendance" subtitle={`${data.profile.name} (${data.profile.roll_no})`} />
        <Card padding={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Batch</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Method</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.attendanceHistory.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-3 text-gray-700">{formatDate(a.date)}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{a.batch_name}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="px-4 py-3 text-gray-500">
                      {a.source.toUpperCase()}
                      {a.distance_m ? ` (${a.distance_m}m)` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    );
  }

  // /app/tests
  if (sub === 'tests') {
    return (
      <div className="space-y-6">
        <PageHeader
          title="My Test Results"
          subtitle="Only your own scores and batch rank are visible. Peer profiles are kept private."
        />
        <Card>
          <h2 className="mb-3 text-sm font-semibold text-gray-900">Score Trend</h2>
          <ScoreTrendChart tests={data.tests} />
        </Card>
        <Card padding={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="px-4 py-3">Test</th>
                  <th className="px-4 py-3">Subject</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">My Score</th>
                  <th className="px-4 py-3">My Rank</th>
                  <th className="px-4 py-3">Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.tests.map((t) => (
                  <tr key={t.testId}>
                    <td className="px-4 py-3 font-medium text-gray-900">{t.title}</td>
                    <td className="px-4 py-3 text-gray-600">{t.subject}</td>
                    <td className="px-4 py-3 text-gray-500">{formatDate(t.testDate)}</td>
                    <td className="px-4 py-3 font-semibold text-gray-900 tabular-nums">
                      {t.marks ?? '-'} / {t.maxMarks} ({t.percentage}%)
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {t.rank ? `Rank ${t.rank} of ${t.totalParticipants}` : '-'}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status="published" label={t.grade} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    );
  }

  // /app/homework
  if (sub === 'homework') {
    return (
      <div className="space-y-6">
        <PageHeader title="My Homework" subtitle="Practice assignments for your enrolled batches." />
        <div className="space-y-3">
          {data.homework.map((h) => (
            <Card key={h.id}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium">
                      {h.subject}
                    </span>
                    <StatusBadge status={h.my_status} />
                  </div>
                  <h3 className="mt-1.5 text-sm font-semibold text-gray-900">{h.title}</h3>
                  <p className="mt-0.5 text-xs text-gray-600">{h.description}</p>
                  <p className="mt-1 text-[11px] text-gray-400">
                    {h.batch_name} | Due: {formatDate(h.due_date)}
                  </p>
                </div>
                {h.my_status === 'pending' && (
                  <Button size="sm" onClick={() => submitHomework(h.id)}>
                    <Send className="h-3.5 w-3.5" />
                    Mark Submitted
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  // /app/materials
  if (sub === 'materials') {
    return (
      <div className="space-y-6">
        <PageHeader title="Study Notes & Materials" subtitle="Reference notes for your enrolled courses." />
        <div className="grid gap-4 md:grid-cols-2">
          {data.notes.map((n) => (
            <Card key={n.id}>
              <div className="flex items-center justify-between">
                <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium text-gray-800">
                  {n.course}
                </span>
                <span className="text-[11px] text-gray-500">{n.resource_type}</span>
              </div>
              <h3 className="mt-2 text-sm font-semibold text-gray-900">{n.title}</h3>
              <p className="mt-1 text-xs text-gray-600">{n.summary}</p>
              <pre className="mt-3 overflow-x-auto rounded border border-gray-200 bg-gray-50 p-3 font-mono text-[11px] text-gray-800 whitespace-pre-wrap">
                {n.content}
              </pre>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  // /app/timetable
  if (sub === 'timetable') {
    return (
      <div className="space-y-6">
        <PageHeader title="My Weekly Timetable" subtitle="Monday - Saturday class slots (Sundays closed)." />
        <Card padding={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="px-4 py-3">Day</th>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Subject</th>
                  <th className="px-4 py-3">Instructor</th>
                  <th className="px-4 py-3">Room</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.timetable.map((slot) => (
                  <tr key={slot.id}>
                    <td className="px-4 py-3 font-medium text-gray-900">{slot.day_of_week}</td>
                    <td className="px-4 py-3 font-mono text-gray-700">
                      {slot.start_time} - {slot.end_time}
                    </td>
                    <td className="px-4 py-3 text-gray-800">{slot.subject}</td>
                    <td className="px-4 py-3 text-gray-600">{slot.teacher_name}</td>
                    <td className="px-4 py-3 text-gray-500">{slot.room}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    );
  }

  // /app/notices
  if (sub === 'notices') {
    return (
      <div className="space-y-6">
        <PageHeader title="Notices" subtitle="Institute and batch announcements." />
        <div className="space-y-3">
          {data.notices.map((n) => (
            <Card key={n.id}>
              <div className="flex items-center gap-2">
                <StatusBadge status={n.priority === 'Important' ? 'rejected' : 'neutral'} label={n.priority} />
                <span className="text-xs text-gray-500">
                  {n.batch_name || 'All Batches'} | {formatDateTime(n.created_at)}
                </span>
              </div>
              <h3 className="mt-1.5 text-sm font-semibold text-gray-900">{n.title}</h3>
              <p className="mt-1 text-xs text-gray-600">{n.body}</p>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  // /app/profile
  if (sub === 'profile') {
    return (
      <div className="space-y-6">
        <PageHeader title="My Profile" subtitle="Personal enrollment record (private to your account)." />
        <Card className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 text-sm">
            <div>
              <p className="text-xs text-gray-500">Full Name</p>
              <p className="font-semibold text-gray-900">{data.profile.name}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Roll Number</p>
              <p className="font-mono font-semibold text-gray-900">{data.profile.roll_no}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Email</p>
              <p className="text-gray-800">{data.profile.email}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Phone</p>
              <p className="text-gray-800">{data.profile.phone}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Parent / Guardian</p>
              <p className="text-gray-800">
                {data.profile.parent_name} ({data.profile.parent_phone})
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Joined On</p>
              <p className="text-gray-800">{formatDate(data.profile.join_date)}</p>
            </div>
          </div>
          <div className="flex items-start gap-2 rounded-md border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary)]" />
            <span>
              Privacy Guarantee: Student accounts cannot browse or query other students&apos; profiles, marks, or
              attendance records.
            </span>
          </div>
        </Card>
      </div>
    );
  }

  // Default: Student Home (/app)
  const latestTest = data.tests[data.tests.length - 1];
  const pendingHw = data.homework.filter((h) => h.my_status === 'pending').length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${data.profile.name}`}
        subtitle={`Roll No: ${data.profile.roll_no} | Enrolled in ${data.batches.length} batch(es)`}
        actions={
          <Button size="sm" onClick={() => navigate('/app/scan')}>
            <ScanLine className="h-3.5 w-3.5" />
            Scan QR Attendance
          </Button>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="My Attendance"
          value={`${data.attendancePercentage}%`}
          subtext={`${data.attendanceHistory.length} recorded sessions`}
          onClick={() => navigate('/app/attendance')}
        />
        <StatCard
          label="Latest Published Score"
          value={latestTest ? `${latestTest.percentage}%` : 'Pending'}
          subtext={
            latestTest
              ? `${latestTest.subject} — Rank ${latestTest.rank || '-'} of ${latestTest.totalParticipants}`
              : 'No published tests yet'
          }
          onClick={() => navigate('/app/tests')}
        />
        <StatCard
          label="Pending Homework"
          value={pendingHw}
          subtext={`${data.notes.length} study notes available`}
          onClick={() => navigate('/app/homework')}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 text-sm font-semibold text-gray-900">My Enrolled Batches</h2>
          <div className="space-y-2.5">
            {data.batches.map((b) => (
              <div key={b.id} className="rounded-md border border-gray-200 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-gray-900">{b.name}</span>
                  <span className="font-mono text-gray-500">{b.code}</span>
                </div>
                <p className="mt-1 text-gray-600">
                  {b.days} | {b.start_time} - {b.end_time} | {b.room} | {b.teacher_name}
                </p>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <h2 className="mb-3 text-sm font-semibold text-gray-900">Recent Notices</h2>
          <div className="divide-y divide-gray-100">
            {data.notices.slice(0, 4).map((n) => (
              <div key={n.id} className="py-2.5 text-xs">
                <p className="font-semibold text-gray-900">{n.title}</p>
                <p className="mt-0.5 text-gray-600">{n.body}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
