import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Pencil,
  Power,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  apiFetch,
  COURSES_LIST,
  formatDate,
  formatDateTime,
  type LiveRegistrationState,
} from '../../lib/api';
import { Button, Card, Modal, PageHeader, StatusBadge } from '../../components/UI';

interface LiveRegItem {
  id: string;
  name: string;
  phone: string;
  email: string;
  parent_name: string;
  parent_phone: string;
  batchIds: string[];
  courses: string[];
  address: string;
  qualification_or_school: string;
  notes: string;
  status: 'pending' | 'approved';
  approved_student_id: string | null;
  created_at: string;
  reviewed_at: string | null;
}

interface BatchOption {
  id: string;
  code: string;
  name: string;
  start_time?: string;
  end_time?: string;
  courses: string[];
}

export function OwnerLiveRegistrations({ onRefreshCounts }: { onRefreshCounts?: () => void }) {
  const [state, setState] = useState<LiveRegistrationState | null>(null);
  const [pending, setPending] = useState<LiveRegItem[]>([]);
  const [approved, setApproved] = useState<LiveRegItem[]>([]);
  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [tab, setTab] = useState<'pending' | 'approved'>('pending');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<LiveRegItem | null>(null);
  const [editTarget, setEditTarget] = useState<LiveRegItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editParentName, setEditParentName] = useState('');
  const [editParentPhone, setEditParentPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editQualification, setEditQualification] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editCourses, setEditCourses] = useState<string[]>([]);
  const [editBatchIds, setEditBatchIds] = useState<string[]>([]);
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  async function load() {
    setError('');
    try {
      const res = await apiFetch<{
        liveRegistration: LiveRegistrationState;
        pending: LiveRegItem[];
        approved: LiveRegItem[];
        batches: BatchOption[];
      }>('/api/manage/live-registrations');
      setState(res.liveRegistration);
      setPending(res.pending);
      setApproved(res.approved);
      setBatches(res.batches);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load live registrations.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleToggle(enabled: boolean, resetWindow30Days = false) {
    setToggling(true);
    setError('');
    setFeedback('');
    try {
      const res = await apiFetch<{ liveRegistration: LiveRegistrationState }>(
        '/api/manage/live-registrations/toggle',
        {
          method: 'POST',
          body: JSON.stringify({ enabled, resetWindow30Days }),
        }
      );
      setState(res.liveRegistration);
      setFeedback(
        resetWindow30Days
          ? 'Live Registration turned ON for a fresh 30-day window.'
          : enabled
            ? 'Live Registration turned ON.'
            : 'Live Registration turned OFF. Public student self-registration is now closed.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle Live Registration.');
    } finally {
      setToggling(false);
    }
  }

  async function handleApprove(reg: LiveRegItem) {
    setBusyId(reg.id);
    setError('');
    setFeedback('');
    try {
      const res = await apiFetch<{
        rollNo: string;
        loginId: string;
        tempPassword: string;
        parentLoginId: string;
      }>(`/api/manage/live-registrations/${reg.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ batchIds: reg.batchIds }),
      });
      setFeedback(
        `Approved ${reg.name} (${res.rollNo}). Student ID: ${res.loginId} | Parent ID: ${res.parentLoginId} | Temp Password (both): ${res.tempPassword}. First login prompts for a new personal password.`
      );
      await load();
      onRefreshCounts?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusyId(null);
    }
  }

  function openEditModal(reg: LiveRegItem) {
    setEditTarget(reg);
    setEditName(reg.name);
    setEditPhone(reg.phone);
    setEditParentName(reg.parent_name);
    setEditParentPhone(reg.parent_phone);
    setEditEmail(reg.email || '');
    setEditQualification(reg.qualification_or_school || '');
    setEditAddress(reg.address || '');
    setEditNotes(reg.notes || '');
    setEditCourses([...reg.courses]);
    setEditBatchIds([...reg.batchIds]);
    setEditError('');
  }

  function toggleEditCourse(course: string) {
    setEditCourses((prev) =>
      prev.includes(course) ? prev.filter((c) => c !== course) : [...prev, course]
    );
  }

  function toggleEditBatch(batchId: string) {
    setEditBatchIds((prev) =>
      prev.includes(batchId) ? prev.filter((id) => id !== batchId) : [...prev, batchId]
    );
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setSavingEdit(true);
    setEditError('');
    setError('');
    setFeedback('');
    try {
      await apiFetch(`/api/manage/live-registrations/${editTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editName.trim(),
          phone: editPhone.trim(),
          parentName: editParentName.trim(),
          parentPhone: editParentPhone.trim(),
          email: editEmail.trim(),
          qualificationOrSchool: editQualification.trim(),
          address: editAddress.trim(),
          notes: editNotes.trim(),
          courses: editCourses,
          batchIds: editBatchIds,
        }),
      });
      const updatedName = editName.trim() || editTarget.name;
      setEditTarget(null);
      setFeedback(`Updated registration profile for ${updatedName}. You can now verify and approve it.`);
      await load();
      onRefreshCounts?.();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to save registration changes.');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    setError('');
    setFeedback('');
    try {
      await apiFetch(`/api/manage/live-registrations/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setFeedback(`Deleted registration for ${deleteTarget.name} (${deleteTarget.phone}).`);
      setDeleteTarget(null);
      await load();
      onRefreshCounts?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusyId(null);
    }
  }

  function copyShareLink() {
    const url = `${window.location.origin}/live-register`;
    navigator.clipboard?.writeText(url).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    });
  }

  const list = (tab === 'pending' ? pending : approved).filter((r) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return (
      r.name.toLowerCase().includes(q) ||
      r.phone.includes(q) ||
      r.parent_name.toLowerCase().includes(q)
    );
  });

  const availableCourses = Array.from(
    new Set([
      ...batches.flatMap((b) => b.courses),
      ...COURSES_LIST,
      ...(editTarget?.courses || []),
    ])
  );

  const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/live-register` : '/live-register';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Live Student Registration (30-Day Window)"
        subtitle="Turn self-registration ON so existing coaching students (up to 200+) can submit their own details. Verify and approve genuine students or delete fake entries."
      />

      {/* ON/OFF Control Card */}
      <Card>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-sm font-semibold text-gray-900">Self-Registration Portal Status</h2>
              <StatusBadge
                status={state?.isOpen ? 'active' : 'closed'}
                label={state?.isOpen ? 'ON · Accepting Registrations' : 'OFF · Closed'}
              />
            </div>
            <p className="text-xs text-gray-600">
              {state?.isOpen
                ? `${state.daysRemaining} day(s) remaining in the 30-day window (closes ${formatDate(state.expiresAt)}).`
                : state?.enabled
                  ? 'The 30-day window has expired. Turn ON with a fresh 30-day window to reopen.'
                  : 'Currently turned OFF by Admin. Students cannot submit registrations while OFF.'}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-gray-500">Share Link:</span>
              <code className="rounded border border-gray-200 bg-gray-50 px-2 py-1 font-mono text-[11px] text-gray-800">
                {shareUrl}
              </code>
              <Button type="button" size="sm" variant="outline" onClick={copyShareLink}>
                <Copy className="h-3.5 w-3.5" />
                {copiedLink ? 'Copied' : 'Copy Link'}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {state?.isOpen ? (
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={toggling}
                onClick={() => handleToggle(false)}
              >
                <Power className="h-3.5 w-3.5" />
                Turn OFF
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={toggling}
                onClick={() => handleToggle(true, true)}
              >
                <Power className="h-3.5 w-3.5" />
                Turn ON (30 Days)
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={toggling}
              onClick={() => handleToggle(true, true)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reset 30-Day Window
            </Button>
          </div>
        </div>
      </Card>

      {feedback && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {feedback}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      {/* Queue Tabs + Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-2">
          <Button
            size="sm"
            variant={tab === 'pending' ? 'primary' : 'outline'}
            onClick={() => setTab('pending')}
          >
            Pending Verification ({pending.length})
          </Button>
          <Button
            size="sm"
            variant={tab === 'approved' ? 'primary' : 'outline'}
            onClick={() => setTab('approved')}
          >
            Approved ({approved.length})
          </Button>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by student name or mobile..."
            className="w-full rounded-md border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
          />
        </div>
      </div>

      {loading ? (
        <div className="py-10 text-center text-sm text-gray-500">Loading registrations...</div>
      ) : list.length === 0 ? (
        <Card>
          <p className="py-8 text-center text-xs text-gray-500">
            {tab === 'pending'
              ? 'No pending live registrations waiting for approval.'
              : 'No approved live registrations yet.'}
          </p>
        </Card>
      ) : (
        <div className="space-y-3">
          {list.map((reg) => {
            const regBatches = reg.batchIds
              .map((id) => batches.find((b) => b.id === id))
              .filter((b): b is BatchOption => Boolean(b));
            return (
              <Card key={reg.id}>
                <div className="grid gap-4 lg:grid-cols-12">
                  <div className="space-y-1.5 lg:col-span-8">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-gray-900">{reg.name}</h3>
                      <StatusBadge
                        status={reg.status === 'approved' ? 'paid' : 'pending_verification'}
                        label={reg.status === 'approved' ? 'Approved' : 'Pending Approval'}
                      />
                      <span className="text-[11px] text-gray-500">
                        Submitted: {formatDateTime(reg.created_at)}
                      </span>
                    </div>

                    <div className="grid gap-x-6 gap-y-1 text-xs text-gray-700 sm:grid-cols-2">
                      <p>
                        <span className="text-gray-500">Mobile:</span>{' '}
                        <span className="font-mono font-semibold">{reg.phone}</span>
                      </p>
                      {(reg.parent_name || reg.parent_phone) && (
                        <p>
                          <span className="text-gray-500">Guardian:</span> {reg.parent_name}
                          {reg.parent_phone ? (
                            <>
                              {' '}
                              (<span className="font-mono">{reg.parent_phone}</span>)
                            </>
                          ) : null}
                        </p>
                      )}
                      {reg.email && (
                        <p>
                          <span className="text-gray-500">Email:</span> {reg.email}
                        </p>
                      )}
                      {reg.qualification_or_school && (
                        <p>
                          <span className="text-gray-500">College/Qualification:</span>{' '}
                          {reg.qualification_or_school}
                        </p>
                      )}
                      {reg.address && (
                        <p className="sm:col-span-2">
                          <span className="text-gray-500">Address:</span> {reg.address}
                        </p>
                      )}
                    </div>

                    {reg.courses.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[11px] font-medium text-gray-500">Courses:</span>
                        {reg.courses.map((c) => (
                          <span
                            key={c}
                            className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium text-gray-700"
                          >
                            {c}
                          </span>
                        ))}
                      </div>
                    )}

                    {regBatches.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[11px] font-medium text-gray-500">Selected Batch(es):</span>
                        {regBatches.map((b) => (
                          <span
                            key={b.id}
                            className="rounded border border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--brand-primary)]"
                          >
                            {b.code} — {b.name}
                            {b.start_time && b.end_time ? ` (${b.start_time} - ${b.end_time})` : ''}
                          </span>
                        ))}
                      </div>
                    )}

                    {reg.notes && (
                      <p className="rounded border border-gray-100 bg-gray-50 px-2.5 py-1.5 text-xs text-gray-600">
                        Note: {reg.notes}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col justify-between gap-2 border-t border-gray-100 pt-3 lg:col-span-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
                    {reg.status === 'pending' ? (
                      <div className="flex flex-wrap gap-2 lg:flex-col">
                        <Button
                          size="sm"
                          disabled={busyId === reg.id}
                          onClick={() => handleApprove(reg)}
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          {busyId === reg.id ? 'Approving...' : 'Approve & Create Account'}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === reg.id}
                          onClick={() => openEditModal(reg)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit Profile
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busyId === reg.id}
                          onClick={() => setDeleteTarget(reg)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete Registration
                        </Button>
                      </div>
                    ) : (
                      <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                        <p className="flex items-center gap-1.5 font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Account Approved
                        </p>
                        <p className="mt-1 text-[11px]">
                          Reviewed: {formatDateTime(reg.reviewed_at)}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Edit Profile Modal before Approval */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title="Edit Student Profile"
        subtitle="Correct any wrong details filled by the student before approving their account."
      >
        {editTarget && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            {editError && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {editError}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">
                  Student Full Name *
                </label>
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">
                  Student Mobile (10 digits) *
                </label>
                <input
                  required
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  inputMode="numeric"
                  className="w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">
                  Parent / Guardian Name *
                </label>
                <input
                  required
                  value={editParentName}
                  onChange={(e) => setEditParentName(e.target.value)}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">
                  Parent / Guardian Mobile *
                </label>
                <input
                  required
                  value={editParentPhone}
                  onChange={(e) => setEditParentPhone(e.target.value)}
                  inputMode="numeric"
                  className="w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">
                  Email (Optional)
                </label>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700">
                  College / Qualification
                </label>
                <input
                  value={editQualification}
                  onChange={(e) => setEditQualification(e.target.value)}
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-gray-700">
                Enrolled Courses
              </label>
              <div className="flex flex-wrap gap-1.5">
                {availableCourses.map((c) => {
                  const active = editCourses.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => toggleEditCourse(c)}
                      className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                        active
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                          : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                      }`}
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
            </div>

            {batches.length > 0 && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-gray-700">
                  Selected Batch(es) & Timings
                </label>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {batches.map((b) => {
                    const active = editBatchIds.includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => toggleEditBatch(b.id)}
                        className={`rounded-md border px-2.5 py-2 text-left text-xs transition ${
                          active
                            ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                            : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                        }`}
                      >
                        <p className="font-semibold">
                          {b.code} — {b.name}
                        </p>
                        {b.start_time && b.end_time && (
                          <p className="text-[11px] opacity-80">
                            {b.start_time} - {b.end_time}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700">Address</label>
              <input
                value={editAddress}
                onChange={(e) => setEditAddress(e.target.value)}
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700">Notes</label>
              <textarea
                rows={2}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={() => setEditTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Delete Confirmation Modal with Full Student Info in English */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Confirm Delete Registration"
        subtitle="Verify all details carefully before deleting."
      >
        {deleteTarget && (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
              <p className="font-medium">
                Are you sure this student is not enrolled in the coaching center and you want to
                permanently delete this registration?
              </p>
            </div>

            <div className="space-y-1.5 rounded-md border border-gray-200 bg-gray-50 p-3 text-xs text-gray-800">
              <p>
                <span className="font-semibold">Student Name:</span> {deleteTarget.name}
              </p>
              <p>
                <span className="font-semibold">Mobile:</span>{' '}
                <span className="font-mono">{deleteTarget.phone}</span>
              </p>
              {deleteTarget.email && (
                <p>
                  <span className="font-semibold">Email:</span> {deleteTarget.email}
                </p>
              )}
              {(deleteTarget.parent_name || deleteTarget.parent_phone) && (
                <p>
                  <span className="font-semibold">Guardian:</span> {deleteTarget.parent_name}
                  {deleteTarget.parent_phone ? (
                    <>
                      {' '}
                      (<span className="font-mono">{deleteTarget.parent_phone}</span>)
                    </>
                  ) : null}
                </p>
              )}
              {deleteTarget.courses.length > 0 && (
                <p>
                  <span className="font-semibold">Selected Courses:</span>{' '}
                  {deleteTarget.courses.join(', ')}
                </p>
              )}
              {deleteTarget.batchIds.length > 0 && (
                <p>
                  <span className="font-semibold">Selected Batch(es):</span>{' '}
                  {deleteTarget.batchIds
                    .map((id) => batches.find((b) => b.id === id))
                    .filter((b): b is BatchOption => Boolean(b))
                    .map((b) =>
                      b.start_time && b.end_time
                        ? `${b.code} — ${b.name} (${b.start_time} - ${b.end_time})`
                        : `${b.code} — ${b.name}`
                    )
                    .join(', ')}
                </p>
              )}
              {deleteTarget.qualification_or_school && (
                <p>
                  <span className="font-semibold">College/Qualification:</span>{' '}
                  {deleteTarget.qualification_or_school}
                </p>
              )}
              {deleteTarget.address && (
                <p>
                  <span className="font-semibold">Address:</span> {deleteTarget.address}
                </p>
              )}
              {deleteTarget.notes && (
                <p>
                  <span className="font-semibold">Notes:</span> {deleteTarget.notes}
                </p>
              )}
              <p>
                <span className="font-semibold">Submitted At:</span>{' '}
                {formatDateTime(deleteTarget.created_at)}
              </p>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                disabled={busyId === deleteTarget.id}
                onClick={handleConfirmDelete}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {busyId === deleteTarget.id ? 'Deleting...' : 'Yes, Delete Registration'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
