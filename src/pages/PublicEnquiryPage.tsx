import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, MapPin, Phone, Clock, ArrowLeft } from 'lucide-react';
import { apiFetch, COURSES_LIST, formatINR, type InstituteSettings } from '../lib/api';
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

export function PublicEnquiryPage() {
  const [institute, setInstitute] = useState<InstituteSettings | null>(null);
  const [batches, setBatches] = useState<PublicBatch[]>([]);
  const [availableCourses, setAvailableCourses] = useState<string[]>([...COURSES_LIST]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [selectedCourses, setSelectedCourses] = useState<string[]>(['Python']);
  const [preferredTiming, setPreferredTiming] = useState('Morning (9:00 AM - 10:30 AM)');
  const [source, setSource] = useState('Instagram Bio');
  const [demoDate, setDemoDate] = useState('');
  const [notes, setNotes] = useState('');
  const [submitted, setSubmitted] = useState<{ id: string; status: string } | null>(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    apiFetch<{ institute: InstituteSettings; courses?: string[]; batches: PublicBatch[] }>('/api/public/institute')
      .then((res) => {
        setInstitute(res.institute);
        setBatches(res.batches);
        if (Array.isArray(res.courses) && res.courses.length > 0) {
          setAvailableCourses(res.courses);
        }
        if (res.batches?.length > 0) {
          const first = res.batches[0];
          setPreferredTiming(`${first.name} (${first.days} | ${first.start_time} - ${first.end_time})`);
        }
      })
      .catch(() => {});
  }, []);

  function toggleCourse(course: string) {
    setSelectedCourses((prev) =>
      prev.includes(course) ? prev.filter((c) => c !== course) : [...prev, course]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (selectedCourses.length === 0) {
      setError('Please select at least one course.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ id: string; status: string }>('/api/public/enquire', {
        method: 'POST',
        body: JSON.stringify({
          name,
          phone,
          email,
          courses: selectedCourses,
          preferredTiming,
          source,
          demoDate: demoDate || null,
          notes,
        }),
      });
      setSubmitted(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] px-4 py-8">
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex items-center justify-between">
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 hover:text-gray-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Portal Sign In
          </Link>
          <span className="text-xs text-gray-500">Admissions & Demo Booking</span>
        </div>

        <Card>
          <div className="flex flex-col gap-4 border-b border-gray-200 pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="text-lg font-semibold text-gray-900 sm:text-xl">
                {institute?.name || 'Laasya Innovations'} — Course Enquiry
              </h1>
              <p className="text-xs text-gray-600">{institute?.tagline || 'Software Training Institute'}</p>
            </div>
            <div className="space-y-1 text-xs text-gray-600">
              <p className="flex items-center gap-1.5">
                <Phone className="h-3.5 w-3.5 text-gray-400" />
                {institute?.phone || '+91 98856 46700'}
              </p>
              <p className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-gray-400" />
                {institute?.hours || 'Mon - Sat: 9:00 AM - 7:00 PM'}
              </p>
            </div>
          </div>

          {submitted ? (
            <div className="py-10 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-700" />
              <h2 className="mt-3 text-lg font-semibold text-gray-900">
                Enquiry Recorded ({submitted.status})
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-sm text-gray-600">
                Thank you, {name}. Our admissions desk at {institute?.name || 'Laasya Innovations'} will contact you at{' '}
                {phone} with batch details and demo schedule.
              </p>
              <div className="mt-6 flex justify-center gap-3">
                <Button
                  variant="outline"
                  onClick={() => {
                    setSubmitted(null);
                    setName('');
                    setPhone('');
                    setEmail('');
                    setNotes('');
                  }}
                >
                  Submit Another Enquiry
                </Button>
                <Link to="/login">
                  <Button>Go to Portal</Button>
                </Link>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-5 space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-gray-700">Student / Applicant Name *</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Full name"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700">Mobile / WhatsApp Number *</label>
                  <input
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98XXX XXXXX"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-700">
                  Select Courses of Interest *
                </label>
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {availableCourses.map((course) => {
                    const active = selectedCourses.includes(course);
                    return (
                      <button
                        type="button"
                        key={course}
                        onClick={() => toggleCourse(course)}
                        className={`rounded-md border px-3 py-2 text-xs font-medium transition ${
                          active
                            ? 'border-[var(--brand-primary)] bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                            : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                        }`}
                      >
                        {course}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700">Preferred Batch Timing</label>
                  <select
                    value={preferredTiming}
                    onChange={(e) => setPreferredTiming(e.target.value)}
                    className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    {batches.length > 0 ? (
                      batches.map((b) => {
                        const label = `${b.name} (${b.days} | ${b.start_time} - ${b.end_time})`;
                        return (
                          <option key={b.id} value={label}>
                            {label}
                          </option>
                        );
                      })
                    ) : (
                      <>
                        <option>Morning (9:00 AM - 10:30 AM)</option>
                        <option>Late Morning (10:45 AM - 12:15 PM)</option>
                        <option>Afternoon (2:00 PM - 3:30 PM)</option>
                        <option>Evening (4:00 PM - 5:30 PM)</option>
                        <option>Late Evening (5:45 PM - 7:00 PM)</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700">Book a Demo Class (Optional)</label>
                  <input
                    type="date"
                    value={demoDate}
                    onChange={(e) => setDemoDate(e.target.value)}
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700">How did you find us?</label>
                  <select
                    value={source}
                    onChange={(e) => setSource(e.target.value)}
                    className="mt-1 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
                  >
                    <option>Instagram Bio</option>
                    <option>Google Business</option>
                    <option>Referral</option>
                    <option>Walk-in</option>
                  </select>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-gray-700">Email (Optional)</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700">Questions / Notes</label>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Background or specific batch query"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {error && (
                <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </p>
              )}

              <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
                {submitting ? 'Submitting...' : 'Submit Enquiry & Request Batch Details'}
              </Button>
            </form>
          )}
        </Card>

        {batches.length > 0 && (
          <Card className="mt-5">
            <h2 className="text-sm font-semibold text-gray-900">Active Batches & Timings</h2>
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              {batches.map((b) => (
                <div key={b.id} className="rounded-md border border-gray-200 bg-gray-50/70 p-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-gray-900">{b.name}</p>
                    <span className="font-medium text-gray-700 tabular-nums">{formatINR(b.monthly_fee)}/mo</span>
                  </div>
                  <p className="mt-1 text-gray-600">
                    {b.days} | {b.start_time} - {b.end_time} | {b.teacher_name || 'Faculty'}
                  </p>
                </div>
              ))}
            </div>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-gray-500">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              {institute?.address}
            </p>
          </Card>
        )}
      </div>
    </div>
  );
}
