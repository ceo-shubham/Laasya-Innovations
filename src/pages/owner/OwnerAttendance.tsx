import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { QrCode, CheckCircle2, CheckSquare, Clock, XCircle, MapPin, RefreshCw } from 'lucide-react';
import { apiFetch, COURSES_LIST, formatDateTime, localTodayISO } from '../../lib/api';
import { Button, Card, PageHeader, StatusBadge } from '../../components/UI';

interface BatchSummary {
  id: string;
  code: string;
  name: string;
  courses?: string[];
  start_time: string;
  end_time: string;
  room: string;
  teacher_name: string | null;
  enrolled_count: number;
}

interface ActiveSession {
  id: string;
  batch_id: string;
  batch_name: string;
  batch_code: string;
  session_code: string;
  date: string;
  campus_lat: number;
  campus_lng: number;
  radius_m: number;
  qrSvg: string;
  scannedCount: number;
  totalInBatch: number;
  scannedStudents: Array<{
    student_id: string;
    name: string;
    roll_no: string;
    marked_at: string;
    distance_m: number | null;
  }>;
}

interface RegisterRow {
  batch_id: string;
  batch_code?: string;
  batch_name: string;
  courses?: string[];
  student_id: string;
  roll_no: string;
  student_name: string;
  parent_phone: string;
  status: string | null;
  source: string | null;
  distance_m: number | null;
  marked_at: string | null;
}

export function OwnerAttendance({ initialTab = 'qr' }: { initialTab?: 'qr' | 'manual' }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const activeTab: 'qr' | 'manual' =
    location.pathname.endsWith('/manual') ? 'manual' : initialTab;
  const [date, setDate] = useState(() => localTodayISO());
  const [batchFilter, setBatchFilter] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [courses, setCourses] = useState<string[]>([...COURSES_LIST]);
  const [activeSessions, setActiveSessions] = useState<ActiveSession[]>([]);
  const [register, setRegister] = useState<RegisterRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [autoRotate, setAutoRotate] = useState(false);
  const [rotateCountdown, setRotateCountdown] = useState(60);

  async function load() {
    try {
      const q = new URLSearchParams({ date });
      if (batchFilter) q.set('batchId', batchFilter);
      const res = await apiFetch<{
        date: string;
        batches: BatchSummary[];
        courses?: string[];
        activeSessions: ActiveSession[];
        register: RegisterRow[];
      }>(`/api/manage/attendance?${q.toString()}`);
      setBatches(res.batches);
      if (Array.isArray(res.courses) && res.courses.length > 0) {
        setCourses(res.courses);
      }
      setActiveSessions(res.activeSessions);
      setRegister(res.register);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to load attendance.');
    }
  }

  useEffect(() => {
    load();
  }, [date, batchFilter]);

  useEffect(() => {
    if (activeSessions.length === 0) return;
    const poll = setInterval(() => {
      load();
    }, 15000);
    return () => clearInterval(poll);
  }, [activeSessions.length, date, batchFilter]);

  useEffect(() => {
    if (!autoRotate || activeSessions.length === 0) {
      setRotateCountdown(60);
      return;
    }
    const tick = setInterval(() => {
      setRotateCountdown((prev) => {
        if (prev <= 1) {
          Promise.all(
            activeSessions.map((s) =>
              apiFetch(`/api/manage/attendance/qr/${s.id}/rotate`, { method: 'POST' })
            )
          )
            .then(() => load())
            .catch(() => {});
          return 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(tick);
  }, [autoRotate, activeSessions.map((s) => s.id).join(',')]);

  useEffect(() => {
    const startBatchId = searchParams.get('start');
    if (startBatchId) {
      setSearchParams({}, { replace: true });
      handleStartQr(startBatchId);
    }
  }, [searchParams]);

  async function handleStartQr(batchId: string) {
    setBusy(true);
    setFeedback('');
    try {
      const res = await apiFetch<{ alreadyActive?: boolean }>('/api/manage/attendance/qr/start', {
        method: 'POST',
        body: JSON.stringify({ batchId, date }),
      });
      await load();
      setFeedback(res.alreadyActive ? 'Live QR session is already active for this batch.' : 'Live QR attendance session started.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to start QR session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRotateQr(sessionId: string) {
    setBusy(true);
    setFeedback('');
    try {
      const res = await apiFetch<{ sessionCode: string }>(
        `/api/manage/attendance/qr/${sessionId}/rotate`,
        { method: 'POST' }
      );
      await load();
      setRotateCountdown(60);
      setFeedback(`QR code changed to ${res.sessionCode}. Previous code is now invalid.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to rotate QR code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseAndMarkAbsent(sessionId: string) {
    setBusy(true);
    try {
      const res = await apiFetch<{ markedAbsentCount: number }>(
        `/api/manage/attendance/qr/${sessionId}/close`,
        { method: 'POST' }
      );
      await load();
      setFeedback(
        `Session closed. ${res.markedAbsentCount} unscanned student(s) marked absent and parent alerts queued.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to close QR session.');
    } finally {
      setBusy(false);
    }
  }

  async function markManual(batchId: string, studentId: string, status: 'present' | 'absent' | 'late') {
    setFeedback('');
    try {
      await apiFetch('/api/manage/attendance/manual', {
        method: 'POST',
        body: JSON.stringify({ batchId, studentId, date, status }),
      });
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to mark attendance.');
    }
  }

  async function markBulkCourse(
    courseName: string,
    rows: RegisterRow[],
    status: 'present' | 'absent'
  ) {
    if (rows.length === 0) return;
    setBusy(true);
    setFeedback('');
    try {
      await apiFetch('/api/manage/attendance/manual/bulk', {
        method: 'POST',
        body: JSON.stringify({
          date,
          status,
          entries: rows.map((r) => ({ batchId: r.batch_id, studentId: r.student_id })),
        }),
      });
      await load();
      setFeedback(
        `Marked ${rows.length} student(s) ${status.toUpperCase()} for ${courseName} on ${date}.`
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to save bulk attendance.');
    } finally {
      setBusy(false);
    }
  }

  const allCourseNames = Array.from(
    new Set([
      ...courses,
      ...batches.flatMap((b) => b.courses || []),
      ...register.flatMap((r) => r.courses || []),
    ])
  );

  const courseGroups = allCourseNames.map((course) => {
    const courseBatches = batches.filter((b) => (b.courses || []).includes(course));
    const rows = register.filter((r) => (r.courses || []).includes(course));
    return { course, batches: courseBatches, rows };
  });

  const visibleCourseGroups = courseFilter
    ? courseGroups.filter((g) => g.course === courseFilter)
    : courseGroups.filter((g) => g.rows.length > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={activeTab === 'manual' ? 'Manual Attendance (By Course)' : 'Attendance & Live QR'}
        subtitle={
          activeTab === 'manual'
            ? 'Mark student attendance manually with students separated course-wise.'
            : 'Start campus-geofenced QR attendance per batch or update the daily register.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm"
            />
            {activeTab === 'qr' && (
              <select
                value={batchFilter}
                onChange={(e) => setBatchFilter(e.target.value)}
                className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="">All Batches</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        }
      />

      {/* Dedicated Mode Switcher */}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={activeTab === 'qr' ? 'primary' : 'outline'}
          onClick={() => navigate('/manage/attendance')}
        >
          <QrCode className="h-3.5 w-3.5" />
          Live QR Attendance
        </Button>
        <Button
          size="sm"
          variant={activeTab === 'manual' ? 'primary' : 'outline'}
          onClick={() => navigate('/manage/attendance/manual')}
        >
          <CheckSquare className="h-3.5 w-3.5" />
          Manual Attendance (By Course)
        </Button>
      </div>

      {feedback && (
        <div className="rounded-md border border-gray-200 bg-white px-4 py-2.5 text-xs font-medium text-gray-800">
          {feedback}
        </div>
      )}

      {activeTab === 'manual' ? (
        <div className="space-y-4">
          {/* Course Filter Bar */}
          <Card>
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-gray-900">Filter by Course</h2>
                <p className="text-xs text-gray-500">
                  Students are grouped into separate course sections for manual attendance on {date}.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setCourseFilter('')}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                    courseFilter === ''
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                      : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  All Courses
                </button>
                {courseGroups.map((g) => (
                  <button
                    key={g.course}
                    type="button"
                    onClick={() => setCourseFilter(g.course)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                      courseFilter === g.course
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                        : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                  >
                    {g.course} ({g.rows.length})
                  </button>
                ))}
              </div>
            </div>
          </Card>

          {visibleCourseGroups.length === 0 ? (
            <Card>
              <p className="py-8 text-center text-xs text-gray-500">
                {courseFilter
                  ? `No students enrolled in ${courseFilter} right now.`
                  : 'No students are enrolled in any course batches yet.'}
              </p>
            </Card>
          ) : (
            visibleCourseGroups.map((group) => {
              const presentCnt = group.rows.filter((r) => r.status === 'present').length;
              const lateCnt = group.rows.filter((r) => r.status === 'late').length;
              const absentCnt = group.rows.filter((r) => r.status === 'absent').length;
              const unmarkedCnt = group.rows.filter((r) => !r.status).length;
              return (
                <Card key={group.course} padding={false}>
                  <div className="flex flex-col gap-3 border-b border-gray-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-gray-900">{group.course}</h3>
                        <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                          {group.rows.length} student{group.rows.length === 1 ? '' : 's'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-gray-500">
                        {group.batches.length > 0
                          ? `Batches: ${group.batches.map((b) => `${b.code} (${b.start_time}-${b.end_time})`).join(', ')}`
                          : 'No active batch assigned'}{' '}
                        · Present: {presentCnt} · Late: {lateCnt} · Absent: {absentCnt} · Unmarked: {unmarkedCnt}
                      </p>
                    </div>
                    {group.rows.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => markBulkCourse(group.course, group.rows, 'present')}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
                          Mark All Present
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => markBulkCourse(group.course, group.rows, 'absent')}
                        >
                          <XCircle className="h-3.5 w-3.5 text-red-700" />
                          Mark All Absent
                        </Button>
                      </div>
                    )}
                  </div>

                  {group.rows.length === 0 ? (
                    <p className="px-4 py-6 text-center text-xs text-gray-500">
                      No enrolled students in {group.course}.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left text-xs">
                        <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                          <tr>
                            <th className="px-4 py-2.5">Roll No</th>
                            <th className="px-4 py-2.5">Student</th>
                            <th className="px-4 py-2.5">Batch</th>
                            <th className="px-4 py-2.5">Status</th>
                            <th className="px-4 py-2.5">Recorded</th>
                            <th className="px-4 py-2.5 text-right">Mark Attendance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {group.rows.map((row) => (
                            <tr
                              key={`${group.course}-${row.batch_id}-${row.student_id}`}
                              className="hover:bg-gray-50/70"
                            >
                              <td className="px-4 py-2.5 font-mono text-gray-600">{row.roll_no}</td>
                              <td className="px-4 py-2.5 font-medium text-gray-900">{row.student_name}</td>
                              <td className="px-4 py-2.5 text-gray-600">
                                {row.batch_code ? `${row.batch_code} — ${row.batch_name}` : row.batch_name}
                              </td>
                              <td className="px-4 py-2.5">
                                {row.status ? (
                                  <StatusBadge status={row.status} />
                                ) : (
                                  <span className="text-gray-400">Not marked</span>
                                )}
                              </td>
                              <td className="px-4 py-2.5 text-gray-500">
                                {row.source
                                  ? `${row.source.toUpperCase()}${row.distance_m ? ` (${row.distance_m}m)` : ''}`
                                  : '-'}
                                {row.marked_at ? ` · ${formatDateTime(row.marked_at)}` : ''}
                              </td>
                              <td className="px-4 py-2.5 text-right">
                                <div className="inline-flex gap-1">
                                  <button
                                    type="button"
                                    onClick={() => markManual(row.batch_id, row.student_id, 'present')}
                                    className={`rounded border px-2 py-1 text-[11px] font-medium transition ${
                                      row.status === 'present'
                                        ? 'border-emerald-600 bg-emerald-600 text-white'
                                        : 'border-gray-200 text-emerald-700 hover:bg-emerald-50'
                                    }`}
                                  >
                                    <CheckCircle2 className="mr-1 inline h-3 w-3" />
                                    Present
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => markManual(row.batch_id, row.student_id, 'late')}
                                    className={`rounded border px-2 py-1 text-[11px] font-medium transition ${
                                      row.status === 'late'
                                        ? 'border-amber-600 bg-amber-600 text-white'
                                        : 'border-gray-200 text-amber-700 hover:bg-amber-50'
                                    }`}
                                  >
                                    <Clock className="mr-1 inline h-3 w-3" />
                                    Late
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => markManual(row.batch_id, row.student_id, 'absent')}
                                    className={`rounded border px-2 py-1 text-[11px] font-medium transition ${
                                      row.status === 'absent'
                                        ? 'border-red-600 bg-red-600 text-white'
                                        : 'border-gray-200 text-red-700 hover:bg-red-50'
                                    }`}
                                  >
                                    Absent
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              );
            })
          )}
        </div>
      ) : (
        <>

      {/* Active Live QR Sessions */}
      {activeSessions.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-gray-200 bg-white px-4 py-2.5 text-xs">
            <span className="text-gray-600">
              Each batch uses a fresh daily QR code. Change QR anytime to block screenshot sharing.
            </span>
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-gray-800">
              <input
                type="checkbox"
                checked={autoRotate}
                onChange={(e) => {
                  setAutoRotate(e.target.checked);
                  setRotateCountdown(60);
                }}
                className="h-3.5 w-3.5 rounded border-gray-300"
              />
              <span>
                Auto-change QR every 60s
                {autoRotate ? ` (${rotateCountdown}s)` : ''}
              </span>
            </label>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
          {activeSessions.map((sess) => (
            <Card key={sess.id} className="border-[var(--brand-primary)]/40">
              <div className="flex flex-col gap-5 sm:flex-row">
                <div className="flex flex-col items-center justify-center rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div
                    className="h-44 w-44 [&>svg]:h-full [&>svg]:w-full"
                    dangerouslySetInnerHTML={{ __html: sess.qrSvg }}
                  />
                  <span className="mt-2 font-mono text-xs font-semibold tracking-widest text-gray-900">
                    CODE: {sess.session_code}
                  </span>
                  <span className="mt-0.5 text-[11px] text-gray-500">Valid for {sess.date}</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRotateQr(sess.id)}
                    className="mt-2 inline-flex items-center gap-1 rounded border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Change QR
                  </button>
                </div>

                <div className="flex flex-1 flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-gray-500">{sess.batch_code}</span>
                      <StatusBadge status="active" label="Live Session" />
                    </div>
                    <h3 className="mt-1 text-base font-semibold text-gray-900">{sess.batch_name}</h3>
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-gray-500">
                      <MapPin className="h-3.5 w-3.5" />
                      Geofence radius: {sess.radius_m}m around campus
                    </p>

                    <div className="mt-4 rounded-md border border-gray-200 bg-gray-50 px-3 py-2.5">
                      <p className="text-xs text-gray-500">Scanned Students</p>
                      <p className="mt-0.5 text-2xl font-semibold text-gray-900 tabular-nums">
                        {sess.scannedCount} / {sess.totalInBatch}
                      </p>
                    </div>

                    {sess.scannedStudents.length > 0 && (
                      <div className="mt-3 max-h-24 overflow-y-auto text-xs text-gray-600">
                        {sess.scannedStudents.map((st) => (
                          <div key={st.student_id} className="flex justify-between py-0.5">
                            <span>{st.name}</span>
                            <span className="font-mono text-gray-400">
                              {st.distance_m ? `${st.distance_m}m` : 'QR'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={busy}
                      onClick={() => handleCloseAndMarkAbsent(sess.id)}
                      className="flex-1"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Close &amp; mark absent
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          ))}
          </div>
        </div>
      )}

      {/* Batch Cards to Start QR */}
      <Card>
        <h2 className="mb-3 text-sm font-semibold text-gray-900">Start QR Attendance by Batch</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {batches.map((b) => {
            const isActive = activeSessions.some((s) => s.batch_id === b.id);
            return (
              <div
                key={b.id}
                className="flex items-center justify-between gap-3 rounded-md border border-gray-200 p-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-gray-900">{b.name}</p>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {b.start_time} - {b.end_time} | {b.enrolled_count} students
                  </p>
                </div>
                <Button
                  size="sm"
                  variant={isActive ? 'secondary' : 'outline'}
                  disabled={busy || isActive || date !== localTodayISO()}
                  onClick={() => handleStartQr(b.id)}
                >
                  <QrCode className="h-3.5 w-3.5" />
                  {isActive ? 'Live' : 'Start QR'}
                </Button>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Daily Register */}
      <Card padding={false}>
        <div className="border-b border-gray-200 px-4 py-3 sm:px-5">
          <h2 className="text-sm font-semibold text-gray-900">Daily Attendance Register ({date})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
              <tr>
                <th className="px-4 py-3">Roll No</th>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">Batch</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3 text-right">Mark Manually</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {register.map((row) => (
                <tr key={`${row.batch_id}-${row.student_id}`} className="hover:bg-gray-50/70">
                  <td className="px-4 py-3 font-mono text-gray-600">{row.roll_no}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">{row.student_name}</td>
                  <td className="px-4 py-3 text-gray-600">{row.batch_name}</td>
                  <td className="px-4 py-3">
                    {row.status ? (
                      <StatusBadge status={row.status} />
                    ) : (
                      <span className="text-gray-400">Not marked</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-500">
                    {row.source ? `${row.source.toUpperCase()}${row.distance_m ? ` (${row.distance_m}m)` : ''}` : '-'}
                    {row.marked_at ? ` · ${formatDateTime(row.marked_at)}` : ''}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex gap-1">
                      <button
                        type="button"
                        onClick={() => markManual(row.batch_id, row.student_id, 'present')}
                        className="rounded border border-gray-200 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-50"
                      >
                        <CheckCircle2 className="mr-1 inline h-3 w-3" />
                        Present
                      </button>
                      <button
                        type="button"
                        onClick={() => markManual(row.batch_id, row.student_id, 'absent')}
                        className="rounded border border-gray-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                      >
                        Absent
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
        </>
      )}
    </div>
  );
}
