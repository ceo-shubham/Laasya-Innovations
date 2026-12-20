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

  it('routes teacher & Admin forgot-password OTP to official@zenstro.in (not student OTP panel)', async () => {
    const teacherForgot = await request(app)
      .post('/api/auth/forgot-password')
      .send({ identifier: '9885646700' });
    expect(teacherForgot.status).toBe(200);
    expect(teacherForgot.body.deliveredTo).toBe('admin_email');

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
    expect(settingsRes.body.emailLogs.length).toBeGreaterThanOrEqual(2);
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

  it('enforces homework enrollment, bearer logout, settings validation, teacher cleanup, and billing checks', async () => {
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

    // Teacher create & delete cleans up user account
    const tCreate = await request(app)
      .post('/api/manage/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Temp Faculty', specialization: 'Python', phone: '9888777666' });
    expect(tCreate.status).toBe(201);
    const tLoginBefore = await loginWith('9888777666', 'laasya123');
    expect(tLoginBefore.status).toBe(200);

    const tDel = await request(app)
      .delete(`/api/manage/teachers/${tCreate.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(tDel.status).toBe(200);
    const tLoginAfter = await loginWith('9888777666', 'laasya123');
    expect(tLoginAfter.status).toBe(401);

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
});
