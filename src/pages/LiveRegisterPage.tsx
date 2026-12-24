import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Clock, Lock, MapPin, Phone, UserCheck } from 'lucide-react';
import {
  apiFetch,
  COURSES_LIST,
  formatDate,
  type InstituteSettings,
  type LiveRegistrationState,
} from '../lib/api';
import { Button, Card } from '../components/UI';

interface PublicBatch {
  id: string;
  code: string;
  name: string;
  courses: string[];
  days: string;
  start_time: string;
  end_time: string;
  monthly_fee: number;
  teacher_name: string | null;
}

export function LiveRegisterPage() {
  const [institute, setInstitute] = useState<InstituteSettings | null>(null);
  const [liveReg, setLiveReg] = useState<LiveRegistrationState | null>(null);
  const [batches, setBatches] = useState<PublicBatch[]>([]);
  const [availableCourses, setAvailableCourses] = useState<string[]>([...COURSES_LIST]);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [parentName, setParentName] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [selectedCourses, setSelectedCourses] = useState<string[]>([]);
  const [qualificationOrSchool, setQualificationOrSchool] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState<{ loginId: string; message: string } | null>(null);

  useEffect(() => {
    apiFetch<{
      institute: InstituteSettings;
      liveRegistration: LiveRegistrationState;
      courses?: string[];
      batches: PublicBatch[];
    }>('/api/public/institute')
      .then((res) => {
        setInstitute(res.institute);
        setLiveReg(res.liveRegistration);
        setBatches(res.batches || []);
        if (Array.isArray(res.courses) && res.courses.length > 0) {
          setAvailableCourses(res.courses);
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  function toggleBatch(id: string) {
    setSelectedBatchIds((prev) =>
      prev.includes(id) ? prev.filter((b) => b !== id) : [...prev, id]
    );
  }

  function toggleCourse(course: string) {
    setSelectedCourses((prev) => {
      const next = prev.includes(course) ? prev.filter((c) => c !== course) : [...prev, course];
      setSelectedBatchIds((prevBatches) =>
        prevBatches.filter((bid) => {
          const b = batches.find((x) => x.id === bid);
          return b ? b.courses.some((c) => next.includes(c)) : false;
        })
      );
      return next;
    });
  }

  const matchingBatches =
    selectedCourses.length > 0
      ? batches.filter((b) => b.courses.some((c) => selectedCourses.includes(c)))
      : [];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (selectedBatchIds.length === 0 && selectedCourses.length === 0) {
      setError('Please select at least one batch or course you are currently enrolled in.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ loginId: string; message: string }>('/api/public/live-register', {
        method: 'POST',
        body: JSON.stringify({
          name,
          phone,
          email,
          parentName,
          parentPhone,
          batchIds: selectedBatchIds,
          courses: selectedCourses,
          qualificationOrSchool,
          address,
          notes,
        }),
      });
      setSubmitted(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration submission failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] px-4 py-8">
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 hover:text-gray-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Sign In
          </Link>
          <div className="flex items-center gap-3 text-xs">
            <Link to="/enquire" className="font-medium text-gray-600 hover:text-gray-900">
              Admission Enquiry
            </Link>
            <span className="text-gray-300">|</span>
            <span className="font-medium text-[var(--brand-primary)]">Student Live Registration</span>
          </div>
        </div>

        <Card>
          <div className="flex flex-col gap-3 border-b border-gray-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-lg font-semibold text-gray-900 sm:text-xl">
                {institute?.name || 'Laasya Innovations'} — Live Student Registration
              </h1>
              <p className="mt-0.5 text-xs text-gray-600">
                For currently studying coaching students to activate their portal account
              </p>
            </div>
            <div className="space-y-1 text-xs text-gray-600">
              <p className="flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-gray-400" />
                {institute?.phone || '+91 98856 46700'}
              </p>
              {liveReg?.isOpen && liveReg.expiresAt && (
                <p className="flex items-center gap-1.5 text-emerald-700">
                  <Clock className="h-3.5 w-3.5" />
                  Open ({liveReg.daysRemaining} days left · closes {formatDate(liveReg.expiresAt)})
                </p>
              )}
            </div>
          </div>

          {loading ? (
            <div className="py-12 text-center text-sm text-gray-500">Loading registration status...</div>
          ) : !liveReg?.isOpen ? (
            <div className="py-12 text-center">
              <Lock className="mx-auto h-9 w-9 text-gray-400" />
              <h2 className="mt-3 text-base font-semibold text-gray-900">
                Live Registration is Currently Closed
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-xs text-gray-600">
                The Admin has turned off self-registration or the 30-day window has ended. Please contact{' '}
                {institute?.name || 'Laasya Innovations'} ({institute?.phone || '+91 98856 46700'}) for login
                assistance.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Link to="/login">
                  <Button size="sm">Go to Sign In</Button>
                </Link>
                <Link to="/enquire">
                  <Button size="sm" variant="outline">
                    Admission Enquiry Form
                  </Button>
                </Link>
              </div>
            </div>
          ) : submitted ? (
            <div className="py-10 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-700" />
              <h2 className="mt-3 text-lg font-semibold text-gray-900">Registration Submitted</h2>
              <p className="mx-auto mt-2 max-w-lg text-sm text-gray-600">{submitted.message}</p>
              <div className="mx-auto mt-4 max-w-md rounded-md border border-gray-200 bg-gray-50 p-3 text-left text-xs text-gray-700">
                <p>
                  <span className="font-semibold">Student Login ID (after approval):</span>{' '}
                  <span className="font-mono">{submitted.loginId}</span>
                </p>
                <p className="mt-1">
                  <span className="font-semibold">Parent Login ID (after approval):</span>{' '}
                  <span className="font-mono">P{submitted.loginId}</span>
                </p>
                <p className="mt-1">
                  <span className="font-semibold">Initial Temporary Password (both):</span>{' '}
                  <span className="font-mono">{submitted.loginId.slice(-4)}</span> (last 4 digits of student
                  mobile number)
                </p>
                <p className="mt-1 text-gray-500">
                  Both student and parent will set their own personal password on first sign-in.
                </p>
              </div>
              <div className="mt-6 flex justify-center gap-3">
                <Link to="/login">
                  <Button size="sm">Go to Sign In</Button>
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-6 space-y-5">
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                <p className="font-semibold text-slate-900">How student &amp; parent logins work after Admin approval:</p>
                <p className="mt-0.5">
                  Student Login ID is your 10-digit mobile number (e.g. <span className="font-mono">9876543210</span>).
                  Parent Login ID is capital <span className="font-mono">P</span> + student mobile (e.g.{' '}
                  <span className="font-mono">P9876543210</span>). Temporary password for both is the{' '}
                  <span className="font-semibold">last 4 digits</span> of the student mobile, and both set their own
                  password on first login.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-gray-700">
                    Student Full Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Enter your full name"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700">
                    Student Mobile Number (10 digits — Login ID) <span className="text-red-600">*</span>
                  </label>
                  <input
                    required
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="e.g. 9876543210"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-gray-700">
                    Guardian / Parent Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    required
                    value={parentName}
                    onChange={(e) => setParentName(e.target.value)}
                    placeholder="Father / Mother / Guardian name"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700">
                    Guardian Mobile Number (10 digits) <span className="text-red-600">*</span>
                  </label>
                  <input
                    required
                    type="tel"
                    value={parentPhone}
                    onChange={(e) => setParentPhone(e.target.value)}
                    placeholder="Parent 10-digit mobile"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-gray-700">
                    Student Email (Optional — for OTP recovery)
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="student@example.com"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700">
                    School / College / Qualification
                  </label>
                  <input
                    value={qualificationOrSchool}
                    onChange={(e) => setQualificationOrSchool(e.target.value)}
                    placeholder="e.g. B.Tech CSE / Degree / Working"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-700">
                  1. Courses You Are Currently Enrolled In <span className="text-red-600">*</span>
                </label>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {availableCourses.map((course) => {
                    const active = selectedCourses.includes(course);
                    return (
                      <button
                        key={course}
                        type="button"
                        onClick={() => toggleCourse(course)}
                        className={`rounded-md border px-3 py-2 text-xs font-medium transition ${
                          active
                            ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                            : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                        }`}
                      >
                        {course}
                      </button>
                    );
                  })}
                </div>
              </div>

              {batches.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-gray-700">
                    2. Select Your Batch &amp; Timing
                  </label>
                  {selectedCourses.length === 0 ? (
                    <p className="mt-2 rounded-md border border-dashed border-gray-300 bg-gray-50 px-3 py-3 text-xs text-gray-500">
                      First select your enrolled course(s) above to view and choose matching batch timings.
                    </p>
                  ) : matchingBatches.length === 0 ? (
                    <div className="mt-2 space-y-2">
                      <p className="text-xs text-gray-500">
                        No dedicated batch matches that selection — choose your batch below:
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {batches.map((b) => {
                          const active = selectedBatchIds.includes(b.id);
                          return (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => toggleBatch(b.id)}
                              className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                                active
                                  ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-gray-900'
                                  : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                              }`}
                            >
                              <p className="font-semibold">
                                {b.code} — {b.name}
                              </p>
                              <p className="mt-0.5 text-[11px] text-gray-500">
                                {b.days} | {b.start_time} - {b.end_time}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      {matchingBatches.map((b) => {
                        const active = selectedBatchIds.includes(b.id);
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => toggleBatch(b.id)}
                            className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                              active
                                ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-gray-900'
                                : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                            }`}
                          >
                            <p className="font-semibold">
                              {b.code} — {b.name}
                            </p>
                            <p className="mt-0.5 text-[11px] text-gray-500">
                              {b.days} | {b.start_time} - {b.end_time} · {b.courses.join(', ')}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-gray-700">Address / Area</label>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Town / street / landmark"
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-700">Additional Notes (Optional)</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Any timing or roll number details for Admin verification"
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                />
              </div>

              {error && (
                <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-4">
                <p className="flex items-center gap-1.5 text-xs text-gray-500">
                  <MapPin className="h-3.5 w-3.5 text-gray-400" />
                  {institute?.address || 'Beside APSRTC Bus Stand Road, S.Mydukur'}
                </p>
                <Button type="submit" disabled={submitting}>
                  <UserCheck className="h-3.5 w-3.5" />
                  {submitting ? 'Submitting...' : 'Submit Live Registration'}
                </Button>
              </div>
            </form>
          )}
        </Card>
      </div>
    </div>
  );
}
