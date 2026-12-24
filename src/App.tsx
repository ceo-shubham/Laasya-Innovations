import React, { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Lock } from 'lucide-react';
import {
  apiFetch,
  applyBrandTheme,
  setAuthToken,
  type InstituteSettings,
  type LinkedChild,
  type LiveRegistrationState,
  type User,
} from './lib/api';
import { AppShell } from './components/Shell';
import { Button, Card } from './components/UI';
import { LoginPage } from './pages/LoginPage';
import { PublicEnquiryPage } from './pages/PublicEnquiryPage';
import { LiveRegisterPage } from './pages/LiveRegisterPage';
import { OwnerDashboard } from './pages/owner/OwnerDashboard';
import { OwnerLiveRegistrations } from './pages/owner/OwnerLiveRegistrations';
import { OwnerAttendance } from './pages/owner/OwnerAttendance';
import { OwnerBatches } from './pages/owner/OwnerBatches';
import { OwnerStudents } from './pages/owner/OwnerStudents';
import { OwnerFees } from './pages/owner/OwnerFees';
import { OwnerTests } from './pages/owner/OwnerTests';
import {
  OwnerHomework,
  OwnerMaterials,
  OwnerNotices,
  OwnerTimetable,
} from './pages/owner/OwnerAcademics';
import { OwnerEnquiries } from './pages/owner/OwnerEnquiries';
import { OwnerReports } from './pages/owner/OwnerReports';
import { OwnerHolidays } from './pages/owner/OwnerOperations';
import { OwnerSettings, OwnerWhatsApp } from './pages/owner/OwnerSettings';
import { OwnerBilling } from './pages/owner/OwnerBilling';
import { StudentPortal } from './pages/portal/StudentPortal';
import { ParentPortal } from './pages/portal/ParentPortal';

function ForceNewPasswordScreen({
  user,
  instituteName,
  onCompleted,
  onLogout,
}: {
  user: User;
  instituteName: string;
  onCompleted: () => Promise<void>;
  onLogout: () => Promise<void>;
}) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (newPassword.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/auth/set-new-password', {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      await onCompleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8F9FA] px-4 py-8">
      <Card className="w-full max-w-md">
        <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
          <Lock className="h-4 w-4 text-[var(--brand-primary)]" />
          <span>Create Your New Password</span>
        </div>
        <p className="mt-1 text-xs text-gray-600">
          {instituteName} — Welcome, {user.name} (ID: {user.loginId}). Please set a new personal password before accessing your portal.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-gray-700">New Password</label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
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
              placeholder="Re-enter new password"
              className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[var(--brand-primary)] focus:outline-none"
            />
          </div>
          {error && (
            <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}
          <div className="flex items-center justify-between gap-2 pt-1">
            <Button type="button" variant="outline" onClick={onLogout}>
              Sign Out
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save New Password'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

function AppRoutes() {
  const [user, setUser] = useState<User | null>(null);
  const [linkedChildren, setLinkedChildren] = useState<LinkedChild[]>([]);
  const [selectedChildId, setSelectedChildId] = useState(
    () => localStorage.getItem('laasya_selected_child') || ''
  );

  const handleSelectChild = useCallback((id: string) => {
    setSelectedChildId(id);
    localStorage.setItem('laasya_selected_child', id);
  }, []);

  const [institute, setInstitute] = useState<InstituteSettings | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [liveRegistration, setLiveRegistration] = useState<LiveRegistrationState | null>(null);
  const [pendingFeeCount, setPendingFeeCount] = useState(0);
  const [pendingLiveRegCount, setPendingLiveRegCount] = useState(0);
  const [booting, setBooting] = useState(true);

  const loadInstitute = useCallback(async () => {
    try {
      const pub = await apiFetch<{
        institute: InstituteSettings;
        demoMode?: boolean;
        liveRegistration?: LiveRegistrationState;
      }>('/api/public/institute');
      setInstitute(pub.institute);
      setDemoMode(Boolean(pub.demoMode));
      setLiveRegistration(pub.liveRegistration || null);
      applyBrandTheme(pub.institute?.brand_color);
      document.title = pub.institute?.name || 'Laasya Innovations';
    } catch {
      // ignore
    }
  }, []);

  const refreshCounts = useCallback(async (role?: string) => {
    if (role !== 'owner') {
      setPendingFeeCount(0);
      setPendingLiveRegCount(0);
      return;
    }
    try {
      const dash = await apiFetch<{
        metrics: { pendingVerificationCount: number; pendingLiveRegistrationsCount?: number };
      }>('/api/manage/dashboard');
      setPendingFeeCount(dash.metrics.pendingVerificationCount);
      setPendingLiveRegCount(dash.metrics.pendingLiveRegistrationsCount || 0);
    } catch {
      setPendingFeeCount(0);
      setPendingLiveRegCount(0);
    }
  }, []);

  const loadAuth = useCallback(async () => {
    try {
      const me = await apiFetch<{ user: User | null; linkedChildren?: LinkedChild[] }>('/api/auth/me');
      setUser(me.user);
      const kids = me.linkedChildren || [];
      setLinkedChildren(kids);
      if (kids.length > 0) {
        setSelectedChildId((prev) => (kids.some((k) => k.id === prev) ? prev : kids[0].id));
      } else {
        setSelectedChildId('');
      }
      await refreshCounts(me.user?.role);
    } catch {
      setUser(null);
    } finally {
      setBooting(false);
    }
  }, [refreshCounts]);

  useEffect(() => {
    loadInstitute();
    loadAuth();
  }, [loadInstitute, loadAuth]);

  async function handleDemoSwitch(accountKey: 'owner' | 'student1' | 'student2' | 'parent1') {
    const res = await apiFetch<{ token?: string }>('/api/auth/demo-switch', {
      method: 'POST',
      body: JSON.stringify({ accountKey }),
    });
    if (res.token) setAuthToken(res.token);
    await loadAuth();
  }

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setAuthToken(null);
    setUser(null);
    setLinkedChildren([]);
    setSelectedChildId('');
  }

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8F9FA] text-sm text-gray-500">
        Loading Laasya Innovations...
      </div>
    );
  }

  const isStaff = user?.role === 'owner';

  return (
    <Routes>
      <Route path="/enquire" element={<PublicEnquiryPage />} />
      <Route path="/live-register" element={<LiveRegisterPage />} />

      <Route
        path="/login"
        element={
          <LoginPage
            institute={institute}
            demoMode={demoMode}
            liveRegistration={liveRegistration}
            onAuthenticated={loadAuth}
            onDemoSwitch={handleDemoSwitch}
          />
        }
      />

      {!user ? (
        <Route
          path="*"
          element={
            <LoginPage
              institute={institute}
              demoMode={demoMode}
              liveRegistration={liveRegistration}
              onAuthenticated={loadAuth}
              onDemoSwitch={handleDemoSwitch}
            />
          }
        />
      ) : user.mustChangePassword ? (
        <Route
          path="*"
          element={
            <ForceNewPasswordScreen
              user={user}
              instituteName={institute?.name || 'Laasya Innovations'}
              onCompleted={loadAuth}
              onLogout={handleLogout}
            />
          }
        />
      ) : isStaff ? (
        <Route
          path="*"
          element={
            <AppShell
              user={user}
              institute={institute}
              demoMode={demoMode}
              pendingFeeCount={pendingFeeCount}
              pendingLiveRegCount={pendingLiveRegCount}
              onDemoSwitch={handleDemoSwitch}
              onLogout={handleLogout}
            >
              <Routes>
                <Route path="/" element={<Navigate to="/manage" replace />} />
                <Route
                  path="/manage"
                  element={<OwnerDashboard onRefreshCounts={() => refreshCounts(user.role)} />}
                />
                <Route
                  path="/manage/"
                  element={<OwnerDashboard onRefreshCounts={() => refreshCounts(user.role)} />}
                />
                <Route
                  path="/manage/live-registrations"
                  element={<OwnerLiveRegistrations onRefreshCounts={() => refreshCounts(user.role)} />}
                />
                <Route path="/manage/attendance" element={<OwnerAttendance />} />
                <Route path="/manage/batches" element={<OwnerBatches />} />
                <Route path="/manage/students" element={<OwnerStudents />} />
                <Route
                  path="/manage/fees/*"
                  element={
                    <OwnerFees
                      institute={institute}
                      onRefreshCounts={() => refreshCounts(user.role)}
                    />
                  }
                />
                <Route path="/manage/tests" element={<OwnerTests />} />
                <Route path="/manage/homework" element={<OwnerHomework />} />
                <Route path="/manage/materials" element={<OwnerMaterials />} />
                <Route path="/manage/notices" element={<OwnerNotices />} />
                <Route path="/manage/timetable" element={<OwnerTimetable />} />
                <Route path="/manage/enquiries" element={<OwnerEnquiries />} />
                <Route path="/manage/reports" element={<OwnerReports />} />
                <Route path="/manage/holidays" element={<OwnerHolidays />} />
                <Route
                  path="/manage/settings"
                  element={<OwnerSettings onBrandingUpdated={loadInstitute} onAuthUpdated={loadAuth} />}
                />
                <Route path="/manage/billing" element={<OwnerBilling />} />
                <Route path="/demo/whatsapp" element={<OwnerWhatsApp />} />
                <Route path="*" element={<Navigate to="/manage" replace />} />
              </Routes>
            </AppShell>
          }
        />
      ) : (
        <Route
          path="*"
          element={
            <AppShell
              user={user}
              institute={institute}
              demoMode={demoMode}
              linkedChildren={linkedChildren}
              selectedChildId={selectedChildId}
              onSelectChild={handleSelectChild}
              onDemoSwitch={handleDemoSwitch}
              onLogout={handleLogout}
            >
              <Routes>
                <Route
                  path="/app/*"
                  element={
                    user.role === 'student' ? (
                      <StudentPortal demoMode={demoMode} />
                    ) : (
                      <ParentPortal selectedChildId={selectedChildId} />
                    )
                  }
                />
                <Route path="*" element={<Navigate to="/app" replace />} />
              </Routes>
            </AppShell>
          }
        />
      )}
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
