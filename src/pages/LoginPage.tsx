import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Lock, MapPin, Phone, Clock, ShieldCheck, ArrowRight, KeyRound, UserCheck } from 'lucide-react';
import {
  apiFetch,
  COURSES_LIST,
  setAuthToken,
  type InstituteSettings,
  type LiveRegistrationState,
} from '../lib/api';
import { Button, Card, Modal } from '../components/UI';

export function LoginPage({
  institute,
  demoMode = false,
  liveRegistration = null,
  onAuthenticated,
  onDemoSwitch,
}: {
  institute: InstituteSettings | null;
  demoMode?: boolean;
  liveRegistration?: LiveRegistrationState | null;
  onAuthenticated: () => Promise<void>;
  onDemoSwitch: (accountKey: 'owner' | 'student1' | 'student2' | 'parent1') => Promise<void>;
}) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Forgot Password Modal
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotId, setForgotId] = useState('');
  const [forgotStep, setForgotStep] = useState<'request' | 'verify'>('request');
  const [forgotMsg, setForgotMsg] = useState('');
  const [forgotErr, setForgotErr] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);

  const navigate = useNavigate();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token?: string; user: { role: string } }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      if (res.token) setAuthToken(res.token);
      await onAuthenticated();
      navigate(res.user.role === 'owner' ? '/manage' : '/app');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleQuickAccess(key: 'owner' | 'student1' | 'student2' | 'parent1') {
    setError('');
    setLoading(true);
    try {
      await onDemoSwitch(key);
      navigate(key === 'owner' ? '/manage' : '/app');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Access failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setForgotErr('');
    setForgotMsg('');
    setForgotBusy(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ identifier: forgotId }),
      });
      setForgotMsg(res.message);
      setForgotStep('verify');
    } catch (err) {
      setForgotErr(err instanceof Error ? err.message : 'Could not request OTP');
    } finally {
      setForgotBusy(false);
    }
  }

  async function handleResetWithOtp(e: React.FormEvent) {
    e.preventDefault();
    setForgotErr('');
    if (newPassword !== confirmPassword) {
      setForgotErr('Passwords do not match.');
      return;
    }
    setForgotBusy(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-with-otp', {
        method: 'POST',
        body: JSON.stringify({ identifier: forgotId, otp, newPassword }),
      });
      setForgotOpen(false);
      setIdentifier(forgotId);
      setPassword('');
      setError('');
      alert(res.message);
    } catch (err) {
      setForgotErr(err instanceof Error ? err.message : 'Invalid or expired OTP');
    } finally {
      setForgotBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] px-4 py-8 sm:py-12">
      <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-12">
        {/* Left: Institute Information */}
        <div className="flex flex-col justify-between rounded-xl border border-gray-200 bg-white p-6 sm:p-8 lg:col-span-7">
          <div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-gray-900 sm:text-2xl">
                {institute?.name || 'Laasya Innovations'}
              </h1>
              <p className="text-sm text-gray-600">{institute?.tagline || 'Software Training Institute'}</p>
            </div>

            <div className="mt-6 space-y-2.5 border-t border-gray-100 pt-5 text-sm text-gray-700">
              <p className="flex items-start gap-2.5">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
                <span>
                  {institute?.address ||
                    'Beside APSRTC Bus Stand Road, Kadapa, S.Mydukur, Andhra Pradesh 516172'}
                </span>
              </p>
              <p className="flex items-center gap-2.5">
                <Phone className="h-4 w-4 shrink-0 text-gray-400" />
                <span>{institute?.phone || '+91 98856 46700'}</span>
              </p>
              <p className="flex items-center gap-2.5">
                <Clock className="h-4 w-4 shrink-0 text-gray-400" />
                <span>{institute?.hours || 'Mon - Sat: 9:00 AM - 7:00 PM | Sun: Closed'}</span>
              </p>
            </div>

            <div className="mt-6">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Training Programs Offered
              </h2>
              <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {COURSES_LIST.map((course) => (
                  <div
                    key={course}
                    className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-center text-xs font-medium text-gray-800"
                  >
                    {course}
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-6 rounded-lg border border-gray-200 bg-gray-50/70 p-4">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-primary)]" />
                <div className="text-xs text-gray-600">
                  <p className="font-semibold text-gray-800">Role-Isolated Portal Architecture</p>
                  <p className="mt-0.5">
                    Every student signs in with their registered mobile number. Peer student profiles are
                    strictly hidden across student and parent accounts.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-4 text-xs text-gray-500">
            <span>New enquiry or existing coaching student?</span>
            <div className="flex flex-wrap items-center gap-4">
              {liveRegistration?.isOpen && (
                <Link
                  to="/live-register"
                  className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  Live Registration ({liveRegistration.daysRemaining}d left)
                </Link>
              )}
              <Link
                to="/enquire"
                className="inline-flex items-center gap-1 font-medium text-[var(--brand-primary)] hover:underline"
              >
                Admissions Enquiry Form
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>

        {/* Right: Sign In, Live Registration & Forgot Password */}
        <Card className="lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
              <Lock className="h-4 w-4 text-gray-500" />
              <span>Sign In</span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              {liveRegistration?.isOpen && (
                <Link
                  to="/live-register"
                  className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 hover:bg-emerald-100"
                >
                  Live Registration
                </Link>
              )}
              <Link
                to="/enquire"
                className="rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-100"
              >
                Enquiry
              </Link>
            </div>
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Enter your Login ID (Student mobile, Parent ID <span className="font-mono">P</span> + mobile, or{' '}
            <span className="font-mono">Admin</span>).
          </p>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-gray-700">Login ID</label>
              <input
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="9876543210, P9876543210, or Admin"
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium text-gray-700">Password</label>
                <button
                  type="button"
                  onClick={() => {
                    setForgotId(identifier);
                    setForgotStep('request');
                    setForgotMsg('');
                    setForgotErr('');
                    setOtp('');
                    setNewPassword('');
                    setConfirmPassword('');
                    setForgotOpen(true);
                  }}
                  className="text-xs font-medium text-[var(--brand-primary)] hover:underline"
                >
                  Forgot password?
                </button>
              </div>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
              />
            </div>
            {error && (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </p>
            )}
            <Button type="submit" disabled={loading} className="w-full">
              {loading ? 'Signing in...' : 'Sign In'}
            </Button>
          </form>

          {demoMode && (
            <div className="mt-6 border-t border-gray-200 pt-5">
              <p className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                Testing Accounts (Admin + 2 Students + Parent)
              </p>
              <div className="mt-3 grid gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleQuickAccess('owner')}
                  className="flex items-center justify-between rounded-md border border-gray-200 bg-white px-3 py-2 text-left text-xs hover:bg-gray-50"
                >
                  <div>
                    <p className="font-semibold text-gray-900">Admin (ID: Admin / admin123)</p>
                    <p className="text-gray-500">Full management &amp; instructor access</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-gray-400" />
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleQuickAccess('student1')}
                  className="flex items-center justify-between rounded-md border border-gray-200 bg-white px-3 py-2 text-left text-xs hover:bg-gray-50"
                >
                  <div>
                    <p className="font-semibold text-gray-900">Student 1: Aarav Reddy (9000111201)</p>
                    <p className="text-gray-500">Email added · Python &amp; Data Analytics</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-gray-400" />
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleQuickAccess('student2')}
                  className="flex items-center justify-between rounded-md border border-gray-200 bg-white px-3 py-2 text-left text-xs hover:bg-gray-50"
                >
                  <div>
                    <p className="font-semibold text-gray-900">Student 2: Ananya Sharma (9000111203)</p>
                    <p className="text-gray-500">No email · OTP goes to Admin panel</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-gray-400" />
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleQuickAccess('parent1')}
                  className="flex items-center justify-between rounded-md border border-gray-200 bg-white px-3 py-2 text-left text-xs hover:bg-gray-50"
                >
                  <div>
                    <p className="font-semibold text-gray-900">Parent: Srinivas Reddy (9848041101)</p>
                    <p className="text-gray-500">Linked to Aarav Reddy</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-gray-400" />
                </button>
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Forgot Password Modal */}
      <Modal
        open={forgotOpen}
        onClose={() => setForgotOpen(false)}
        title="Forgot Password — OTP Recovery"
        subtitle="For students and Admin."
      >
        {forgotStep === 'request' ? (
          <form onSubmit={handleRequestOtp} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-gray-700">
                Enter Login ID (Mobile Number or Admin)
              </label>
              <input
                required
                value={forgotId}
                onChange={(e) => setForgotId(e.target.value)}
                placeholder="e.g. 9000111203 or Admin"
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <p className="text-xs text-gray-500">
              Students without an email receive their OTP in the Admin notification panel. Students with an
              email receive the OTP by email and Admin notification. Admin OTPs are sent to the Admin email.
            </p>
            {forgotErr && (
              <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {forgotErr}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setForgotOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={forgotBusy}>
                <KeyRound className="h-3.5 w-3.5" />
                {forgotBusy ? 'Sending OTP...' : 'Request OTP'}
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleResetWithOtp} className="space-y-4">
            {forgotMsg && (
              <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900">
                {forgotMsg}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-gray-700">6-Digit OTP</label>
              <input
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                placeholder="Enter 6-digit OTP"
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-sm tracking-widest"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">New Password (min 6 characters)</label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700">Confirm New Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            {forgotErr && (
              <p className="rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {forgotErr}
              </p>
            )}
            <div className="flex justify-between gap-2">
              <Button type="button" variant="outline" onClick={() => setForgotStep('request')}>
                Back
              </Button>
              <Button type="submit" disabled={forgotBusy}>
                {forgotBusy ? 'Updating...' : 'Reset Password'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
