import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { openDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';

describe('Laasya Innovations Portal: Auth, Password Lifecycle, OTP & Isolation', () => {
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    const db = openDatabase(':memory:');
    app = createApp(db);
  });

  async function loginWith(identifier: string, password: string) {
    const res = await request(app).post('/api/auth/login').send({ identifier, password });
    return res;
  }

  it('seeds Admin/admin123 and strictly 2 students for testing', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('owner');

    const studentsRes = await request(app)
      .get('/api/manage/students')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(studentsRes.status).toBe(200);
    expect(studentsRes.body.students).toHaveLength(2);
    expect(studentsRes.body.students.map((s: { loginId: string }) => s.loginId)).toEqual([
      '9000111201',
      '9000111203',
    ]);
  });

  it('forces new student to set password on first login and supports teacher reset permission', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;

    // Create new student with mobile number as Login ID and initial password
    const createRes = await request(app)
      .post('/api/manage/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Vikram Rao',
        phone: '+91 98765 43210',
        email: '',
        initialPassword: 'InitPass99',
        parentName: 'Mohan Rao',
        parentPhone: '+91 98765 00001',
        batchIds: ['b1'],
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.loginId).toBe('9876543210');

    // First login with mobile ID & assigned password -> mustChangePassword = true
    const firstLogin = await loginWith('9876543210', 'InitPass99');
    expect(firstLogin.status).toBe(200);
    expect(firstLogin.body.user.mustChangePassword).toBe(true);

    // Student sets own new password
    const setRes = await request(app)
      .post('/api/auth/set-new-password')
      .set('Authorization', `Bearer ${firstLogin.body.token}`)
      .send({ newPassword: 'MySecret2026' });
    expect(setRes.status).toBe(200);

    // Next login with new password has mustChangePassword = false
    const secondLogin = await loginWith('9876543210', 'MySecret2026');
    expect(secondLogin.status).toBe(200);
    expect(secondLogin.body.user.mustChangePassword).toBe(false);

    // Teacher/Admin resets password -> student gets permission to set a new password on next login
    const resetRes = await request(app)
      .post(`/api/manage/students/${createRes.body.id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tempPassword: 'TempReset12', requireChange: true });
    expect(resetRes.status).toBe(200);

    const afterResetLogin = await loginWith('9876543210', 'TempReset12');
    expect(afterResetLogin.status).toBe(200);
    expect(afterResetLogin.body.user.mustChangePassword).toBe(true);
  });

  it('routes student forgot-password OTP to Admin panel when no email, and allows Admin to add email', async () => {
    // Ananya Sharma (9000111203) has NO email initially
    const forgotRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ identifier: '9000111203' });
    expect(forgotRes.status).toBe(200);
    expect(forgotRes.body.deliveredTo).toBe('admin_panel');

    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;

    // OTP visible in Admin notifications AND beside student info
    const notifRes = await request(app)
      .get('/api/manage/notifications')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.studentOtps).toHaveLength(1);
    const otpCode = notifRes.body.studentOtps[0].otpCode as string;
    expect(notifRes.body.studentOtps[0].studentName).toBe('Ananya Sharma');

    const studentsRes = await request(app)
      .get('/api/manage/students')
      .set('Authorization', `Bearer ${adminToken}`);
    const ananya = studentsRes.body.students.find((s: { loginId: string }) => s.loginId === '9000111203');
    expect(ananya.activeOtp.otpCode).toBe(otpCode);

    // Reset password using that OTP
    const resetOtpRes = await request(app)
      .post('/api/auth/reset-with-otp')
      .send({ identifier: '9000111203', otp: otpCode, newPassword: 'AnanyaNewPass' });
    expect(resetOtpRes.status).toBe(200);

    const newLogin = await loginWith('9000111203', 'AnanyaNewPass');
    expect(newLogin.status).toBe(200);

    // Admin adds email ID to Ananya's profile -> future OTP goes to student email + Admin
    const editRes = await request(app)
      .put(`/api/manage/students/${ananya.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: ananya.name,
        phone: ananya.phone,
        email: 'ananya.sharma@example.com',
        parentName: ananya.parent_name,
        parentPhone: ananya.parent_phone,
        parentEmail: '',
        status: 'Active',
      });
    expect(editRes.status).toBe(200);

    const forgotWithEmail = await request(app)
      .post('/api/auth/forgot-password')
      .send({ identifier: '9000111203' });
    expect(forgotWithEmail.status).toBe(200);
    expect(forgotWithEmail.body.deliveredTo).toBe('student_email_and_admin');
  });

  it('routes Admin forgot-password OTP to official@zenstro.in (not student OTP panel)', async () => {
    const adminForgot = await request(app)
      .post('/api/auth/forgot-password')
      .send({ identifier: 'Admin' });
    expect(adminForgot.status).toBe(200);
    expect(adminForgot.body.deliveredTo).toBe('admin_email');

    const adminLogin = await loginWith('Admin', 'admin123');
    const settingsRes = await request(app)
      .get('/api/manage/settings')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(settingsRes.body.settings.admin_email).toBe('official@zenstro.in');
    expect(settingsRes.body.emailLogs.length).toBeGreaterThanOrEqual(1);
    expect(settingsRes.body.emailLogs[0].recipient_email).toBe('official@zenstro.in');
  });

  it('maintains strict student profile isolation and QR geofence rules', async () => {
    const s1Login = await loginWith('9000111201', 'laasya123');
    const s1Token = s1Login.body.token as string;

    const ownerEndpoint = await request(app)
      .get('/api/manage/students')
      .set('Authorization', `Bearer ${s1Token}`);
    expect(ownerEndpoint.status).toBe(403);

    const otherStu = await request(app)
      .get('/api/student/profile/s2')
      .set('Authorization', `Bearer ${s1Token}`);
    expect(otherStu.status).toBe(403);

    const home = await request(app)
      .get('/api/student/home')
      .set('Authorization', `Bearer ${s1Token}`);
    expect(home.status).toBe(200);
    expect(JSON.stringify(home.body)).not.toContain('Ananya Sharma');
  });

  it('redirects self profile to /api/student/home and exposes global notes/notices for 0-batch students', async () => {
    const s1Login = await loginWith('9000111201', 'laasya123');
    const redirectRes = await request(app)
      .get('/api/student/profile/s1')
      .set('Authorization', `Bearer ${s1Login.body.token}`);
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.location).toBe('/api/student/home');

    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;
    const noteRes = await request(app)
      .post('/api/manage/materials')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ course: 'Python', title: 'Global Guide', summary: 'All', content: 'print(1)' });
    expect(noteRes.status).toBe(201);

    const noBatchStu = await request(app)
      .post('/api/manage/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Zero Batch Student',
        phone: '9000222333',
        parentName: 'Zero Parent',
        parentPhone: '9000222334',
        batchIds: [],
      });
    expect(noBatchStu.status).toBe(201);

    const stuLogin = await loginWith('9000222333', 'laasya123');
    // First login forces password change before portal access
    const blockedBeforeChange = await request(app)
      .get('/api/student/home')
      .set('Authorization', `Bearer ${stuLogin.body.token}`);
    expect(blockedBeforeChange.status).toBe(403);
    expect(blockedBeforeChange.body.mustChangePassword).toBe(true);

    const setNewPass = await request(app)
      .post('/api/auth/set-new-password')
      .set('Authorization', `Bearer ${stuLogin.body.token}`)
      .send({ newPassword: 'ZeroBatchNew99' });
    expect(setNewPass.status).toBe(200);

    const homeRes = await request(app)
      .get('/api/student/home')
      .set('Authorization', `Bearer ${stuLogin.body.token}`);
    expect(homeRes.status).toBe(200);
    expect(homeRes.body.notes.some((n: { title: string }) => n.title === 'Global Guide')).toBe(true);
    expect(homeRes.body.notices.length).toBeGreaterThanOrEqual(1);
  });

  it('prevents roll number collisions, duplicate loginId updates, and handles enquiry conversion', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;

    const dupUpdate = await request(app)
      .put('/api/manage/students/s2')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Ananya Sharma',
        phone: '9000111201',
        parentName: 'Lakshmi Sharma',
        parentPhone: '+91 98480 41102',
      });
    expect(dupUpdate.status).toBe(409);

    const enqRes = await request(app)
      .post('/api/manage/enquiries')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Ravi Lead', phone: '9111222333', courses: ['Python'] });
    expect(enqRes.status).toBe(201);

    const badStatus = await request(app)
      .put(`/api/manage/enquiries/${enqRes.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'InvalidStatus' });
    expect(badStatus.status).toBe(400);

    const badBatchConvert = await request(app)
      .post(`/api/manage/enquiries/${enqRes.body.id}/convert`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batchId: 'does-not-exist' });
    expect(badBatchConvert.status).toBe(400);

    const convertRes = await request(app)
      .post(`/api/manage/enquiries/${enqRes.body.id}/convert`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batchId: 'b3' });
    expect(convertRes.status).toBe(200);
    expect(convertRes.body.loginId).toBe('9111222333');
    expect(convertRes.body.rollNo).toBe(`LI-${new Date().getFullYear()}-003`);

    const convertedLogin = await loginWith('9111222333', 'laasya123');
    expect(convertedLogin.status).toBe(200);
    expect(convertedLogin.body.user.mustChangePassword).toBe(true);
  });

  it('enforces fee state guards, positive amounts, test publish guard, and marks bounds', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;

    const badFee = await request(app)
      .post('/api/manage/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: 's1', batchId: 'b3', amount: -100 });
    expect(badFee.status).toBe(400);

    const missingStuFee = await request(app)
      .post('/api/manage/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: 'missing', batchId: 'b3', amount: 1000 });
    expect(missingStuFee.status).toBe(404);

    // inv3 is already paid
    const reverify = await request(app)
      .post('/api/manage/fees/inv3/verify')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reverify.status).toBe(409);

    const rejectPaid = await request(app)
      .post('/api/manage/fees/inv3/reject')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(rejectPaid.status).toBe(409);

    const parentLogin = await loginWith('9848041101', 'laasya123');
    const payPaid = await request(app)
      .post('/api/parent/fees/inv3/pay-upi')
      .set('Authorization', `Bearer ${parentLogin.body.token}`)
      .send({ utr: 'UTR123456' });
    expect(payPaid.status).toBe(409);

    // tst6 is already published
    const republish = await request(app)
      .post('/api/manage/tests/tst6/publish')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(republish.status).toBe(409);

    // Out-of-range marks on draft test tst9 (max 50)
    const badMarks = await request(app)
      .put('/api/manage/tests/tst9/marks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ entries: [{ studentId: 's1', marks: 99, absent: false }] });
    expect(badMarks.status).toBe(400);

    const badTest = await request(app)
      .put('/api/manage/tests/missing/marks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ entries: [] });
    expect(badTest.status).toBe(404);
  });

  it('enforces homework enrollment, bearer logout, settings validation, Admin-only manage access, and billing checks', async () => {
    const s1Login = await loginWith('9000111201', 'laasya123');
    const s1Token = s1Login.body.token as string;

    // s1 is enrolled in b3 & b4; hw2 belongs to b1
    const otherBatchHw = await request(app)
      .post('/api/student/homework/hw2/submit')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ note: 'nope' });
    expect(otherBatchHw.status).toBe(403);

    const missingHw = await request(app)
      .post('/api/student/homework/does-not-exist/submit')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ note: 'nope' });
    expect(missingHw.status).toBe(404);

    // Bearer logout revokes session token
    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;

    const badSettings = await request(app)
      .put('/api/manage/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ campus_lat: 999 });
    expect(badSettings.status).toBe(400);

    const badBilling = await request(app)
      .post('/api/manage/billing/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planName: 'Growth', billingCycle: 'weekly', amount: 100 });
    expect(badBilling.status).toBe(400);

    // Separate multi-teacher creation & demo-switch are removed; /api/manage/* is Admin-only
    const tCreate = await request(app)
      .post('/api/manage/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Temp Faculty', specialization: 'Python', phone: '9888777666' });
    expect(tCreate.status).toBe(404);

    const teacherSwitch = await request(app)
      .post('/api/auth/demo-switch')
      .send({ accountKey: 'owner' });
    expect(teacherSwitch.status).toBe(403);

    const studentManageRes = await request(app)
      .get('/api/manage/students')
      .set('Authorization', `Bearer ${s1Token}`);
    expect(studentManageRes.status).toBe(403);

    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(logoutRes.status).toBe(200);

    const afterLogout = await request(app)
      .get('/api/manage/students')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(afterLogout.status).toBe(401);
  });

  it('supports malformed hashes safely and blocks unauthorized file proxy access', async () => {
    const { hashPassword, verifyPassword } = await import('../server/db.js');
    const hashed = hashPassword('Secret!123');
    expect(hashed.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('Secret!123', hashed)).toBe(true);
    expect(verifyPassword('wrong', hashed)).toBe(false);
    expect(verifyPassword('anything', 'malformed-short-hash')).toBe(false);

    // Set B2 dummy env vars briefly to test /api/files authorization & traversal rejection
    const origKey = process.env.B2_KEY_ID;
    const origApp = process.env.B2_APPLICATION_KEY;
    process.env.B2_KEY_ID = 'test-key';
    process.env.B2_APPLICATION_KEY = 'test-app-key';
    try {
      const s1Login = await loginWith('9000111201', 'laasya123');
      const s1Token = s1Login.body.token as string;
      const backupRes = await request(app)
        .get('/api/files/backups/snapshot_2026.json')
        .set('Authorization', `Bearer ${s1Token}`);
      expect(backupRes.status).toBe(403);

      const traversalRes = await request(app)
        .get('/api/files/materials/%2e%2e/backups/snapshot_2026.json')
        .set('Authorization', `Bearer ${s1Token}`);
      expect([400, 403]).toContain(traversalRes.status);
    } finally {
      if (origKey === undefined) delete process.env.B2_KEY_ID;
      else process.env.B2_KEY_ID = origKey;
      if (origApp === undefined) delete process.env.B2_APPLICATION_KEY;
      else process.env.B2_APPLICATION_KEY = origApp;
    }
  });

  it('passes penetration-testing controls: headers, QR GPS enforcement, SVG XSS, OTP lockout, login rate limit, and Admin password change', async () => {
    const pub = await request(app).get('/api/public/institute');
    expect(pub.status).toBe(200);
    expect(pub.body.demoMode).toBe(false);
    expect(pub.headers['x-content-type-options']).toBe('nosniff');
    expect(pub.headers['x-frame-options']).toBe('DENY');
    expect(pub.headers['cache-control']).toBe('no-store');

    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;

    // SVG logo XSS rejected
    const svgLogo = await request(app)
      .put('/api/manage/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ logo_data_url: 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+' });
    expect(svgLogo.status).toBe(400);

    // QR scan in production requires real GPS and blocks simulated inside_campus
    const qrStart = await request(app)
      .post('/api/manage/attendance/qr/start')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batchId: 'b3' });
    expect(qrStart.status).toBe(201);
    const sessionCode = qrStart.body.sessionCode as string;

    const s1Login = await loginWith('9000111201', 'laasya123');
    const s1Token = s1Login.body.token as string;

    const simInside = await request(app)
      .post('/api/student/scan')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ sessionCode, mode: 'inside_campus' });
    expect(simInside.status).toBe(403);

    const noCoords = await request(app)
      .post('/api/student/scan')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ sessionCode });
    expect(noCoords.status).toBe(400);

    const farGps = await request(app)
      .post('/api/student/scan')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ sessionCode, lat: 14.9, lng: 78.9 });
    expect(farGps.status).toBe(403);
    expect(farGps.body.rejected).toBe(true);

    const nearGps = await request(app)
      .post('/api/student/scan')
      .set('Authorization', `Bearer ${s1Token}`)
      .send({ sessionCode, lat: 14.7246, lng: 78.7323 });
    expect(nearGps.status).toBe(200);
    expect(nearGps.body.accepted).toBe(true);

    // OTP brute-force lockout after 5 wrong guesses
    await request(app).post('/api/auth/forgot-password').send({ identifier: '9000111203' });
    for (let i = 0; i < 4; i++) {
      const badOtp = await request(app)
        .post('/api/auth/reset-with-otp')
        .send({ identifier: '9000111203', otp: '000000', newPassword: 'ValidPass123' });
      expect(badOtp.status).toBe(400);
    }
    const lockoutOtp = await request(app)
      .post('/api/auth/reset-with-otp')
      .send({ identifier: '9000111203', otp: '000000', newPassword: 'ValidPass123' });
    expect(lockoutOtp.status).toBe(429);

    // Login rate limiting after 12 bad attempts
    for (let i = 0; i < 12; i++) {
      const failLogin = await loginWith('9000111201', `wrong-${i}`);
      expect(failLogin.status).toBe(401);
    }
    const rateLimited = await loginWith('9000111201', 'laasya123');
    expect(rateLimited.status).toBe(429);

    // Admin password update revokes old sessions
    const adminSecondLogin = await loginWith('Admin', 'admin123');
    const changePass = await request(app)
      .post('/api/manage/change-password')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ currentPassword: 'admin123', newPassword: 'StrongAdmin#2026' });
    expect(changePass.status).toBe(200);
    const revokedOld = await request(app)
      .get('/api/manage/students')
      .set('Authorization', `Bearer ${adminSecondLogin.body.token}`);
    expect(revokedOld.status).toBe(401);
  });

  it('supports 30-day Live Registration ON/OFF toggle, Admin notifications, delete fake, and approve with last-4-digits password', async () => {
    const pubOpen = await request(app).get('/api/public/institute');
    expect(pubOpen.status).toBe(200);
    expect(pubOpen.body.liveRegistration.isOpen).toBe(true);
    expect(pubOpen.body.liveRegistration.daysRemaining).toBeGreaterThanOrEqual(29);

    // Genuine student registers self
    const regGenuine = await request(app).post('/api/public/live-register').send({
      name: 'Kiranmai Devi',
      phone: '9911223344',
      email: '',
      parentName: 'Ramesh Babu',
      parentPhone: '9911223300',
      batchIds: ['b3'],
      courses: ['Python', 'MySQL'],
      qualificationOrSchool: 'B.Sc Computers',
      address: 'Mydukur',
    });
    expect(regGenuine.status).toBe(201);

    // Fake registration submitted
    const regFake = await request(app).post('/api/public/live-register').send({
      name: 'Fake Entry',
      phone: '9988776655',
      parentName: 'Fake Parent',
      parentPhone: '9988776600',
      courses: ['MS Office'],
    });
    expect(regFake.status).toBe(201);

    // Duplicate mobile rejected
    const dupReg = await request(app).post('/api/public/live-register').send({
      name: 'Kiranmai Duplicate',
      phone: '9911223344',
      parentName: 'Ramesh Babu',
      parentPhone: '9911223300',
      courses: ['Python'],
    });
    expect(dupReg.status).toBe(409);

    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;

    // Notifications + dashboard reflect pending live registrations
    const notifRes = await request(app)
      .get('/api/manage/notifications')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.pendingLiveRegistrationsCount).toBe(2);

    // Admin turns Live Registration OFF -> public registration blocked
    const turnOff = await request(app)
      .post('/api/manage/live-registrations/toggle')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: false });
    expect(turnOff.status).toBe(200);
    expect(turnOff.body.liveRegistration.isOpen).toBe(false);

    const closedPost = await request(app).post('/api/public/live-register').send({
      name: 'Late Student',
      phone: '9123456789',
      parentName: 'Parent',
      parentPhone: '9123456780',
      courses: ['Python'],
    });
    expect(closedPost.status).toBe(403);

    // Admin turns Live Registration ON again
    const turnOn = await request(app)
      .post('/api/manage/live-registrations/toggle')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true, resetWindow30Days: true });
    expect(turnOn.status).toBe(200);
    expect(turnOn.body.liveRegistration.isOpen).toBe(true);

    // Admin deletes fake entry
    const delFake = await request(app)
      .delete(`/api/manage/live-registrations/${regFake.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delFake.status).toBe(200);

    // Admin approves genuine entry -> ID is mobile, temp password is last 4 digits ('3344'), mustChangePassword = true
    const approveRes = await request(app)
      .post(`/api/manage/live-registrations/${regGenuine.body.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.loginId).toBe('9911223344');
    expect(approveRes.body.tempPassword).toBe('3344');

    const stuFirstLogin = await loginWith('9911223344', '3344');
    expect(stuFirstLogin.status).toBe(200);
    expect(stuFirstLogin.body.user.mustChangePassword).toBe(true);

    // Forced password change before accessing portal
    const blockedPortal = await request(app)
      .get('/api/student/home')
      .set('Authorization', `Bearer ${stuFirstLogin.body.token}`);
    expect(blockedPortal.status).toBe(403);

    const setStuPass = await request(app)
      .post('/api/auth/set-new-password')
      .set('Authorization', `Bearer ${stuFirstLogin.body.token}`)
      .send({ newPassword: 'Kiranmai@2026' });
    expect(setStuPass.status).toBe(200);

    const allowedPortal = await request(app)
      .get('/api/student/home')
      .set('Authorization', `Bearer ${stuFirstLogin.body.token}`);
    expect(allowedPortal.status).toBe(200);
    expect(allowedPortal.body.profile.name).toBe('Kiranmai Devi');
  });
});
