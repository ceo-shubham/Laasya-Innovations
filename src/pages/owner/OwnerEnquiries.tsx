import React, { useEffect, useState } from 'react';
import { Copy, MessageSquare, Plus, UserCheck, Calendar, ExternalLink } from 'lucide-react';
import { apiFetch, COURSES_LIST, formatDate, formatDateTime } from '../../lib/api';
import { Button, Card, Modal, PageHeader, StatusBadge } from '../../components/UI';

interface Enquiry {
  id: string;
  name: string;
  phone: string;
  email: string;
  courses: string[];
  preferred_timing: string;
  source: string;
  status: 'New' | 'Demo Booked' | 'Contacted' | 'Enrolled' | 'Closed';
  demo_date: string | null;
  notes: string;
  created_at: string;
}

export function OwnerEnquiries() {
  const [enquiries, setEnquiries] = useState<Enquiry[]>([]);
  const [batches, setBatches] = useState<Array<{ id: string; name: string }>>([]);
  const [addOpen, setAddOpen] = useState(false);
  const [waPreview, setWaPreview] = useState<{ enq: Enquiry; message: string; waUrl: string } | null>(null);
  const [convertModal, setConvertModal] = useState<Enquiry | null>(null);
  const [convertBatchId, setConvertBatchId] = useState('');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [courses, setCourses] = useState<string[]>(['MS Office']);
  const [preferredTiming, setPreferredTiming] = useState('Morning (9:00 AM - 10:30 AM)');
  const [demoDate, setDemoDate] = useState('');
  const [notes, setNotes] = useState('');

  async function load() {
    const res = await apiFetch<{
      enquiries: Enquiry[];
      batches: Array<{ id: string; name: string }>;
    }>('/api/manage/enquiries');
    setEnquiries(res.enquiries);
    setBatches(res.batches);
    if (res.batches.length && !convertBatchId) setConvertBatchId(res.batches[0].id);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleOneTapWhatsApp(enq: Enquiry) {
    const res = await apiFetch<{ message: string; waUrl: string }>(
      `/api/manage/enquiries/${enq.id}/whatsapp-reply`,
      { method: 'POST', body: JSON.stringify({}) }
    );
    setWaPreview({ enq, message: res.message, waUrl: res.waUrl });
    setFeedback(`WhatsApp batch-details reply logged for ${enq.name}.`);
    await load();
  }

  async function updateStatus(enq: Enquiry, status: Enquiry['status'], newDemoDate?: string) {
    await apiFetch(`/api/manage/enquiries/${enq.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        status,
        demoDate: newDemoDate !== undefined ? newDemoDate : enq.demo_date,
        notes: enq.notes,
      }),
    });
    await load();
  }

  async function handleConvert(e: React.FormEvent) {
    e.preventDefault();
    if (!convertModal) return;
    setErrorMsg('');
    try {
      const res = await apiFetch<{ rollNo: string; loginId?: string }>(`/api/manage/enquiries/${convertModal.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({ batchId: convertBatchId }),
      });
      setFeedback(
        `Enrolled ${convertModal.name} as student (${res.rollNo})${res.loginId ? `, Login ID: ${res.loginId}` : ''}.`
      );
      setConvertModal(null);
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to convert enquiry.');
      setConvertModal(null);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    try {
      await apiFetch('/api/manage/enquiries', {
        method: 'POST',
        body: JSON.stringify({ name, phone, courses, preferredTiming, demoDate: demoDate || null, notes }),
      });
      setAddOpen(false);
      setName('');
      setPhone('');
      setNotes('');
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save enquiry.');
      setAddOpen(false);
    }
  }

  const publicLink = `${window.location.origin}/enquire`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admissions & Enquiries"
        subtitle="Manage Instagram bio & walk-in leads, demo bookings, and one-tap WhatsApp batch replies."
        actions={
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                navigator.clipboard?.writeText(publicLink);
                setFeedback(`Copied public enquiry link: ${publicLink}`);
              }}
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Instagram Bio Link
            </Button>
            <a href="/enquire" target="_blank" rel="noreferrer">
              <Button size="sm" variant="outline">
                <ExternalLink className="h-3.5 w-3.5" />
                Open Form
              </Button>
            </a>
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" />
              Add Enquiry
            </Button>
          </>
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

      <div className="space-y-3">
        {enquiries.map((enq) => (
          <Card key={enq.id}>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-gray-900">{enq.name}</h3>
                  <StatusBadge status={enq.status} />
                  <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] text-gray-600">
                    {enq.source}
                  </span>
                </div>
                <p className="text-xs text-gray-600">
                  {enq.phone} | Courses: <span className="font-medium text-gray-800">{enq.courses.join(', ')}</span>
                </p>
                <p className="text-xs text-gray-500">
                  Preferred: {enq.preferred_timing}
                  {enq.demo_date ? ` | Demo: ${formatDate(enq.demo_date)}` : ''} | Logged: {formatDateTime(enq.created_at)}
                </p>
                {enq.notes && <p className="text-xs text-gray-500">Note: {enq.notes}</p>}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => handleOneTapWhatsApp(enq)}>
                  <MessageSquare className="h-3.5 w-3.5" />
                  WhatsApp Batch Reply
                </Button>
                {enq.status !== 'Demo Booked' && enq.status !== 'Enrolled' && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => updateStatus(enq, 'Demo Booked', new Date(Date.now() + 86400000).toISOString().slice(0, 10))}
                  >
                    <Calendar className="h-3.5 w-3.5" />
                    Book Demo
                  </Button>
                )}
                {enq.status !== 'Enrolled' && (
                  <Button size="sm" onClick={() => setConvertModal(enq)}>
                    <UserCheck className="h-3.5 w-3.5" />
                    Enroll Student
                  </Button>
                )}
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* WhatsApp Reply Preview */}
      <Modal
        open={Boolean(waPreview)}
        onClose={() => setWaPreview(null)}
        title="One-Tap WhatsApp Reply Queued"
        subtitle={waPreview ? `To: ${waPreview.enq.name} (${waPreview.enq.phone})` : ''}
      >
        {waPreview && (
          <div className="space-y-4">
            <div className="rounded-md border border-gray-200 bg-gray-50 p-3 text-xs leading-relaxed text-gray-800">
              {waPreview.message}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setWaPreview(null)}>
                Done
              </Button>
              <a href={waPreview.waUrl} target="_blank" rel="noreferrer">
                <Button>
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in WhatsApp
                </Button>
              </a>
            </div>
          </div>
        )}
      </Modal>

      {/* Convert to Student */}
      <Modal
        open={Boolean(convertModal)}
        onClose={() => setConvertModal(null)}
        title="Convert Enquiry to Enrolled Student"
        subtitle={convertModal ? convertModal.name : ''}
      >
        <form onSubmit={handleConvert} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-700">Assign Initial Batch</label>
            <select
              value={convertBatchId}
              onChange={(e) => setConvertBatchId(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setConvertModal(null)}>
              Cancel
            </Button>
            <Button type="submit">Confirm Enrollment</Button>
          </div>
        </form>
      </Modal>

      {/* Add Enquiry */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Record Walk-in / Phone Enquiry">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Phone</label>
              <input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Courses</label>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {COURSES_LIST.map((c) => {
                const active = courses.includes(c);
                return (
                  <button
                    type="button"
                    key={c}
                    onClick={() =>
                      setCourses((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]))
                    }
                    className={`rounded border px-2 py-1 text-xs ${
                      active
                        ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                        : 'border-gray-200 text-gray-600'
                    }`}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Preferred Timing</label>
              <input
                value={preferredTiming}
                onChange={(e) => setPreferredTiming(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Demo Date (Optional)</label>
              <input
                type="date"
                value={demoDate}
                onChange={(e) => setDemoDate(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Notes</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Enquiry</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
