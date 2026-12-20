import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  IndianRupee,
  FileDown,
  TrendingUp,
  Bell,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, formatDate, formatDateTime, formatINR } from '../../lib/api';
import {
  downloadFeeReceiptPdf,
  downloadProgressReportPdf,
  type ProgressReportPdfInput,
} from '../../lib/pdf';
import { Button, Card, Modal, PageHeader, ScoreTrendChart, StatCard, StatusBadge } from '../../components/UI';

interface ParentHomeData {
  children: Array<{ id: string; roll_no: string; name: string }>;
  selectedChild: {
    id: string;
    roll_no: string;
    name: string;
    batches: Array<{
      id: string;
      code: string;
      name: string;
      courses: string[];
      start_time: string;
      end_time: string;
      teacher_name: string | null;
    }>;
  } | null;
  alerts: Array<{
    id: string;
    category: string;
    title: string;
    message: string;
    is_read: number;
    created_at: string;
  }>;
  attendancePercentage: number;
  attendanceHistory: Array<{
    id: string;
    batch_name: string;
    date: string;
    status: string;
    source: string;
    distance_m: number | null;
  }>;
  invoices: Array<{
    id: string;
    batch_name: string;
    title: string;
    amount: number;
    due_date: string;
    status: 'due' | 'pending_verification' | 'paid' | 'rejected';
    payment_method: string | null;
    utr: string | null;
    verified_at: string | null;
    verified_by: string | null;
    receipt_no: string | null;
    rejection_reason: string | null;
  }>;
  tests: Array<{
    testId: string;
    title: string;
    subject: string;
    testDate: string;
    maxMarks: number;
    marks: number | null;
    percentage: number;
    grade: string;
    rank: number | null;
    totalParticipants: number;
  }>;
  report: Omit<ProgressReportPdfInput, 'academics'> & {
    academics: {
      averagePercentage: number;
      overallGrade: string;
      tests: Array<{
        testId: string;
        title: string;
        subject: string;
        testDate: string;
        marks: number | null;
        maxMarks: number;
        percentage: number;
        grade: string;
        rank: number | null;
        totalParticipants: number;
      }>;
    };
  };
  notices: Array<{ id: string; title: string; body: string; priority: string; created_at: string }>;
  homework: Array<{ id: string; subject: string; title: string; due_date: string; my_status: string }>;
  timetable: Array<{ id: string; day_of_week: string; start_time: string; end_time: string; subject: string; room: string; teacher_name: string }>;
  institute: {
    name: string;
    upi_id: string;
    phone: string;
    address: string;
  };
}

export function ParentPortal({ selectedChildId }: { selectedChildId: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [data, setData] = useState<ParentHomeData | null>(null);
  const [loading, setLoading] = useState(true);

  // Step 5 Demo UPI Payment state
  const [upiModal, setUpiModal] = useState<ParentHomeData['invoices'][number] | null>(null);
  const [upiStep, setUpiStep] = useState<'pin' | 'confirm'>('pin');
  const [upiPin, setUpiPin] = useState('1234');
  const [generatedUtr, setGeneratedUtr] = useState('');
  const [paying, setPaying] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  async function load() {
    try {
      const q = selectedChildId ? `?childId=${encodeURIComponent(selectedChildId)}` : '';
      const res = await apiFetch<ParentHomeData>(`/api/parent/home${q}`);
      setData(res);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, [selectedChildId, location.pathname]);

  function openUpiPayment(inv: ParentHomeData['invoices'][number]) {
    setUpiModal(inv);
    setUpiStep('pin');
    setUpiPin('1234');
    setGeneratedUtr('');
  }

  function handleUpiPinConfirm(e: React.FormEvent) {
    e.preventDefault();
    const utr = `UTR${Date.now().toString().slice(-9)}${Math.floor(100 + Math.random() * 899)}`;
    setGeneratedUtr(utr);
    setUpiStep('confirm');
  }

  async function handleSubmitUtr() {
    if (!upiModal) return;
    setPaying(true);
    setErrorMsg('');
    try {
      const res = await apiFetch<{ utr: string }>(`/api/parent/fees/${upiModal.id}/pay-upi`, {
        method: 'POST',
        body: JSON.stringify({ utr: generatedUtr }),
      });
      setFeedback(`UPI payment submitted (${res.utr}). Awaiting Owner verification for PDF receipt.`);
      setUpiModal(null);
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit UPI payment.');
      setUpiModal(null);
    } finally {
      setPaying(false);
    }
  }

  if (loading || !data || !data.selectedChild) {
    return <div className="py-12 text-center text-sm text-gray-500">Loading parent portal...</div>;
  }

  const sub = location.pathname.replace(/^\/app\/?/, '').split('/')[0] || 'home';
  const child = data.selectedChild;

  // /app/fees (Step 5)
  if (sub === 'fees') {
    return (
      <div className="space-y-6">
        <PageHeader
          title={`Fees & UPI Payment — ${child.name}`}
          subtitle={`Pay directly to ${data.institute.upi_id} and download official PDF receipts once verified.`}
        />

        {feedback && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
            {feedback}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-900">
            {errorMsg}
          </div>
        )}

        <div className="space-y-3">
          {data.invoices.map((inv) => (
            <Card key={inv.id}>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-gray-900">{inv.title}</h3>
                    <StatusBadge status={inv.status} />
                  </div>
                  <p className="text-xs text-gray-500">
                    {inv.batch_name} | Due: {formatDate(inv.due_date)}
                  </p>
                  {inv.utr && (
                    <p className="font-mono text-xs text-gray-600">
                      UTR: {inv.utr} {inv.receipt_no ? `| Receipt: ${inv.receipt_no}` : ''}
                    </p>
                  )}
                  {inv.rejection_reason && (
                    <p className="text-xs text-red-700">Clarification: {inv.rejection_reason}</p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-4 sm:justify-end">
                  <p className="text-lg font-semibold text-gray-900 tabular-nums">{formatINR(inv.amount)}</p>
                  {(inv.status === 'due' || inv.status === 'rejected') && (
                    <Button size="sm" onClick={() => openUpiPayment(inv)}>
                      <IndianRupee className="h-3.5 w-3.5" />
                      Pay by UPI
                    </Button>
                  )}
                  {inv.status === 'paid' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        downloadFeeReceiptPdf({
                          instituteName: data.institute.name,
                          instituteAddress: data.institute.address,
                          institutePhone: data.institute.phone,
                          receiptNo: inv.receipt_no || inv.id,
                          studentName: child.name,
                          rollNo: child.roll_no,
                          batchName: inv.batch_name,
                          title: inv.title,
                          amount: inv.amount,
                          paymentMethod: inv.payment_method || 'UPI',
                          utr: inv.utr || '-',
                          verifiedAt: inv.verified_at || new Date().toISOString(),
                          verifiedBy: inv.verified_by || 'Madhu (Director)',
                        })
                      }
                    >
                      <FileDown className="h-3.5 w-3.5" />
                      PDF Receipt
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>

        {/* Simulated UPI Payment Modal */}
        <Modal
          open={Boolean(upiModal)}
          onClose={() => setUpiModal(null)}
          title="Demo UPI Payment App"
          subtitle={upiModal ? `Paying ${data.institute.name} (${data.institute.upi_id})` : ''}
        >
          {upiModal && upiStep === 'pin' && (
            <form onSubmit={handleUpiPinConfirm} className="space-y-4">
              <div className="rounded-md border border-gray-200 bg-gray-50 p-4 text-center">
                <p className="text-xs text-gray-500">{upiModal.title}</p>
                <p className="mt-1 text-2xl font-semibold text-gray-900 tabular-nums">
                  {formatINR(upiModal.amount)}
                </p>
                <p className="mt-1 font-mono text-xs text-gray-500">To: {data.institute.upi_id}</p>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700">
                  Enter Demo 4-Digit UPI PIN (any digits)
                </label>
                <input
                  type="password"
                  required
                  minLength={4}
                  maxLength={6}
                  value={upiPin}
                  onChange={(e) => setUpiPin(e.target.value)}
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-center font-mono text-lg tracking-widest"
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setUpiModal(null)}>
                  Cancel
                </Button>
                <Button type="submit">Authorize UPI Payment</Button>
              </div>
            </form>
          )}

          {upiModal && upiStep === 'confirm' && (
            <div className="space-y-4">
              <div className="rounded-md border border-emerald-200 bg-emerald-50 p-4 text-center">
                <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-700" />
                <p className="mt-2 text-sm font-semibold text-emerald-900">UPI Transaction Completed</p>
                <p className="mt-1 font-mono text-xs text-emerald-800">UTR: {generatedUtr}</p>
              </div>
              <div className="flex items-start gap-2 rounded border border-gray-200 bg-gray-50 p-3 text-xs text-gray-600">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" />
                Submit this UTR reference to Laasya Innovations so the Owner can confirm and issue your PDF receipt.
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setUpiModal(null)}>
                  Cancel
                </Button>
                <Button disabled={paying} onClick={handleSubmitUtr}>
                  {paying ? 'Submitting...' : 'Submit UTR to Institute'}
                </Button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    );
  }

  // /app/report (Step 8)
  if (sub === 'report') {
    const rep = data.report;
    return (
      <div className="space-y-6">
        <PageHeader
          title={`Monthly Progress Report — ${child.name}`}
          subtitle={`${rep.month} | ${child.roll_no}`}
          actions={
            <Button size="sm" onClick={() => downloadProgressReportPdf(rep)}>
              <FileDown className="h-3.5 w-3.5" />
              Download PDF Report
            </Button>
          }
        />

        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard
            label="Attendance"
            value={`${rep.attendance.percentage}%`}
            subtext={`${rep.attendance.present + rep.attendance.late} of ${rep.attendance.totalSessions} sessions`}
          />
          <StatCard
            label="Average Score"
            value={`${rep.academics.averagePercentage}%`}
            subtext={`${rep.academics.tests.length} published tests`}
          />
          <StatCard
            label="Overall Grade"
            value={rep.academics.overallGrade}
            subtext="Continuous evaluation"
          />
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-7">
            <h2 className="mb-3 text-sm font-semibold text-gray-900">Test Performance Trend</h2>
            <ScoreTrendChart tests={rep.academics.tests} />
          </Card>
          <Card className="lg:col-span-5">
            <h2 className="mb-2 text-sm font-semibold text-gray-900">Teacher Remarks</h2>
            <p className="text-xs leading-relaxed text-gray-700">{rep.teacherRemark}</p>
          </Card>
        </div>

        <Card padding={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="px-4 py-3">Test</th>
                  <th className="px-4 py-3">Subject</th>
                  <th className="px-4 py-3">Score</th>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rep.academics.tests.map((t) => (
                  <tr key={t.testId}>
                    <td className="px-4 py-3 font-medium text-gray-900">{t.title}</td>
                    <td className="px-4 py-3 text-gray-600">{t.subject}</td>
                    <td className="px-4 py-3 tabular-nums">
                      {t.marks ?? '-'} / {t.maxMarks} ({t.percentage}%)
                    </td>
                    <td className="px-4 py-3 tabular-nums">
                      {t.rank ? `${t.rank} of ${t.totalParticipants}` : '-'}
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

  // /app/attendance
  if (sub === 'attendance') {
    return (
      <div className="space-y-6">
        <PageHeader title={`Attendance — ${child.name}`} subtitle={`${data.attendancePercentage}% attendance rate`} />
        <Card padding={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Batch</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Source</th>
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
        <PageHeader title={`Tests & Marks — ${child.name}`} />
        <Card padding={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="px-4 py-3">Test</th>
                  <th className="px-4 py-3">Subject</th>
                  <th className="px-4 py-3">Score</th>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.tests.map((t) => (
                  <tr key={t.testId}>
                    <td className="px-4 py-3 font-medium text-gray-900">{t.title}</td>
                    <td className="px-4 py-3 text-gray-600">{t.subject}</td>
                    <td className="px-4 py-3 tabular-nums">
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
        <PageHeader title={`Homework — ${child.name}`} />
        <div className="space-y-3">
          {data.homework.map((h) => (
            <Card key={h.id}>
              <div className="flex items-center justify-between">
                <div>
                  <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px]">{h.subject}</span>
                  <h3 className="mt-1 text-sm font-semibold text-gray-900">{h.title}</h3>
                  <p className="text-xs text-gray-500">Due: {formatDate(h.due_date)}</p>
                </div>
                <StatusBadge status={h.my_status} />
              </div>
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
        <PageHeader title={`Timetable — ${child.name}`} />
        <Card padding={false}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[500px] text-left text-xs">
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
        <PageHeader title="Notices & Announcements" />
        <div className="space-y-3">
          {data.notices.map((n) => (
            <Card key={n.id}>
              <div className="flex items-center gap-2">
                <StatusBadge status={n.priority === 'Important' ? 'rejected' : 'neutral'} label={n.priority} />
                <span className="text-xs text-gray-500">{formatDateTime(n.created_at)}</span>
              </div>
              <h3 className="mt-1.5 text-sm font-semibold text-gray-900">{n.title}</h3>
              <p className="mt-1 text-xs text-gray-600">{n.body}</p>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  // Default Parent Home (/app) — Step 4
  const dueInvoices = data.invoices.filter((i) => i.status === 'due' || i.status === 'rejected');
  const dueTotal = dueInvoices.reduce((acc, i) => acc + i.amount, 0);
  const latestTest = data.tests[data.tests.length - 1];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Parent Home — ${child.name}`}
        subtitle={`Roll No: ${child.roll_no} | Switch child anytime from the menu`}
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => navigate('/app/report')}>
              <TrendingUp className="h-3.5 w-3.5" />
              Progress Report
            </Button>
            <Button size="sm" onClick={() => navigate('/app/fees')}>
              <IndianRupee className="h-3.5 w-3.5" />
              Fees &amp; UPI
            </Button>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Attendance"
          value={`${data.attendancePercentage}%`}
          subtext={`${data.attendanceHistory.length} recent records`}
          onClick={() => navigate('/app/attendance')}
        />
        <StatCard
          label="Fees Due"
          value={formatINR(dueTotal)}
          subtext={dueInvoices.length > 0 ? `${dueInvoices.length} invoice(s) due` : 'All dues cleared'}
          onClick={() => navigate('/app/fees')}
        />
        <StatCard
          label="Last Published Result"
          value={latestTest ? `${latestTest.marks}/${latestTest.maxMarks}` : 'Pending'}
          subtext={
            latestTest
              ? `${latestTest.subject} (${latestTest.percentage}%, Rank ${latestTest.rank || '-'})`
              : 'No results yet'
          }
          onClick={() => navigate('/app/tests')}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <div className="mb-3 flex items-center gap-2">
            <Bell className="h-4 w-4 text-gray-500" />
            <h2 className="text-sm font-semibold text-gray-900">Alerts &amp; Updates for {child.name}</h2>
          </div>
          {data.alerts.length === 0 ? (
            <p className="py-6 text-center text-xs text-gray-500">No alerts yet.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {data.alerts.map((al) => (
                <div key={al.id} className="py-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-gray-900">{al.title}</span>
                    <span className="text-[11px] text-gray-400">{formatDateTime(al.created_at)}</span>
                  </div>
                  <p className="mt-1 text-gray-600">{al.message}</p>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="lg:col-span-5">
          <h2 className="mb-3 text-sm font-semibold text-gray-900">Enrolled Batches</h2>
          <div className="space-y-2.5">
            {child.batches.map((b) => (
              <div key={b.id} className="rounded-md border border-gray-200 p-3 text-xs">
                <p className="font-semibold text-gray-900">{b.name}</p>
                <p className="mt-0.5 text-gray-600">
                  {b.start_time} - {b.end_time} | {b.teacher_name || 'Faculty'}
                </p>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
