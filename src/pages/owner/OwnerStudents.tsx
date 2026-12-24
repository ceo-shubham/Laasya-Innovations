import React, { useEffect, useState } from 'react';
import { Plus, Search, KeyRound, Pencil, ShieldAlert } from 'lucide-react';
import { apiFetch, formatDateTime, formatINR } from '../../lib/api';
import { Button, Card, Modal, PageHeader, StatusBadge } from '../../components/UI';

interface StudentRow {
  id: string;
  roll_no: string;
  name: string;
  phone: string;
  email: string;
  loginId: string;
  parentLoginId?: string;
  mustChangePassword: boolean;
  activeOtp: {
    otpCode: string;
    deliveredTo: string;
    expiresAt: string;
    createdAt: string;
  } | null;
  join_date: string;
  status: string;
  parent_name: string;
  parent_phone: string;
  parent_email: string;
  batches: Array<{ id: string; code: string; name: string; courses: string[] }>;
  attendancePercentage: number;
  dueAmount: number;
}

interface BatchOption {
  id: string;
  code: string;
  name: string;
  monthly_fee: number;
}

export function OwnerStudents() {
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [batches, setBatches] = useState<BatchOption[]>([]);
  const [search, setSearch] = useState('');
  const [batchFilter, setBatchFilter] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<StudentRow | null>(null);
  const [resetTarget, setResetTarget] = useState<StudentRow | null>(null);
  const [feedback, setFeedback] = useState('');
  const [formError, setFormError] = useState('');

  // Add/Edit fields
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [initialPassword, setInitialPassword] = useState('');
  const [parentName, setParentName] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [selectedBatches, setSelectedBatches] = useState<string[]>([]);
  const [generateInvoice, setGenerateInvoice] = useState(true);

  // Reset Password modal fields
  const [resetAccountTarget, setResetAccountTarget] = useState<'student' | 'parent'>('student');
  const [tempPassword, setTempPassword] = useState('');
  const [requireChange, setRequireChange] = useState(true);

  async function load() {
    const res = await apiFetch<{ students: StudentRow[]; batches: BatchOption[] }>('/api/manage/students');
    setStudents(res.students);
    setBatches(res.batches);
    if (res.batches.length && selectedBatches.length === 0) {
      setSelectedBatches([res.batches[0].id]);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const filtered = students.filter((s) => {
    const matchesSearch =
      !search ||
      s.name.toLowerCase().includes(search.toLowerCase()) ||
      s.roll_no.toLowerCase().includes(search.toLowerCase()) ||
      s.phone.includes(search) ||
      s.loginId.includes(search);
    const matchesBatch = !batchFilter || s.batches.some((b) => b.id === batchFilter);
    return matchesSearch && matchesBatch;
  });

  function toggleBatch(id: string) {
    setSelectedBatches((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function openAddModal() {
    setEditingStudent(null);
    setFormError('');
    setName('');
    setPhone('');
    setEmail('');
    setInitialPassword('');
    setParentName('');
    setParentPhone('');
    setSelectedBatches(batches[0] ? [batches[0].id] : []);
    setGenerateInvoice(true);
    setModalOpen(true);
  }

  function openEditModal(s: StudentRow) {
    setEditingStudent(s);
    setFormError('');
    setName(s.name);
    setPhone(s.phone);
    setEmail(s.email || '');
    setParentName(s.parent_name);
    setParentPhone(s.parent_phone);
    setSelectedBatches(s.batches.map((b) => b.id));
    setModalOpen(true);
  }

  async function handleSaveStudent(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    try {
      if (editingStudent) {
        await apiFetch(`/api/manage/students/${editingStudent.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            name,
            phone,
            email,
            parentName,
            parentPhone,
            parentEmail: editingStudent.parent_email,
            status: editingStudent.status,
            batchIds: selectedBatches,
          }),
        });
        setFeedback(`Updated student ${name} (${email ? `Email: ${email}` : 'No email'}).`);
      } else {
        const res = await apiFetch<{
          rollNo: string;
          loginId: string;
          tempPassword?: string;
          parentLoginId?: string;
        }>('/api/manage/students', {
          method: 'POST',
          body: JSON.stringify({
            name,
            phone,
            email,
            initialPassword,
            parentName,
            parentPhone,
            batchIds: selectedBatches,
            generateInvoice,
          }),
        });
        setFeedback(
          `Created ${name} (${res.rollNo}). Student ID: ${res.loginId} | Parent ID: ${res.parentLoginId || `P${res.loginId}`} | Temp Password: ${res.tempPassword || res.loginId.slice(-4)} (first login prompts password change).`
        );
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save student');
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    setFormError('');
    try {
      const res = await apiFetch<{ loginId: string; tempPassword: string; target?: string }>(
        `/api/manage/students/${resetTarget.id}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify({ target: resetAccountTarget, tempPassword, requireChange }),
        }
      );
      setFeedback(
        `Password reset for ${resetAccountTarget === 'parent' ? 'Parent' : 'Student'} (${res.loginId}). Temporary password: ${res.tempPassword}. ${
          requireChange ? 'Account must set a new password on next login.' : ''
        }`
      );
      setResetTarget(null);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to reset password');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Students Directory"
        subtitle="Each student logs in with their mobile number. Assign initial passwords, add student emails, and view Forgot Password OTPs."
        actions={
          <Button size="sm" onClick={openAddModal}>
            <Plus className="h-4 w-4" />
            Add Student
          </Button>
        }
      />

      {feedback && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {feedback}
        </div>
      )}

      <Card>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, roll number, or mobile Login ID..."
              className="w-full rounded-md border border-gray-300 py-2 pl-9 pr-3 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>
          <select
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
          >
            <option value="">All Batches</option>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      </Card>

      {/* Student Account Cards + Side OTP / Password Element Panel */}
      <div className="space-y-3">
        {filtered.map((s) => (
          <Card key={s.id}>
            <div className="grid gap-4 lg:grid-cols-12 lg:items-center">
              {/* Main Account Info */}
              <div className="space-y-1.5 lg:col-span-7">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-gray-500">{s.roll_no}</span>
                  <h3 className="text-sm font-semibold text-gray-900">{s.name}</h3>
                  <StatusBadge status={s.status} />
                  {s.mustChangePassword && (
                    <StatusBadge status="pending" label="Must Set New Password" />
                  )}
                </div>

                <div className="grid gap-1 text-xs text-gray-600 sm:grid-cols-2">
                  <p>
                    Student ID: <span className="font-mono font-semibold text-gray-900">{s.loginId}</span>
                  </p>
                  <p>
                    Parent ID:{' '}
                    <span className="font-mono font-semibold text-gray-900">
                      {s.parentLoginId || `P${s.loginId}`}
                    </span>
                  </p>
                  <p>
                    Email:{' '}
                    {s.email ? (
                      <span className="text-gray-800">{s.email}</span>
                    ) : (
                      <span className="text-amber-700">Not added (OTP goes to Admin)</span>
                    )}
                  </p>
                  <p>
                    Parent: {s.parent_name} ({s.parent_phone})
                  </p>
                  <p>
                    Attendance: <span className="font-medium text-gray-900">{s.attendancePercentage}%</span> | Due:{' '}
                    <span className="font-medium text-gray-900">
                      {s.dueAmount > 0 ? formatINR(s.dueAmount) : 'Cleared'}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap gap-1 pt-0.5">
                  {s.batches.map((b) => (
                    <span
                      key={b.id}
                      className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] text-gray-700"
                    >
                      {b.name}
                    </span>
                  ))}
                </div>
              </div>

              {/* Side Element Panel: Forgot Password OTP & Account Actions */}
              <div className="flex flex-col gap-2.5 border-t border-gray-100 pt-3 lg:col-span-5 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
                {s.activeOtp ? (
                  <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-amber-900">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Forgot Password OTP
                      </span>
                      <span className="font-mono text-sm font-bold tracking-widest text-amber-950">
                        {s.activeOtp.otpCode}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-amber-800">
                      Mobile: {s.phone} · Requested {formatDateTime(s.activeOtp.createdAt)}
                    </p>
                  </div>
                ) : (
                  <div className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-[11px] text-gray-500">
                    No active Forgot Password OTP request.
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => openEditModal(s)}>
                    <Pencil className="h-3.5 w-3.5" />
                    Edit / Add Email
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setResetTarget(s);
                      setResetAccountTarget('student');
                      const digits = s.loginId.replace(/\D/g, '');
                      setTempPassword(digits.length >= 4 ? digits.slice(-4) : '1234');
                      setRequireChange(true);
                    }}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Reset Password
                  </Button>
                </div>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Add / Edit Student Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingStudent ? `Edit Student — ${editingStudent.name}` : 'Enroll New Student'}
        subtitle={
          editingStudent
            ? 'Update profile details or add student email ID for OTP delivery.'
            : 'Student mobile number becomes their Login ID; first login requires creating a new password.'
        }
      >
        <form onSubmit={handleSaveStudent} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-gray-700">Student Full Name *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">
                Student Mobile (Login ID) *
              </label>
              <input
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit mobile number"
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-gray-700">Student Email (Optional)</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Leave blank if none"
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            {!editingStudent && (
              <div>
                <label className="block text-xs font-medium text-gray-700">
                  Initial Password (Optional)
                </label>
                <input
                  value={initialPassword}
                  onChange={(e) => setInitialPassword(e.target.value)}
                  placeholder="Auto: last 4 digits of mobile"
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm"
                />
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-gray-700">Parent / Guardian Name *</label>
              <input
                required
                value={parentName}
                onChange={(e) => setParentName(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Parent Phone *</label>
              <input
                required
                value={parentPhone}
                onChange={(e) => setParentPhone(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700">Assign Batches</label>
            <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
              {batches.map((b) => (
                <label
                  key={b.id}
                  className="flex cursor-pointer items-center gap-2 rounded border border-gray-200 px-2.5 py-2 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={selectedBatches.includes(b.id)}
                    onChange={() => toggleBatch(b.id)}
                  />
                  <span className="truncate font-medium text-gray-800">{b.name}</span>
                </label>
              ))}
            </div>
          </div>

          {!editingStudent && (
            <label className="flex items-center gap-2 text-xs text-gray-700">
              <input
                type="checkbox"
                checked={generateInvoice}
                onChange={(e) => setGenerateInvoice(e.target.checked)}
              />
              Generate current month tuition fee invoice automatically
            </label>
          )}

          {formError && (
            <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {formError}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">{editingStudent ? 'Save Changes' : 'Create Student'}</Button>
          </div>
        </form>
      </Modal>

      {/* Admin Reset Student / Parent Password Modal */}
      <Modal
        open={Boolean(resetTarget)}
        onClose={() => setResetTarget(null)}
        title="Reset Portal Password"
        subtitle={
          resetTarget
            ? `${resetTarget.name} (Student: ${resetTarget.loginId} | Parent: ${resetTarget.parentLoginId || `P${resetTarget.loginId}`})`
            : ''
        }
      >
        <form onSubmit={handleResetPassword} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-700">Account to Reset</label>
            <select
              value={resetAccountTarget}
              onChange={(e) => setResetAccountTarget(e.target.value as 'student' | 'parent')}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              <option value="student">Student Account ({resetTarget?.loginId})</option>
              <option value="parent">
                Parent Account ({resetTarget?.parentLoginId || `P${resetTarget?.loginId}`})
              </option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Temporary Password</label>
            <input
              required
              minLength={4}
              value={tempPassword}
              onChange={(e) => setTempPassword(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm"
            />
          </div>
          <label className="flex items-start gap-2 text-xs text-gray-700">
            <input
              type="checkbox"
              checked={requireChange}
              onChange={(e) => setRequireChange(e.target.checked)}
              className="mt-0.5"
            />
            <span>
              Give student permission to create a new personal password immediately after logging in with this
              temporary password.
            </span>
          </label>
          {formError && (
            <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {formError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Reset Password</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
