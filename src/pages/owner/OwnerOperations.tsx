import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { apiFetch, formatDate } from '../../lib/api';
import { Button, Card, Modal, PageHeader, StatusBadge } from '../../components/UI';

// 1. Teachers
export function OwnerTeachers() {
  const [teachers, setTeachers] = useState<Array<Record<string, unknown>>>([]);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [qualification, setQualification] = useState('');
  const [specialization, setSpecialization] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');

  async function load() {
    const res = await apiFetch<{ teachers: Array<Record<string, unknown>> }>('/api/manage/teachers');
    setTeachers(res.teachers);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/manage/teachers', {
      method: 'POST',
      body: JSON.stringify({ name, qualification, specialization, phone, email }),
    });
    setOpen(false);
    setName('');
    setQualification('');
    setSpecialization('');
    setPhone('');
    setEmail('');
    await load();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Faculty & Teachers"
        subtitle="Manage instructors assigned to MS Office, C-Language, Python, SQL, and Data Analytics batches."
        actions={
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" />
            Add Teacher
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        {teachers.map((t) => {
          const batches = (t.batches as Array<{ id: string; code: string; name: string; start_time: string; end_time: string }>) || [];
          return (
            <Card key={t.id as string}>
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-base font-semibold text-gray-900">{t.name as string}</h3>
                  <p className="text-xs text-gray-500">{t.qualification as string}</p>
                </div>
                <StatusBadge status={t.status as string} />
              </div>
              <p className="mt-3 text-xs text-gray-700">
                <span className="font-medium text-gray-500">Subjects:</span> {t.specialization as string}
              </p>
              <p className="mt-1 text-xs text-gray-600">{t.phone as string}</p>
              <p className="text-xs text-gray-500">{t.email as string}</p>
              <div className="mt-3 border-t border-gray-100 pt-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400">Assigned Batches</p>
                {batches.length === 0 ? (
                  <p className="mt-1 text-xs text-gray-400">No batches assigned</p>
                ) : (
                  <ul className="mt-1 space-y-1 text-xs text-gray-700">
                    {batches.map((b) => (
                      <li key={b.id}>
                        <span className="font-mono text-gray-500">{b.code}</span> · {b.name}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Add Faculty Member">
        <form onSubmit={handleCreate} className="space-y-4">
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
            <label className="block text-xs font-medium text-gray-700">Qualification</label>
            <input
              value={qualification}
              onChange={(e) => setQualification(e.target.value)}
              placeholder="e.g. M.Tech / Senior Trainer"
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Specialization</label>
            <input
              required
              value={specialization}
              onChange={(e) => setSpecialization(e.target.value)}
              placeholder="e.g. Python, MySQL, Power BI"
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Phone</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Add Teacher</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// 2. Holidays
export function OwnerHolidays() {
  const [holidays, setHolidays] = useState<Array<{ id: string; date: string; title: string; type: string }>>([]);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [title, setTitle] = useState('');
  const [type, setType] = useState('Public Holiday');

  async function load() {
    const res = await apiFetch<{ holidays: Array<{ id: string; date: string; title: string; type: string }> }>(
      '/api/manage/holidays'
    );
    setHolidays(res.holidays);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/manage/holidays', {
      method: 'POST',
      body: JSON.stringify({ date, title, type }),
    });
    setOpen(false);
    setDate('');
    setTitle('');
    await load();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Holidays & Schedule Exceptions"
        subtitle="Sundays are marked Closed automatically per Laasya Innovations operating hours (Mon - Sat, 9 AM - 7 PM)."
        actions={
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" />
            Add Holiday
          </Button>
        }
      />

      <Card padding={false}>
        <div className="divide-y divide-gray-100">
          {holidays.map((h) => (
            <div key={h.id} className="flex items-center justify-between px-4 py-3 text-sm sm:px-5">
              <div>
                <p className="font-medium text-gray-900">{h.title}</p>
                <p className="text-xs text-gray-500">
                  {formatDate(h.date)} | {h.type}
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch(`/api/manage/holidays/${h.id}`, { method: 'DELETE' });
                  load();
                }}
                className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Add Holiday">
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-700">Date</label>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Occasion / Title</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              <option>Public Holiday</option>
              <option>Institute Holiday</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Holiday</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
