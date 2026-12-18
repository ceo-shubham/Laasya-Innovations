import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { apiFetch, COURSES_LIST, formatDate, formatDateTime } from '../../lib/api';
import { Button, Card, Modal, PageHeader, StatusBadge } from '../../components/UI';

// 1. Homework
export function OwnerHomework() {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [batches, setBatches] = useState<Array<{ id: string; name: string }>>([]);
  const [open, setOpen] = useState(false);
  const [batchId, setBatchId] = useState('');
  const [subject, setSubject] = useState<string>(COURSES_LIST[2]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [dueDate, setDueDate] = useState(() => new Date().toISOString().slice(0, 10));

  async function load() {
    const res = await apiFetch<{
      homework: Array<Record<string, unknown>>;
      batches: Array<{ id: string; name: string }>;
    }>('/api/manage/homework');
    setItems(res.homework);
    setBatches(res.batches);
    if (res.batches.length && !batchId) setBatchId(res.batches[0].id);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/manage/homework', {
      method: 'POST',
      body: JSON.stringify({ batchId, subject, title, description, dueDate }),
    });
    setOpen(false);
    setTitle('');
    setDescription('');
    await load();
  }

  async function toggleStatus(hwId: string, studentId: string, status: 'pending' | 'submitted' | 'reviewed') {
    await apiFetch(`/api/manage/homework/${hwId}/status`, {
      method: 'POST',
      body: JSON.stringify({ studentId, status }),
    });
    await load();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Homework & Lab Assignments"
        subtitle="Assign coding and office practice exercises per batch and track completion."
        actions={
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" />
            Assign Homework
          </Button>
        }
      />

      <div className="space-y-4">
        {items.map((hw) => {
          const subs = (hw.submissions as Array<{ student_id: string; roll_no: string; student_name: string; status: string }>) || [];
          return (
            <Card key={hw.id as string}>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium text-gray-700">
                      {hw.subject as string}
                    </span>
                    <span className="text-xs text-gray-500">{hw.batch_name as string}</span>
                  </div>
                  <h3 className="mt-1.5 text-base font-semibold text-gray-900">{hw.title as string}</h3>
                  <p className="mt-1 text-xs text-gray-600">{hw.description as string}</p>
                </div>
                <div className="flex items-center gap-2 text-xs text-gray-500">
                  <span>Due: {formatDate(hw.due_date as string)}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/manage/homework/${hw.id}`, { method: 'DELETE' });
                      load();
                    }}
                    className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-4 grid gap-2 border-t border-gray-100 pt-3 sm:grid-cols-2 lg:grid-cols-4">
                {subs.map((s) => (
                  <div key={s.student_id} className="flex items-center justify-between rounded border border-gray-200 px-2.5 py-2 text-xs">
                    <span className="truncate font-medium text-gray-800">{s.student_name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        toggleStatus(
                          hw.id as string,
                          s.student_id,
                          s.status === 'reviewed' ? 'pending' : 'reviewed'
                        )
                      }
                    >
                      <StatusBadge status={s.status} />
                    </button>
                  </div>
                ))}
              </div>
            </Card>
          );
        })}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Assign New Homework">
        <form onSubmit={handleCreate} className="space-y-4">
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
          <div>
            <label className="block text-xs font-medium text-gray-700">Title</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Instructions</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Due Date</label>
            <input
              type="date"
              required
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Publish Homework</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// 2. Notes / Study Materials
export function OwnerMaterials() {
  const [notes, setNotes] = useState<Array<Record<string, unknown>>>([]);
  const [batches, setBatches] = useState<Array<{ id: string; name: string }>>([]);
  const [courseFilter, setCourseFilter] = useState('');
  const [open, setOpen] = useState(false);

  const [batchId, setBatchId] = useState('');
  const [course, setCourse] = useState<string>(COURSES_LIST[0]);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [content, setContent] = useState('');
  const [resourceType, setResourceType] = useState('Guide');

  async function load() {
    const res = await apiFetch<{
      notes: Array<Record<string, unknown>>;
      batches: Array<{ id: string; name: string }>;
    }>('/api/manage/materials');
    setNotes(res.notes);
    setBatches(res.batches);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/manage/materials', {
      method: 'POST',
      body: JSON.stringify({ batchId: batchId || null, course, title, summary, content, resourceType }),
    });
    setOpen(false);
    setTitle('');
    setSummary('');
    setContent('');
    await load();
  }

  const visible = notes.filter((n) => !courseFilter || n.course === courseFilter);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Study Notes & Materials"
        subtitle="Reference guides, cheat sheets, and lab practice notes across all 8 subjects."
        actions={
          <>
            <select
              value={courseFilter}
              onChange={(e) => setCourseFilter(e.target.value)}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">All Courses</option>
              {COURSES_LIST.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4" />
              Add Note
            </Button>
          </>
        }
      />

      <div className="grid gap-4 md:grid-cols-2">
        {visible.map((n) => (
          <Card key={n.id as string}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] font-medium text-gray-800">
                    {n.course as string}
                  </span>
                  <span className="text-[11px] text-gray-500">{n.resource_type as string}</span>
                </div>
                <h3 className="mt-1.5 text-sm font-semibold text-gray-900">{n.title as string}</h3>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch(`/api/manage/materials/${n.id}`, { method: 'DELETE' });
                  load();
                }}
                className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mt-1 text-xs text-gray-600">{n.summary as string}</p>
            <pre className="mt-3 overflow-x-auto rounded border border-gray-200 bg-gray-50 p-3 font-mono text-[11px] text-gray-800 whitespace-pre-wrap">
              {n.content as string}
            </pre>
          </Card>
        ))}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Add Study Material">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Course</label>
              <select
                value={course}
                onChange={(e) => setCourse(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                {COURSES_LIST.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Resource Type</label>
              <select
                value={resourceType}
                onChange={(e) => setResourceType(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option>Guide</option>
                <option>Cheat Sheet</option>
                <option>Practice Set</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Target Batch (Optional)</label>
            <select
              value={batchId}
              onChange={(e) => setBatchId(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">All Students in Course</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Title</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Summary</label>
            <input
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Content / Code Snippet</label>
            <textarea
              required
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Publish Note</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// 3. Notices
export function OwnerNotices() {
  const [notices, setNotices] = useState<Array<Record<string, unknown>>>([]);
  const [batches, setBatches] = useState<Array<{ id: string; name: string }>>([]);
  const [open, setOpen] = useState(false);
  const [batchId, setBatchId] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState('Normal');

  async function load() {
    const res = await apiFetch<{
      notices: Array<Record<string, unknown>>;
      batches: Array<{ id: string; name: string }>;
    }>('/api/manage/notices');
    setNotices(res.notices);
    setBatches(res.batches);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/manage/notices', {
      method: 'POST',
      body: JSON.stringify({ batchId: batchId || null, title, body, priority }),
    });
    setOpen(false);
    setTitle('');
    setBody('');
    await load();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notices & Announcements"
        subtitle="Publish institute-wide or batch-specific notices to student and parent portals."
        actions={
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" />
            Post Notice
          </Button>
        }
      />

      <div className="space-y-3">
        {notices.map((n) => (
          <Card key={n.id as string}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={(n.priority as string) === 'Important' ? 'rejected' : 'neutral'} label={n.priority as string} />
                  <span className="text-xs text-gray-500">
                    {(n.batch_name as string) || 'All Batches'} | {formatDateTime(n.created_at as string)}
                  </span>
                </div>
                <h3 className="mt-1.5 text-sm font-semibold text-gray-900">{n.title as string}</h3>
                <p className="mt-1 text-xs text-gray-600">{n.body as string}</p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  await apiFetch(`/api/manage/notices/${n.id}`, { method: 'DELETE' });
                  load();
                }}
                className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </Card>
        ))}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Post Announcement">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Audience</label>
              <select
                value={batchId}
                onChange={(e) => setBatchId(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">All Batches</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option>Normal</option>
                <option>Important</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Title</label>
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700">Message</label>
            <textarea
              required
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Post Notice</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

// 4. Timetable
export function OwnerTimetable() {
  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const [selectedDay, setSelectedDay] = useState('Monday');
  const [slots, setSlots] = useState<Array<Record<string, unknown>>>([]);
  const [batches, setBatches] = useState<Array<{ id: string; code: string; name: string; room: string }>>([]);
  const [teachers, setTeachers] = useState<Array<{ id: string; name: string }>>([]);
  const [open, setOpen] = useState(false);

  const [batchId, setBatchId] = useState('');
  const [dayOfWeek, setDayOfWeek] = useState('Monday');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:30');
  const [subject, setSubject] = useState<string>(COURSES_LIST[0]);
  const [room, setRoom] = useState('Lab 1');
  const [teacherName, setTeacherName] = useState('');

  async function load() {
    const res = await apiFetch<{
      slots: Array<Record<string, unknown>>;
      batches: Array<{ id: string; code: string; name: string; room: string }>;
      teachers: Array<{ id: string; name: string }>;
    }>('/api/manage/timetable');
    setSlots(res.slots);
    setBatches(res.batches);
    setTeachers(res.teachers);
    if (res.batches.length && !batchId) setBatchId(res.batches[0].id);
    if (res.teachers.length && !teacherName) setTeacherName(res.teachers[0].name);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/manage/timetable', {
      method: 'POST',
      body: JSON.stringify({ batchId, dayOfWeek, startTime, endTime, subject, room, teacherName }),
    });
    setOpen(false);
    await load();
  }

  const daySlots = slots.filter((s) => s.day_of_week === selectedDay);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Weekly Timetable"
        subtitle="Monday - Saturday class schedule (9:00 AM - 7:00 PM). Campus closed on Sundays."
        actions={
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" />
            Add Slot
          </Button>
        }
      />

      <div className="flex flex-wrap gap-1.5">
        {DAYS.map((day) => (
          <button
            type="button"
            key={day}
            onClick={() => setSelectedDay(day)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
              selectedDay === day
                ? 'bg-[var(--brand-primary)] text-white'
                : 'border border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
            }`}
          >
            {day}
          </button>
        ))}
      </div>

      <Card padding={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
              <tr>
                <th className="px-4 py-3">Time</th>
                <th className="px-4 py-3">Batch</th>
                <th className="px-4 py-3">Subject</th>
                <th className="px-4 py-3">Instructor</th>
                <th className="px-4 py-3">Room</th>
                <th className="px-4 py-3 text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {daySlots.map((slot) => (
                <tr key={slot.id as string}>
                  <td className="px-4 py-3 font-mono text-gray-800">
                    {slot.start_time as string} - {slot.end_time as string}
                  </td>
                  <td className="px-4 py-3 font-medium text-gray-900">{slot.batch_name as string}</td>
                  <td className="px-4 py-3 text-gray-700">{slot.subject as string}</td>
                  <td className="px-4 py-3 text-gray-600">{slot.teacher_name as string}</td>
                  <td className="px-4 py-3 text-gray-500">{slot.room as string}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/manage/timetable/${slot.id}`, { method: 'DELETE' });
                        load();
                      }}
                      className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Add Timetable Slot">
        <form onSubmit={handleAdd} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700">Day</label>
              <select
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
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
          </div>
          <div className="grid grid-cols-2 gap-3">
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
            <div>
              <label className="block text-xs font-medium text-gray-700">Instructor</label>
              <select
                value={teacherName}
                onChange={(e) => setTeacherName(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                {teachers.map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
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
            <div>
              <label className="block text-xs font-medium text-gray-700">Room</label>
              <input
                value={room}
                onChange={(e) => setRoom(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Add Slot</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
