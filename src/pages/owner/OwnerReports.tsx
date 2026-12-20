import React, { useEffect, useState } from 'react';
import { FileDown, Save } from 'lucide-react';
import { apiFetch, localTodayISO } from '../../lib/api';
import { downloadProgressReportPdf, type ProgressReportPdfInput } from '../../lib/pdf';
import { Button, Card, PageHeader, ScoreTrendChart, StatCard, StatusBadge } from '../../components/UI';

interface ReportPayload extends ProgressReportPdfInput {
  attendance: ProgressReportPdfInput['attendance'] & { periodUsed?: string };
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
}

export function OwnerReports() {
  const [students, setStudents] = useState<Array<{ id: string; roll_no: string; name: string }>>([]);
  const [selectedId, setSelectedId] = useState('');
  const [month, setMonth] = useState(() => localTodayISO().slice(0, 7));
  const [report, setReport] = useState<ReportPayload | null>(null);
  const [remark, setRemark] = useState('');
  const [savedMsg, setSavedMsg] = useState('');

  async function load(stuId?: string, m?: string) {
    const q = new URLSearchParams();
    if (stuId) q.set('studentId', stuId);
    if (m) q.set('month', m);
    const res = await apiFetch<{
      students: Array<{ id: string; roll_no: string; name: string }>;
      month: string;
      report: ReportPayload | null;
    }>(`/api/manage/reports?${q.toString()}`);
    setStudents(res.students);
    setReport(res.report);
    if (res.report) {
      setSelectedId(res.report.student.rollNo ? (res.students.find((s) => s.roll_no === res.report?.student.rollNo)?.id || '') : '');
      setRemark(res.report.teacherRemark);
    }
  }

  useEffect(() => {
    load(selectedId || undefined, month);
  }, [selectedId, month]);

  async function handleSaveRemark() {
    if (!selectedId) return;
    await apiFetch(`/api/manage/reports/${selectedId}/remark`, {
      method: 'POST',
      body: JSON.stringify({ month, teacherRemark: remark }),
    });
    setSavedMsg('Teacher remarks saved to monthly progress report.');
    await load(selectedId, month);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Monthly Progress Reports"
        subtitle="Review attendance, test score trends, grades, and customize teacher remarks before PDF export."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedId}
              onChange={(e) => {
                setSavedMsg('');
                setSelectedId(e.target.value);
              }}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm"
            >
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.roll_no})
                </option>
              ))}
            </select>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm"
            />
            {report && (
              <Button size="sm" onClick={() => downloadProgressReportPdf(report)}>
                <FileDown className="h-3.5 w-3.5" />
                Export PDF
              </Button>
            )}
          </div>
        }
      />

      {savedMsg && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {savedMsg}
        </div>
      )}

      {report && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard
              label="Attendance"
              value={`${report.attendance.percentage}%`}
              subtext={`${report.attendance.present + report.attendance.late} / ${report.attendance.totalSessions} sessions`}
            />
            <StatCard
              label="Test Average"
              value={`${report.academics.averagePercentage}%`}
              subtext={`${report.academics.tests.length} published tests`}
            />
            <StatCard
              label="Overall Grade"
              value={report.academics.overallGrade}
              subtext={`Guardian: ${report.student.parentName}`}
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <h2 className="mb-3 text-sm font-semibold text-gray-900">Test Score Trend</h2>
              <ScoreTrendChart tests={report.academics.tests} />
            </Card>

            <Card className="lg:col-span-5">
              <h2 className="mb-2 text-sm font-semibold text-gray-900">Teacher Remarks</h2>
              <textarea
                rows={5}
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                className="w-full rounded-md border border-gray-300 p-3 text-xs leading-relaxed focus:border-[var(--brand-primary)] focus:outline-none"
              />
              <Button size="sm" className="mt-3" onClick={handleSaveRemark}>
                <Save className="h-3.5 w-3.5" />
                Save Remarks
              </Button>
            </Card>
          </div>

          <Card padding={false}>
            <div className="border-b border-gray-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-gray-900">Published Test Breakdown</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-left text-xs">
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
                  {report.academics.tests.map((t) => (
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
        </>
      )}
    </div>
  );
}
