import React, { useEffect, useState } from 'react';
import { Plus, Send, Save } from 'lucide-react';
import { apiFetch, COURSES_LIST, formatDate, localTodayISO } from '../../lib/api';
import { Button, Card, Modal, PageHeader, StatusBadge } from '../../components/UI';

interface MarksEntry {
  studentId: string;
  rollNo: string;
  studentName: string;
  marks: number | null;
  absent: boolean;
  remarks: string;
}

interface TestItem {
  id: string;
  title: string;
  batch_id: string;
  batch_name: string;
  batch_code: string;
  subject: string;
  test_date: string;
  max_marks: number;
  status: 'draft' | 'published';
  published_at: string | null;
  marksEntries: MarksEntry[];
}

export function OwnerTests() {
  const [tests, setTests] = useState<TestItem[]>([]);
  const [batches, setBatches] = useState<Array<{ id: string; code: string; name: string; courses: string[] }>>([]);
  const [selectedTest, setSelectedTest] = useState<TestItem | null>(null);
  const [draftEntries, setDraftEntries] = useState<MarksEntry[]>([]);
  const [createOpen, setCreateOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [batchId, setBatchId] = useState('');
  const [subject, setSubject] = useState<string>(COURSES_LIST[2]);
  const [testDate, setTestDate] = useState(() => localTodayISO());
  const [maxMarks, setMaxMarks] = useState('50');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  async function load(selectId?: string) {
    const res = await apiFetch<{
      tests: TestItem[];
      batches: Array<{ id: string; code: string; name: string; courses: string[] }>;
    }>('/api/manage/tests');
    setTests(res.tests);
    setBatches(res.batches);
    if (res.batches.length && !batchId) setBatchId(res.batches[0].id);

    const target = selectId
      ? res.tests.find((t) => t.id === selectId)
      : selectedTest
        ? res.tests.find((t) => t.id === selectedTest.id)
        : res.tests[0];
    if (target) {
      setSelectedTest(target);
      setDraftEntries(target.marksEntries.map((m) => ({ ...m })));
    }
  }

  useEffect(() => {
    load();
  }, []);

  function selectTest(t: TestItem) {
    setSelectedTest(t);
    setDraftEntries(t.marksEntries.map((m) => ({ ...m })));
    setFeedback('');
  }

  function updateEntry(studentId: string, patch: Partial<MarksEntry>) {
    setDraftEntries((prev) =>
      prev.map((e) => (e.studentId === studentId ? { ...e, ...patch } : e))
    );
  }

  async function handleSaveMarks() {
    if (!selectedTest) return;
    setErrorMsg('');
    try {
      await apiFetch(`/api/manage/tests/${selectedTest.id}/marks`, {
        method: 'PUT',
        body: JSON.stringify({ entries: draftEntries }),
      });
      setFeedback('Marks saved to draft.');
      await load(selectedTest.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save marks.');
    }
  }

  async function handleSaveAndPublish() {
    if (!selectedTest) return;
    setErrorMsg('');
    try {
      const res = await apiFetch<{ rankedCount: number }>(`/api/manage/tests/${selectedTest.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({ entries: draftEntries }),
      });
      setFeedback(
        `Published "${selectedTest.title}". Ranks computed for ${res.rankedCount} students and parent alerts queued.`
      );
      await load(selectedTest.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to publish test.');
    }
  }

  async function handleCreateTest(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiFetch<{ id: string }>('/api/manage/tests', {
      method: 'POST',
      body: JSON.stringify({ title, batchId, subject, testDate, maxMarks: Number(maxMarks) }),
    });
    setCreateOpen(false);
    setTitle('');
    await load(res.id);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tests & Marks"
        subtitle="Enter marks for draft tests, compute batch ranks automatically, and notify parents on publish."
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            New Test
          </Button>
        }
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

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Test List */}
        <Card className="lg:col-span-4" padding={false}>
          <div className="border-b border-gray-200 px-4 py-3">
            <h2 className="text-sm font-semibold text-gray-900">All Tests</h2>
          </div>
          <div className="divide-y divide-gray-100">
            {tests.map((t) => {
              const active = selectedTest?.id === t.id;
              return (
                <button
                  type="button"
                  key={t.id}
                  onClick={() => selectTest(t)}
                  className={`w-full px-4 py-3 text-left transition ${
                    active ? 'bg-[var(--brand-primary-soft)]' : 'hover:bg-gray-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium text-gray-900">{t.title}</p>
                    <StatusBadge status={t.status} />
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    {t.subject} | {t.batch_code} | {formatDate(t.test_date)} | Max {t.max_marks}
                  </p>
                </button>
              );
            })}
          </div>
        </Card>

        {/* Right: Marks Entry Editor */}
        <Card className="lg:col-span-8" padding={false}>
          {selectedTest ? (
            <>
              <div className="flex flex-col gap-3 border-b border-gray-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-semibold text-gray-900">{selectedTest.title}</h2>
                    <StatusBadge status={selectedTest.status} />
                  </div>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {selectedTest.batch_name} | Subject: {selectedTest.subject} | Max Marks: {selectedTest.max_marks}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={handleSaveMarks}>
                    <Save className="h-3.5 w-3.5" />
                    Save Draft
                  </Button>
                  <Button size="sm" onClick={handleSaveAndPublish}>
                    <Send className="h-3.5 w-3.5" />
                    Save &amp; publish
                  </Button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                    <tr>
                      <th className="px-4 py-3">Roll No</th>
                      <th className="px-4 py-3">Student</th>
                      <th className="px-4 py-3">Marks (/ {selectedTest.max_marks})</th>
                      <th className="px-4 py-3">Absent</th>
                      <th className="px-4 py-3">Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {draftEntries.map((entry) => (
                      <tr key={entry.studentId}>
                        <td className="px-4 py-3 font-mono text-gray-600">{entry.rollNo}</td>
                        <td className="px-4 py-3 font-medium text-gray-900">{entry.studentName}</td>
                        <td className="px-4 py-3">
                          <input
                            type="number"
                            min={0}
                            max={selectedTest.max_marks}
                            disabled={entry.absent}
                            value={entry.marks ?? ''}
                            onChange={(e) =>
                              updateEntry(entry.studentId, {
                                marks: e.target.value === '' ? null : Number(e.target.value),
                              })
                            }
                            placeholder="0"
                            className="w-24 rounded border border-gray-300 px-2.5 py-1.5 text-sm tabular-nums disabled:bg-gray-100"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            checked={entry.absent}
                            onChange={(e) =>
                              updateEntry(entry.studentId, {
                                absent: e.target.checked,
                                marks: e.target.checked ? null : entry.marks,
                              })
                            }
                          />
                        </td>
                        <td className="px-4 py-3">
                          <input
                            value={entry.remarks}
                            onChange={(e) => updateEntry(entry.studentId, { remarks: e.target.value })}
                            placeholder="Optional comment"
                            className="w-full min-w-[160px] rounded border border-gray-300 px-2.5 py-1.5 text-xs"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="p-8 text-center text-xs text-gray-500">Select a test to enter marks.</div>
          )}
        </Card>
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create New Test">
        <form onSubmit={handleCreateTest} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-700">Test Title</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Weekly Test #10 - Pandas GroupBy"
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Batch</label>
              <select
                value={batchId}
                onChange={(e) => setBatchId(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Subject</label>
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                {COURSES_LIST.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Test Date</label>
              <input
                type="date"
                required
                value={testDate}
                onChange={(e) => setTestDate(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Max Marks</label>
              <input
                type="number"
                required
                value={maxMarks}
                onChange={(e) => setMaxMarks(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Draft Test</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
