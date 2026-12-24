import React, { useEffect, useState } from 'react';
import {
  Save,
  MessageSquare,
  CheckCircle2,
  Mail,
  Send,
  HardDrive,
  KeyRound,
  Layers,
  Plus,
  Pencil,
  Trash2,
} from 'lucide-react';
import {
  apiFetch,
  applyBrandTheme,
  COURSES_LIST,
  formatDateTime,
  formatINR,
  type InstituteSettings,
} from '../../lib/api';
import { Button, Card, Modal, PageHeader, StatusBadge } from '../../components/UI';

interface SettingsBatch {
  id: string;
  code: string;
  name: string;
  courses: string[];
  teacher_id: string | null;
  days: string;
  start_time: string;
  end_time: string;
  room: string;
  monthly_fee: number;
  capacity: number;
  status: string;
}

const RESTRAINED_COLORS = [
  { name: 'Classic Navy', hex: '#1E3A5F' },
  { name: 'Slate Charcoal', hex: '#27303F' },
  { name: 'Deep Forest', hex: '#1F4D3D' },
  { name: 'Indigo Ink', hex: '#2B3A67' },
  { name: 'Burgundy Slate', hex: '#5B2333' },
];

interface EmailLog {
  id: string;
  recipient_email: string;
  subject: string;
  purpose: string;
  status: string;
  error_message: string | null;
  created_at: string;
}

export function OwnerSettings({
  onBrandingUpdated,
  onAuthUpdated,
}: {
  onBrandingUpdated: () => Promise<void>;
  onAuthUpdated?: () => Promise<void>;
}) {
  const [settings, setSettings] = useState<InstituteSettings | null>(null);
  const [emailLogs, setEmailLogs] = useState<EmailLog[]>([]);
  const [resendKeyInput, setResendKeyInput] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  const [saveError, setSaveError] = useState('');
  const [testEmailMsg, setTestEmailMsg] = useState('');
  const [b2Msg, setB2Msg] = useState('');
  const [oldAdminId, setOldAdminId] = useState('');
  const [newAdminId, setNewAdminId] = useState('');
  const [curAdminPass, setCurAdminPass] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');
  const [passMsg, setPassMsg] = useState('');
  const [passErr, setPassErr] = useState('');

  // Batches & Timings editor inside Settings
  const [batches, setBatches] = useState<SettingsBatch[]>([]);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState<SettingsBatch | null>(null);
  const [bCode, setBCode] = useState('');
  const [bName, setBName] = useState('');
  const [bCourses, setBCourses] = useState<string[]>(['Python']);
  const [customCourse, setCustomCourse] = useState('');
  const [bDays, setBDays] = useState('Mon - Sat');
  const [bStart, setBStart] = useState('09:00');
  const [bEnd, setBEnd] = useState('10:30');
  const [bRoom, setBRoom] = useState('Lab 1');
  const [bFee, setBFee] = useState('3000');
  const [bCapacity, setBCapacity] = useState('24');
  const [bStatus, setBStatus] = useState('Active');
  const [batchMsg, setBatchMsg] = useState('');
  const [batchErr, setBatchErr] = useState('');

  async function load() {
    const [res, batchRes] = await Promise.all([
      apiFetch<{ settings: InstituteSettings; emailLogs: EmailLog[] }>('/api/manage/settings'),
      apiFetch<{ batches: SettingsBatch[] }>('/api/manage/batches'),
    ]);
    setSettings(res.settings);
    setEmailLogs(res.emailLogs || []);
    setBatches(batchRes.batches || []);
  }

  function openNewBatchModal() {
    setEditingBatch(null);
    setBatchErr('');
    setBCode(`LI-B${batches.length + 1}`);
    setBName('');
    setBCourses(['Python']);
    setCustomCourse('');
    setBDays('Mon - Sat');
    setBStart('09:00');
    setBEnd('10:30');
    setBRoom('Lab 1');
    setBFee('3500');
    setBCapacity('24');
    setBStatus('Active');
    setBatchModalOpen(true);
  }

  function openEditBatchModal(b: SettingsBatch) {
    setEditingBatch(b);
    setBatchErr('');
    setBCode(b.code);
    setBName(b.name);
    setBCourses(b.courses || []);
    setCustomCourse('');
    setBDays(b.days);
    setBStart(b.start_time);
    setBEnd(b.end_time);
    setBRoom(b.room);
    setBFee(String(b.monthly_fee));
    setBCapacity(String(b.capacity));
    setBStatus(b.status || 'Active');
    setBatchModalOpen(true);
  }

  function toggleBatchCourse(course: string) {
    setBCourses((prev) =>
      prev.includes(course) ? prev.filter((c) => c !== course) : [...prev, course]
    );
  }

  function addCustomCourse() {
    const trimmed = customCourse.trim();
    if (!trimmed) return;
    if (!bCourses.includes(trimmed)) {
      setBCourses((prev) => [...prev, trimmed]);
    }
    setCustomCourse('');
  }

  async function handleSaveBatch(e: React.FormEvent) {
    e.preventDefault();
    setBatchErr('');
    setBatchMsg('');
    if (bCourses.length === 0) {
      setBatchErr('Select or add at least one course for this batch.');
      return;
    }
    const payload = {
      code: bCode,
      name: bName,
      courses: bCourses,
      teacherId: 't1',
      days: bDays,
      startTime: bStart,
      endTime: bEnd,
      room: bRoom,
      monthlyFee: Number(bFee),
      capacity: Number(bCapacity),
      status: bStatus,
    };
    try {
      if (editingBatch) {
        await apiFetch(`/api/manage/batches/${editingBatch.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setBatchMsg(`Updated batch ${bCode} (${bDays} | ${bStart} - ${bEnd}).`);
      } else {
        await apiFetch('/api/manage/batches', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setBatchMsg(`Created batch ${bCode} (${bDays} | ${bStart} - ${bEnd}).`);
      }
      setBatchModalOpen(false);
      await load();
      await onBrandingUpdated();
    } catch (err) {
      setBatchErr(err instanceof Error ? err.message : 'Failed to save batch');
    }
  }

  async function handleDeleteBatch(b: SettingsBatch) {
    setBatchMsg('');
    setBatchErr('');
    try {
      await apiFetch(`/api/manage/batches/${b.id}`, { method: 'DELETE' });
      setBatchMsg(`Removed batch ${b.code} — ${b.name}.`);
      await load();
      await onBrandingUpdated();
    } catch (err) {
      setBatchErr(err instanceof Error ? err.message : 'Failed to delete batch');
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSavedMsg('');
    setSaveError('');
    try {
      await apiFetch('/api/manage/settings', {
        method: 'PUT',
        body: JSON.stringify({
          ...settings,
          resend_api_key: resendKeyInput.trim(),
        }),
      });
      setResendKeyInput('');
      applyBrandTheme(settings.brand_color);
      await onBrandingUpdated();
      await load();
      setSavedMsg('Institute settings and email configuration updated.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save settings.');
    }
  }

  async function handleTestEmail() {
    setTestEmailMsg('');
    try {
      const res = await apiFetch<{ sent: boolean; status: string; error?: string }>(
        '/api/manage/settings/test-email',
        { method: 'POST' }
      );
      setTestEmailMsg(
        res.sent
          ? `Test email sent to ${settings?.admin_email}.`
          : `Email not delivered: ${res.error || res.status}`
      );
      await load();
    } catch (err) {
      setTestEmailMsg(err instanceof Error ? err.message : 'Failed to send test email.');
    }
  }

  async function handleTestB2() {
    setB2Msg('');
    try {
      const res = await apiFetch<{ ok: boolean; bucketName?: string; error?: string }>(
        '/api/manage/storage/test',
        { method: 'POST' }
      );
      setB2Msg(
        res.ok ? `Connected to Backblaze B2 bucket: ${res.bucketName}` : `B2 error: ${res.error}`
      );
    } catch (err) {
      setB2Msg(err instanceof Error ? err.message : 'B2 connection failed');
    }
  }

  async function handleBackupB2() {
    setB2Msg('');
    try {
      const res = await apiFetch<{ ok: boolean; fileName?: string; contentLength?: number }>(
        '/api/manage/storage/backup',
        { method: 'POST' }
      );
      setB2Msg(
        res.ok
          ? `Backup uploaded to B2: ${res.fileName} (${res.contentLength} bytes)`
          : 'Backup failed'
      );
    } catch (err) {
      setB2Msg(err instanceof Error ? err.message : 'Backup failed');
    }
  }

  async function handleChangeAdminPassword() {
    setPassMsg('');
    setPassErr('');
    if (!oldAdminId.trim() || !curAdminPass || newAdminPass.length < 6) {
      setPassErr('Enter your current Login ID, current password, and a new password (min 6 chars).');
      return;
    }
    try {
      const res = await apiFetch<{ message: string }>('/api/manage/change-password', {
        method: 'POST',
        body: JSON.stringify({
          oldLoginId: oldAdminId.trim(),
          newLoginId: newAdminId.trim() || oldAdminId.trim(),
          currentPassword: curAdminPass,
          newPassword: newAdminPass,
        }),
      });
      setPassMsg(res.message);
      setOldAdminId('');
      setNewAdminId('');
      setCurAdminPass('');
      setNewAdminPass('');
      await onAuthUpdated?.();
    } catch (err) {
      setPassErr(err instanceof Error ? err.message : 'Failed to update credentials');
    }
  }

  if (!settings) {
    return <div className="py-12 text-center text-sm text-gray-500">Loading settings...</div>;
  }

  return (
    <div className="space-y-6">
    <form onSubmit={handleSave} className="space-y-6">
      <PageHeader
        title="Institute Settings"
        subtitle="Configure institute details, Admin OTP email (Resend), UPI ID, and campus QR geofence."
        actions={
          <Button type="submit" size="sm">
            <Save className="h-3.5 w-3.5" />
            Save All Settings
          </Button>
        }
      />

      {savedMsg && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
          {savedMsg}
        </div>
      )}
      {saveError && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-900">
          {saveError}
        </div>
      )}

      {/* Institute Profile & Geofence */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4">
          <h2 className="text-sm font-semibold text-gray-900">Institute Details</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-gray-700">Institute Name</label>
              <input
                value={settings.name}
                onChange={(e) => setSettings({ ...settings, name: e.target.value })}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Tagline</label>
              <input
                value={settings.tagline}
                onChange={(e) => setSettings({ ...settings, tagline: e.target.value })}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Address</label>
            <input
              value={settings.address}
              onChange={(e) => setSettings({ ...settings, address: e.target.value })}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-gray-700">Phone</label>
              <input
                value={settings.phone}
                onChange={(e) => setSettings({ ...settings, phone: e.target.value })}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Operating Hours</label>
              <input
                value={settings.hours}
                onChange={(e) => setSettings({ ...settings, hours: e.target.value })}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Accent Color (Restrained)</label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {RESTRAINED_COLORS.map((c) => (
                <button
                  type="button"
                  key={c.hex}
                  onClick={() => setSettings({ ...settings, brand_color: c.hex })}
                  className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                    settings.brand_color === c.hex
                      ? 'border-gray-900 bg-gray-100 text-gray-900'
                      : 'border-gray-200 bg-white text-gray-700'
                  }`}
                >
                  <span className="h-3.5 w-3.5 rounded-sm" style={{ backgroundColor: c.hex }} />
                  {c.name}
                </button>
              ))}
            </div>
          </div>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-sm font-semibold text-gray-900">UPI &amp; Campus QR Geofence</h2>
          <div>
            <label className="block text-xs font-medium text-gray-700">Institute UPI ID</label>
            <input
              value={settings.upi_id}
              onChange={(e) => setSettings({ ...settings, upi_id: e.target.value })}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Campus Latitude</label>
              <input
                type="number"
                step="0.0001"
                value={settings.campus_lat ?? 14.7245}
                onChange={(e) => {
                  const v = e.target.value;
                  setSettings({ ...settings, campus_lat: v === '' ? undefined : Number(v) });
                }}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Campus Longitude</label>
              <input
                type="number"
                step="0.0001"
                value={settings.campus_lng ?? 78.7322}
                onChange={(e) => {
                  const v = e.target.value;
                  setSettings({ ...settings, campus_lng: v === '' ? undefined : Number(v) });
                }}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Radius (meters)</label>
              <input
                type="number"
                min={1}
                value={settings.geofence_radius_m ?? 150}
                onChange={(e) => {
                  const v = e.target.value;
                  setSettings({ ...settings, geofence_radius_m: v === '' ? undefined : Number(v) });
                }}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>
          <p className="text-xs text-gray-500">
            Students scanning QR codes outside this radius are automatically blocked with distance verification.
          </p>
        </Card>
      </div>

      {/* Admin Email & Resend OTP Integration */}
      <Card className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <Mail className="h-4 w-4 text-gray-500" />
              Admin Email &amp; Resend OTP Delivery
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Admin Forgot Password OTPs (with coaching info) and copies of student email OTPs are
              forwarded to the Admin email via Resend.
            </p>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={handleTestEmail}>
            <Send className="h-3.5 w-3.5" />
            Send Test Email
          </Button>
        </div>

        {testEmailMsg && (
          <div className="rounded border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-800">
            {testEmailMsg}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-gray-700">Admin Notification Email</label>
            <input
              type="email"
              value={settings.admin_email || 'official@zenstro.in'}
              onChange={(e) => setSettings({ ...settings, admin_email: e.target.value })}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">
              Resend API Key {settings.has_resend_api_key ? `(${settings.resend_api_key_masked})` : '(Not set)'}
            </label>
            <input
              type="password"
              value={resendKeyInput}
              onChange={(e) => setResendKeyInput(e.target.value)}
              placeholder={settings.has_resend_api_key ? 'Enter new key to replace' : 're_xxxxxxxxx'}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Sender (From) Address</label>
            <input
              value={settings.resend_from_email || 'Laasya Innovations <onboarding@resend.dev>'}
              onChange={(e) => setSettings({ ...settings, resend_from_email: e.target.value })}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {emailLogs.length > 0 && (
          <div className="border-t border-gray-100 pt-3">
            <p className="mb-2 text-xs font-semibold text-gray-700">Recent OTP / Email Dispatch Log</p>
            <div className="space-y-1.5 text-xs">
              {emailLogs.slice(0, 6).map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 bg-gray-50 px-3 py-2"
                >
                  <div>
                    <span className="font-medium text-gray-900">{log.recipient_email}</span>
                    <span className="ml-2 text-gray-500">{log.subject}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      status={log.status === 'Sent' ? 'paid' : log.status === 'Failed' ? 'rejected' : 'pending'}
                      label={log.status}
                    />
                    <span className="text-[11px] text-gray-400">{formatDateTime(log.created_at)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Backblaze B2 Cloud Storage */}
      <Card className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <HardDrive className="h-4 w-4 text-gray-500" />
              Backblaze B2 Cloud Storage
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Bucket: <span className="font-mono text-gray-800">{settings.b2_bucket_name || 'laasya-innovations-storage'}</span>{' '}
              ({settings.b2_configured ? 'Connected via Master Application Key' : 'Server environment key required'})
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={handleTestB2}>
              Test B2 Connection
            </Button>
            <Button type="button" size="sm" onClick={handleBackupB2}>
              Backup Snapshot to B2
            </Button>
          </div>
        </div>
        {b2Msg && (
          <div className="rounded border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-800">
            {b2Msg}
          </div>
        )}
      </Card>

      {/* Admin Security: Update Login ID & Password */}
      <Card className="space-y-4">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
            <KeyRound className="h-4 w-4 text-gray-500" />
            Admin Login ID &amp; Password
          </h2>
          <p className="mt-0.5 text-xs text-gray-500">
            Verify your current Login ID and password to update your Admin Login ID and password before sharing the portal.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-medium text-gray-700">Current Login ID *</label>
            <input
              value={oldAdminId}
              onChange={(e) => setOldAdminId(e.target.value)}
              placeholder="e.g. Admin"
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Current Password *</label>
            <input
              type="password"
              value={curAdminPass}
              onChange={(e) => setCurAdminPass(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">New Login ID (Optional)</label>
            <input
              value={newAdminId}
              onChange={(e) => setNewAdminId(e.target.value)}
              placeholder="Keep current if blank"
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">New Password (min 6 chars) *</label>
            <input
              type="password"
              value={newAdminPass}
              onChange={(e) => setNewAdminPass(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div>
          <Button type="button" size="sm" onClick={handleChangeAdminPassword}>
            Update Admin ID &amp; Password
          </Button>
        </div>
        {passMsg && (
          <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            {passMsg}
          </div>
        )}
        {passErr && (
          <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {passErr}
          </div>
        )}
      </Card>

      {/* Batches, Courses & Timings Management */}
      <Card className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <Layers className="h-4 w-4 text-gray-500" />
              Batches, Courses &amp; Timings
            </h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Edit batch timings, days, rooms, fees, or courses here. Changes update Live Registration and Enquiry forms immediately.
            </p>
          </div>
          <Button type="button" size="sm" onClick={openNewBatchModal}>
            <Plus className="h-3.5 w-3.5" />
            Add Batch
          </Button>
        </div>

        {batchMsg && (
          <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            {batchMsg}
          </div>
        )}
        {batchErr && !batchModalOpen && (
          <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {batchErr}
          </div>
        )}

        <div className="divide-y divide-gray-100 rounded-md border border-gray-200">
          {batches.map((b) => (
            <div
              key={b.id}
              className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-gray-500">{b.code}</span>
                  <span className="text-sm font-medium text-gray-900">{b.name}</span>
                  <StatusBadge status={b.status} />
                </div>
                <p className="text-xs text-gray-600">
                  {b.days} | {b.start_time} - {b.end_time} · {b.room} · {formatINR(b.monthly_fee)}/mo · Courses:{' '}
                  {b.courses.join(', ')}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button type="button" size="sm" variant="outline" onClick={() => openEditBatchModal(b)}>
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Button>
                <Button type="button" size="sm" variant="danger" onClick={() => handleDeleteBatch(b)}>
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </form>

    <Modal
      open={batchModalOpen}
      onClose={() => setBatchModalOpen(false)}
      title={editingBatch ? `Edit Batch — ${editingBatch.code}` : 'Add Batch & Timing'}
      subtitle="Updates appear immediately in Live Registration and Admissions Enquiry."
    >
      <form onSubmit={handleSaveBatch} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-700">Batch Code *</label>
            <input
              required
              value={bCode}
              onChange={(e) => setBCode(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Status</label>
            <select
              value={bStatus}
              onChange={(e) => setBStatus(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-700">Batch Name *</label>
          <input
            required
            value={bName}
            onChange={(e) => setBName(e.target.value)}
            placeholder="e.g. Python Morning Batch"
            className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-700">Courses Covered *</label>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {Array.from(new Set([...COURSES_LIST, ...bCourses])).map((c) => {
              const selected = bCourses.includes(c);
              return (
                <button
                  type="button"
                  key={c}
                  onClick={() => toggleBatchCourse(c)}
                  className={`rounded border px-2 py-1.5 text-xs font-medium ${
                    selected
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                      : 'border-gray-200 text-gray-600'
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex gap-2">
            <input
              value={customCourse}
              onChange={(e) => setCustomCourse(e.target.value)}
              placeholder="Add custom course (e.g. Java)"
              className="flex-1 rounded-md border border-gray-300 px-3 py-1.5 text-xs"
            />
            <Button type="button" size="sm" variant="outline" onClick={addCustomCourse}>
              Add Course
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-700">Days *</label>
            <input
              required
              value={bDays}
              onChange={(e) => setBDays(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Start Time *</label>
            <input
              type="time"
              required
              value={bStart}
              onChange={(e) => setBStart(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">End Time *</label>
            <input
              type="time"
              required
              value={bEnd}
              onChange={(e) => setBEnd(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-gray-700">Room / Lab</label>
            <input
              value={bRoom}
              onChange={(e) => setBRoom(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Fee (INR)</label>
            <input
              type="number"
              min={0}
              required
              value={bFee}
              onChange={(e) => setBFee(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Capacity</label>
            <input
              type="number"
              min={1}
              required
              value={bCapacity}
              onChange={(e) => setBCapacity(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {batchErr && (
          <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {batchErr}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setBatchModalOpen(false)}>
            Cancel
          </Button>
          <Button type="submit">{editingBatch ? 'Save Batch' : 'Create Batch'}</Button>
        </div>
      </form>
    </Modal>
    </div>
  );
}

// WhatsApp Automation Console (/demo/whatsapp)
export function OwnerWhatsApp() {
  const [settings, setSettings] = useState<{ whatsapp_connected: number; whatsapp_number: string; name: string } | null>(null);
  const [logs, setLogs] = useState<
    Array<{
      id: string;
      recipient_name: string;
      recipient_phone: string;
      template_type: string;
      message_body: string;
      status: string;
      created_at: string;
    }>
  >([]);
  const [filter, setFilter] = useState('');

  async function load() {
    const res = await apiFetch<{
      settings: { whatsapp_connected: number; whatsapp_number: string; name: string };
      logs: typeof logs;
    }>('/api/manage/whatsapp');
    setSettings(res.settings);
    setLogs(res.logs);
  }

  useEffect(() => {
    load();
  }, []);

  async function toggleConnect() {
    if (!settings) return;
    await apiFetch('/api/manage/whatsapp/toggle', {
      method: 'POST',
      body: JSON.stringify({ connected: !settings.whatsapp_connected }),
    });
    await load();
  }

  const visible = logs.filter((l) => !filter || l.template_type === filter);

  return (
    <div className="space-y-6">
      <PageHeader
        title="WhatsApp Automation Preview"
        subtitle="See every automated message parents receive on WhatsApp once your Business number is connected."
        actions={
          settings && (
            <Button
              size="sm"
              variant={settings.whatsapp_connected ? 'outline' : 'primary'}
              onClick={toggleConnect}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              {settings.whatsapp_connected ? 'Disconnect Sandbox' : 'Connect Business Number'}
            </Button>
          )
        }
      />

      {settings && (
        <Card>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5 text-sm">
              <CheckCircle2
                className={`h-4 w-4 ${settings.whatsapp_connected ? 'text-emerald-700' : 'text-amber-600'}`}
              />
              <span className="font-medium text-gray-900">
                {settings.whatsapp_connected
                  ? `Connected to ${settings.whatsapp_number} (Sandbox Delivery Active)`
                  : `Preview Mode (${settings.whatsapp_number} not yet linked — messages queued below)`}
              </span>
            </div>
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs"
            >
              <option value="">All Message Types</option>
              <option value="attendance_checkin">Check-in Alerts</option>
              <option value="attendance_absent">Absence Alerts</option>
              <option value="fee_receipt">Fee Receipts</option>
              <option value="test_result">Test Results</option>
              <option value="enquiry_reply">Enquiry Replies</option>
            </select>
          </div>
        </Card>
      )}

      <div className="space-y-3">
        {visible.map((log) => (
          <Card key={log.id}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2">
              <div className="text-xs">
                <span className="font-semibold text-gray-900">{log.recipient_name}</span>
                <span className="ml-2 font-mono text-gray-500">{log.recipient_phone}</span>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={log.status} />
                <span className="text-[11px] text-gray-400">{formatDateTime(log.created_at)}</span>
              </div>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-gray-800">{log.message_body}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
