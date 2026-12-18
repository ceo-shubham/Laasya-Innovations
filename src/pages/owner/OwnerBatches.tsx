import React, { useEffect, useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { apiFetch, COURSES_LIST, formatINR } from '../../lib/api';
import { Button, Card, Modal, PageHeader, StatusBadge } from '../../components/UI';

interface Batch {
  id: string;
  code: string;
  name: string;
  courses: string[];
  teacher_id: string | null;
  teacher_name: string | null;
  days: string;
  start_time: string;
  end_time: string;
  room: string;
  monthly_fee: number;
  capacity: number;
  enrolled_count: number;
  status: string;
}

interface TeacherOption {
  id: string;
  name: string;
  specialization: string;
}

export function OwnerBatches() {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [teachers, setTeachers] = useState<TeacherOption[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Batch | null>(null);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [courses, setCourses] = useState<string[]>(['MS Office']);
  const [teacherId, setTeacherId] = useState('');
  const [days, setDays] = useState('Mon - Sat');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:30');
  const [room, setRoom] = useState('Lab 1');
  const [monthlyFee, setMonthlyFee] = useState('3000');
  const [capacity, setCapacity] = useState('24');

  async function load() {
    const res = await apiFetch<{ batches: Batch[]; teachers: TeacherOption[] }>('/api/manage/batches');
    setBatches(res.batches);
    setTeachers(res.teachers);
  }

  useEffect(() => {
    load();
  }, []);

  function openNew() {
    setEditing(null);
    setCode(`LI-B${batches.length + 1}`);
    setName('');
    setCourses(['Python']);
    setTeacherId(teachers[0]?.id || '');
    setDays('Mon - Sat');
    setStartTime('09:00');
    setEndTime('10:30');
    setRoom('Lab 1');
    setMonthlyFee('3500');
    setCapacity('24');
    setModalOpen(true);
  }

  function openEdit(b: Batch) {
    setEditing(b);
    setCode(b.code);
    setName(b.name);
    setCourses(b.courses);
    setTeacherId(b.teacher_id || '');
    setDays(b.days);
    setStartTime(b.start_time);
    setEndTime(b.end_time);
    setRoom(b.room);
    setMonthlyFee(String(b.monthly_fee));
    setCapacity(String(b.capacity));
    setModalOpen(true);
  }

  function toggleCourse(c: string) {
    setCourses((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      code,
      name,
      courses,
      teacherId: teacherId || null,
      days,
      startTime,
      endTime,
      room,
      monthlyFee: Number(monthlyFee),
      capacity: Number(capacity),
      status: 'Active',
    };
    if (editing) {
      await apiFetch(`/api/manage/batches/${editing.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    } else {
      await apiFetch('/api/manage/batches', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    }
    setModalOpen(false);
    await load();
  }

  async function handleDelete(id: string) {
    await apiFetch(`/api/manage/batches/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Batches & Courses"
        subtitle="Curriculum tracks covering MS Office, C-Language, Python, Power BI, MySQL, NumPy, Pandas, and Matplotlib."
        actions={
          <Button size="sm" onClick={openNew}>
            <Plus className="h-4 w-4" />
            Add Batch
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2">
        {batches.map((b) => (
          <Card key={b.id}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-medium text-gray-500">{b.code}</span>
                  <StatusBadge status={b.status} />
                </div>
                <h3 className="mt-1 text-base font-semibold text-gray-900">{b.name}</h3>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => openEdit(b)}
                  className="rounded p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                  title="Edit batch"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(b.id)}
                  className="rounded p-1.5 text-gray-500 hover:bg-red-50 hover:text-red-700"
                  title="Delete batch"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {b.courses.map((c) => (
                <span
                  key={c}
                  className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium text-gray-700"
                >
                  {c}
                </span>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 border-t border-gray-100 pt-3 text-xs text-gray-600">
              <div>
                <span className="text-gray-400">Timing:</span> {b.days} | {b.start_time} - {b.end_time}
              </div>
              <div>
                <span className="text-gray-400">Faculty:</span> {b.teacher_name || 'Unassigned'}
              </div>
              <div>
                <span className="text-gray-400">Strength:</span> {b.enrolled_count} / {b.capacity} ({b.room})
              </div>
              <div>
                <span className="text-gray-400">Monthly Fee:</span>{' '}
                <span className="font-medium text-gray-900 tabular-nums">{formatINR(b.monthly_fee)}</span>
              </div>
            </div>
          </Card>
        ))}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Batch' : 'Create New Batch'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Batch Code</label>
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Monthly Fee (INR)</label>
              <input
                type="number"
                required
                value={monthlyFee}
                onChange={(e) => setMonthlyFee(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700">Batch Name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Python & Data Analytics Evening"
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700">Courses Covered</label>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {COURSES_LIST.map((c) => {
                const selected = courses.includes(c);
                return (
                  <button
                    type="button"
                    key={c}
                    onClick={() => toggleCourse(c)}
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
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Instructor</label>
              <select
                value={teacherId}
                onChange={(e) => setTeacherId(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select Teacher</option>
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Room / Lab</label>
              <input
                value={room}
                onChange={(e) => setRoom(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Days</label>
              <input
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Start</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">End</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">{editing ? 'Update Batch' : 'Create Batch'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
