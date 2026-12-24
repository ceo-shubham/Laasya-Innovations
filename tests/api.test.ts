import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { openDatabase } from '../server/db.js';
import { createApp } from '../server/app.js';
import { buildSafeSnapshot } from '../server/helpers.js';

describe('Laasya Innovations Portal: Production Seed, Auth, Security & Live Registration', () => {
  let db: ReturnType<typeof openDatabase>;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    db = openDatabase(':memory:');
    app = createApp(db);
  });

  async function loginWith(identifier: string, password: string) {
    return request(app).post('/api/auth/login').send({ identifier, password });
  }

  async function createStudentAndActivate(
    adminToken: string,
    opts: { name: string; phone: string; email?: string; parentName?: string; parentPhone?: string; batchIds?: string[]; initialPassword?: string }
  ) {
    const createRes = await request(app)
      .post('/api/manage/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: opts.name,
        phone: opts.phone,
        email: opts.email ?? '',
        initialPassword: opts.initialPassword ?? '',
        parentName: opts.parentName ?? `${opts.name} Parent`,
        parentPhone: opts.parentPhone ?? '9848000001',
        batchIds: opts.batchIds ?? ['b3'],
        generateInvoice: false,
      });
    expect(createRes.status).toBe(201);
    const loginId = createRes.body.loginId as string;
    const tempPass = createRes.body.tempPassword as string;
    const stuLogin = await loginWith(loginId, tempPass);
    expect(stuLogin.status).toBe(200);
    expect(stuLogin.body.user.mustChangePassword).toBe(true);
    await request(app)
      .post('/api/auth/set-new-password')
      .set('Authorization', `Bearer ${stuLogin.body.token}`)
      .send({ newPassword: `Pass@${loginId.slice(-4)}` });
    return {
      studentId: createRes.body.id as string,
      loginId,
      parentLoginId: createRes.body.parentLoginId as string,
      studentToken: stuLogin.body.token as string,
    };
  }

  it('starts clean with 0 pre-seeded students/parents and only Admin/admin123', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('owner');

    const studentsRes = await request(app)
      .get('/api/manage/students')
      .set('Authorization', `Bearer ${adminLogin.body.token}`);
    expect(studentsRes.status).toBe(200);
    expect(studentsRes.body.students).toHaveLength(0);

    const userCount = db.prepare(`SELECT COUNT(*) as cnt FROM users`).get() as { cnt: number };
    expect(userCount.cnt).toBe(1);
  });

  it('creates student (ID=mobile, pass=last 4) & parent (ID=P+mobile, pass=last 4) and enforces first-login password change + reset', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;

    const createRes = await request(app)
      .post('/api/manage/students')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Vikram Rao',
        phone: '+91 98765 43210',
        email: '',
        parentName: 'Mohan Rao',
        parentPhone: '+91 98765 00001',
        batchIds: ['b1'],
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.loginId).toBe('9876543210');
    expect(createRes.body.tempPassword).toBe('3210');
    expect(createRes.body.parentLoginId).toBe('P9876543210');
    expect(createRes.body.parentTempPassword).toBe('3210');

    // First student login with mobile + last 4 digits -> mustChangePassword = true
    const firstLogin = await loginWith('9876543210', '3210');
    expect(firstLogin.status).toBe(200);
    expect(firstLogin.body.user.mustChangePassword).toBe(true);

    // Portal blocked before setting personal password
    const blockedHome = await request(app)
      .get('/api/student/home')
      .set('Authorization', `Bearer ${firstLogin.body.token}`);
    expect(blockedHome.status).toBe(403);

    const setRes = await request(app)
      .post('/api/auth/set-new-password')
      .set('Authorization', `Bearer ${firstLogin.body.token}`)
      .send({ newPassword: 'MySecret2026' });
    expect(setRes.status).toBe(200);

    const secondLogin = await loginWith('9876543210', 'MySecret2026');
    expect(secondLogin.status).toBe(200);
    expect(secondLogin.body.user.mustChangePassword).toBe(false);

    // Parent login with P + mobile + last 4 digits -> mustChangePassword = true
    const parentFirstLogin = await loginWith('p9876543210', '3210');
    expect(parentFirstLogin.status).toBe(200);
    expect(parentFirstLogin.body.user.role).toBe('parent');
    expect(parentFirstLogin.body.user.loginId).toBe('P9876543210');
    expect(parentFirstLogin.body.user.mustChangePassword).toBe(true);

    const blockedParentHome = await request(app)
      .get('/api/parent/home')
      .set('Authorization', `Bearer ${parentFirstLogin.body.token}`);
    expect(blockedParentHome.status).toBe(403);

    await request(app)
      .post('/api/auth/set-new-password')
      .set('Authorization', `Bearer ${parentFirstLogin.body.token}`)
      .send({ newPassword: 'ParentSecret2026' });

    const parentHome = await request(app)
      .get('/api/parent/home')
      .set('Authorization', `Bearer ${parentFirstLogin.body.token}`);
    expect(parentHome.status).toBe(200);
    expect(parentHome.body.selectedChild.name).toBe('Vikram Rao');

    // Admin resets student password -> forces password change again
    const resetRes = await request(app)
      .post(`/api/manage/students/${createRes.body.id}/reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ target: 'student', tempPassword: 'TempReset12', requireChange: true });
    expect(resetRes.status).toBe(200);

    const afterResetLogin = await loginWith('9876543210', 'TempReset12');
    expect(afterResetLogin.status).toBe(200);
    expect(afterResetLogin.body.user.mustChangePassword).toBe(true);
  });

  it('routes student forgot-password OTP to Admin panel when no email, and allows Admin to add email', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;
    const stu = await createStudentAndActivate(adminToken, {
      name: 'Ananya Sharma',
      phone: '9000111203',
      email: '',
    });

    const forgotRes = await request(app)
      .post('/api/auth/forgot-password')
      .send({ identifier: '9000111203' });
    expect(forgotRes.status).toBe(200);
    expect(forgotRes.body.deliveredTo).toBe('admin_panel');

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

    const resetOtpRes = await request(app)
      .post('/api/auth/reset-with-otp')
      .send({ identifier: '9000111203', otp: otpCode, newPassword: 'AnanyaNewPass' });
    expect(resetOtpRes.status).toBe(200);

    const newLogin = await loginWith('9000111203', 'AnanyaNewPass');
    expect(newLogin.status).toBe(200);

    const editRes = await request(app)
      .put(`/api/manage/students/${stu.studentId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Ananya Sharma',
        phone: '9000111203',
        email: 'ananya.sharma@example.com',
        parentName: 'Lakshmi Sharma',
        parentPhone: '9848041102',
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

  it('maintains strict student profile isolation and exposes global notes/notices for 0-batch students', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;

    const s1 = await createStudentAndActivate(adminToken, { name: 'Aarav Reddy', phone: '9000111201', batchIds: ['b3'] });
    const s2 = await createStudentAndActivate(adminToken, { name: 'Ananya Sharma', phone: '9000111203', batchIds: [] });

    const ownerEndpoint = await request(app)
      .get('/api/manage/students')
      .set('Authorization', `Bearer ${s1.studentToken}`);
    expect(ownerEndpoint.status).toBe(403);

    const otherStu = await request(app)
      .get(`/api/student/profile/${s2.studentId}`)
      .set('Authorization', `Bearer ${s1.studentToken}`);
    expect(otherStu.status).toBe(403);

    const redirectRes = await request(app)
      .get(`/api/student/profile/${s1.studentId}`)
      .set('Authorization', `Bearer ${s1.studentToken}`);
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.location).toBe('/api/student/home');

    const noteRes = await request(app)
      .post('/api/manage/materials')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ course: 'Python', title: 'Global Guide', summary: 'All', content: 'print(1)' });
    expect(noteRes.status).toBe(201);

    const homeRes = await request(app)
      .get('/api/student/home')
      .set('Authorization', `Bearer ${s2.studentToken}`);
    expect(homeRes.status).toBe(200);
    expect(JSON.stringify(homeRes.body)).not.toContain('Aarav Reddy');
    expect(homeRes.body.notes.some((n: { title: string }) => n.title === 'Global Guide')).toBe(true);
    expect(homeRes.body.notices.length).toBeGreaterThanOrEqual(1);
  });

  it('prevents roll number collisions, duplicate loginId updates, and handles enquiry conversion with parent login', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;

    await createStudentAndActivate(adminToken, { name: 'Aarav Reddy', phone: '9000111201', batchIds: ['b3'] });
    const s2 = await createStudentAndActivate(adminToken, { name: 'Ananya Sharma', phone: '9000111203', batchIds: ['b1'] });

    const dupUpdate = await request(app)
      .put(`/api/manage/students/${s2.studentId}`)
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
    expect(convertRes.body.tempPassword).toBe('2333');
    expect(convertRes.body.parentLoginId).toBe('P9111222333');
    expect(convertRes.body.rollNo).toBe(`LI-${new Date().getFullYear()}-003`);

    const convertedLogin = await loginWith('9111222333', '2333');
    expect(convertedLogin.status).toBe(200);
    expect(convertedLogin.body.user.mustChangePassword).toBe(true);
  });

  it('enforces fee state guards, positive amounts, test publish guard, and marks bounds', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;
    const stu = await createStudentAndActivate(adminToken, { name: 'Fee Student', phone: '9000111201', batchIds: ['b3'] });

    const badFee = await request(app)
      .post('/api/manage/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: stu.studentId, batchId: 'b3', amount: -100 });
    expect(badFee.status).toBe(400);

    const missingStuFee = await request(app)
      .post('/api/manage/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: 'missing', batchId: 'b3', amount: 1000 });
    expect(missingStuFee.status).toBe(404);

    const createdFee = await request(app)
      .post('/api/manage/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ studentId: stu.studentId, batchId: 'b3', amount: 4000 });
    expect(createdFee.status).toBe(201);
    const invId = createdFee.body.id as string;

    const verify1 = await request(app)
      .post(`/api/manage/fees/${invId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(verify1.status).toBe(200);

    const reverify = await request(app)
      .post(`/api/manage/fees/${invId}/verify`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reverify.status).toBe(409);

    const rejectPaid = await request(app)
      .post(`/api/manage/fees/${invId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(rejectPaid.status).toBe(409);

    // Activate parent and verify paid invoice cannot be re-submitted via UPI
    const pLogin = await loginWith(stu.parentLoginId, '1201');
    await request(app)
      .post('/api/auth/set-new-password')
      .set('Authorization', `Bearer ${pLogin.body.token}`)
      .send({ newPassword: 'ParentPass99' });

    const payPaid = await request(app)
      .post(`/api/parent/fees/${invId}/pay-upi`)
      .set('Authorization', `Bearer ${pLogin.body.token}`)
      .send({ utr: 'UTR123456' });
    expect(payPaid.status).toBe(409);

    // Create draft test, test bounds, publish, and block republish
    const draftTest = await request(app)
      .post('/api/manage/tests')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Weekly Test #1', batchId: 'b3', subject: 'Python', maxMarks: 50 });
    expect(draftTest.status).toBe(201);
    const testId = draftTest.body.id as string;

    const badMarks = await request(app)
      .put(`/api/manage/tests/${testId}/marks`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ entries: [{ studentId: stu.studentId, marks: 99, absent: false }] });
    expect(badMarks.status).toBe(400);

    const goodMarks = await request(app)
      .put(`/api/manage/tests/${testId}/marks`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ entries: [{ studentId: stu.studentId, marks: 45, absent: false }] });
    expect(goodMarks.status).toBe(200);

    const pubRes = await request(app)
      .post(`/api/manage/tests/${testId}/publish`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pubRes.status).toBe(200);

    const republish = await request(app)
      .post(`/api/manage/tests/${testId}/publish`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(republish.status).toBe(409);
  });

  it('enforces homework enrollment, bearer logout, settings validation, Admin-only manage access, and billing checks', async () => {
    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;
    const stu = await createStudentAndActivate(adminToken, { name: 'HW Student', phone: '9000111201', batchIds: ['b3'] });

    const hwOther = await request(app)
      .post('/api/manage/homework')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batchId: 'b1', subject: 'MS Office', title: 'Other Batch HW', description: 'Test' });
    expect(hwOther.status).toBe(201);

    const otherBatchHw = await request(app)
      .post(`/api/student/homework/${hwOther.body.id}/submit`)
      .set('Authorization', `Bearer ${stu.studentToken}`)
      .send({ note: 'nope' });
    expect(otherBatchHw.status).toBe(403);

    const missingHw = await request(app)
      .post('/api/student/homework/does-not-exist/submit')
      .set('Authorization', `Bearer ${stu.studentToken}`)
      .send({ note: 'nope' });
    expect(missingHw.status).toBe(404);

    const badSettings = await request(app)
      .put('/api/manage/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ campus_lat: 999 });
    expect(badSettings.status).toBe(400);

    const badBilling = await request(app)
      .post('/api/manage/billing/checkout')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ planName: 'Growth', billingCycle: 'weekly', amount: 100 });
    expect(badBilling.status).toBe(404);

    const tCreate = await request(app)
      .post('/api/manage/teachers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Temp Faculty', specialization: 'Python', phone: '9888777666' });
    expect(tCreate.status).toBe(404);

    const demoSwitch = await request(app)
      .post('/api/auth/demo-switch')
      .send({ accountKey: 'owner' });
    expect(demoSwitch.status).toBe(403);

    const studentManageRes = await request(app)
      .get('/api/manage/students')
      .set('Authorization', `Bearer ${stu.studentToken}`);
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

  it('passes penetration-testing controls: headers, QR GPS enforcement, SVG XSS, OTP lockout, login rate limit, B2 snapshot redaction, and Admin ID+password change', async () => {
    const pub = await request(app).get('/api/public/institute');
    expect(pub.status).toBe(200);
    expect(pub.body.demoMode).toBe(false);
    expect(pub.headers['x-content-type-options']).toBe('nosniff');
    expect(pub.headers['x-frame-options']).toBe('DENY');
    expect(pub.headers['cache-control']).toBe('no-store');

    const adminLogin = await loginWith('Admin', 'admin123');
    const adminToken = adminLogin.body.token as string;
    const s1 = await createStudentAndActivate(adminToken, { name: 'QR Student', phone: '9000111201', batchIds: ['b3'] });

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
    const sessionId = qrStart.body.sessionId as string;
    const sessionCode = qrStart.body.sessionCode as string;

    // Student portal must NOT expose the secret session_code to students
    const stuHomeWithQr = await request(app)
      .get('/api/student/home')
      .set('Authorization', `Bearer ${s1.studentToken}`);
    expect(stuHomeWithQr.status).toBe(200);
    expect(stuHomeWithQr.body.activeQrSessions.length).toBe(1);
    expect(stuHomeWithQr.body.activeQrSessions[0].session_code).toBeUndefined();

    // Past-date QR sessions are rejected
    const pastQr = await request(app)
      .post('/api/manage/attendance/qr/start')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ batchId: 'b2', date: '2020-01-01' });
    expect(pastQr.status).toBe(400);

    // Scanning by sessionId without sessionCode is blocked
    const missingCodeScan = await request(app)
      .post('/api/student/scan')
      .set('Authorization', `Bearer ${s1.studentToken}`)
      .send({ sessionId, lat: 14.7246, lng: 78.7323 });
    expect(missingCodeScan.status).toBe(400);

    // Rotate QR code -> old sessionCode must be rejected, new sessionCode accepted
    const rotateRes = await request(app)
      .post(`/api/manage/attendance/qr/${sessionId}/rotate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(rotateRes.status).toBe(200);
    const rotatedCode = rotateRes.body.sessionCode as string;
    expect(rotatedCode).not.toBe(sessionCode);

    const staleCodeScan = await request(app)
      .post('/api/student/scan')
      .set('Authorization', `Bearer ${s1.studentToken}`)
      .send({ sessionId, sessionCode, lat: 14.7246, lng: 78.7323 });
    expect(staleCodeScan.status).toBe(403);

    const simInside = await request(app)
      .post('/api/student/scan')
      .set('Authorization', `Bearer ${s1.studentToken}`)
      .send({ sessionCode: rotatedCode, mode: 'inside_campus' });
    expect(simInside.status).toBe(403);

    const noCoords = await request(app)
      .post('/api/student/scan')
      .set('Authorization', `Bearer ${s1.studentToken}`)
      .send({ sessionCode: rotatedCode });
    expect(noCoords.status).toBe(400);

    const farGps = await request(app)
      .post('/api/student/scan')
      .set('Authorization', `Bearer ${s1.studentToken}`)
      .send({ sessionCode: rotatedCode, lat: 14.9, lng: 78.9 });
    expect(farGps.status).toBe(403);
    expect(farGps.body.rejected).toBe(true);

    const nearGps = await request(app)
      .post('/api/student/scan')
      .set('Authorization', `Bearer ${s1.studentToken}`)
      .send({ sessionCode: rotatedCode, lat: 14.7246, lng: 78.7323 });
    expect(nearGps.status).toBe(200);
    expect(nearGps.body.accepted).toBe(true);

    // Course-separated manual attendance & bulk mark
    const attView = await request(app)
      .get('/api/manage/attendance')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(attView.status).toBe(200);
    expect(attView.body.courses).toContain('Python');
    expect(attView.body.register[0].courses).toContain('Python');

    const bulkAtt = await request(app)
      .post('/api/manage/attendance/manual/bulk')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        date: attView.body.date,
        status: 'late',
        entries: [{ batchId: 'b3', studentId: s1.studentId }],
      });
    expect(bulkAtt.status).toBe(200);
    expect(bulkAtt.body.updatedCount).toBe(1);

    // File proxy authorization & path traversal
    const origKey = process.env.B2_KEY_ID;
    const origApp = process.env.B2_APPLICATION_KEY;
    process.env.B2_KEY_ID = 'test-key';
    process.env.B2_APPLICATION_KEY = 'test-app-key';
    try {
      const backupRes = await request(app)
        .get('/api/files/backups/latest_snapshot.json')
        .set('Authorization', `Bearer ${s1.studentToken}`);
      expect(backupRes.status).toBe(403);

      const traversalRes = await request(app)
        .get('/api/files/materials/%2e%2e/backups/latest_snapshot.json')
        .set('Authorization', `Bearer ${s1.studentToken}`);
      expect([400, 403]).toContain(traversalRes.status);
    } finally {
      if (origKey === undefined) delete process.env.B2_KEY_ID;
      else process.env.B2_KEY_ID = origKey;
      if (origApp === undefined) delete process.env.B2_APPLICATION_KEY;
      else process.env.B2_APPLICATION_KEY = origApp;
    }

    // Safe B2 snapshot never exposes password hashes, sessions, or Resend keys
    const snap = JSON.stringify(buildSafeSnapshot(db));
    expect(snap).not.toContain('password_hash');
    expect(snap).not.toContain('scrypt$');

    // OTP brute-force lockout after 5 wrong guesses
    await request(app).post('/api/auth/forgot-password').send({ identifier: '9000111201' });
    for (let i = 0; i < 4; i++) {
      const badOtp = await request(app)
        .post('/api/auth/reset-with-otp')
        .send({ identifier: '9000111201', otp: '000000', newPassword: 'ValidPass123' });
      expect(badOtp.status).toBe(400);
    }
    const lockoutOtp = await request(app)
      .post('/api/auth/reset-with-otp')
      .send({ identifier: '9000111201', otp: '000000', newPassword: 'ValidPass123' });
    expect(lockoutOtp.status).toBe(429);

    // Login rate limiting after 12 bad attempts
    for (let i = 0; i < 12; i++) {
      const failLogin = await loginWith('9000111201', `wrong-${i}`);
      expect(failLogin.status).toBe(401);
    }
    const rateLimited = await loginWith('9000111201', 'Pass@1201');
    expect(rateLimited.status).toBe(429);

    // Admin updates BOTH Login ID & Password using old Login ID & old password
    const adminSecondLogin = await loginWith('Admin', 'admin123');
    const wrongOldId = await request(app)
      .post('/api/manage/change-password')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        oldLoginId: 'WrongAdmin',
        currentPassword: 'admin123',
        newLoginId: 'MadhuAdmin',
        newPassword: 'StrongAdmin#2026',
      });
    expect(wrongOldId.status).toBe(401);

    const changeCreds = await request(app)
      .post('/api/manage/change-password')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        oldLoginId: 'Admin',
        currentPassword: 'admin123',
        newLoginId: 'MadhuAdmin',
        newPassword: 'StrongAdmin#2026',
      });
    expect(changeCreds.status).toBe(200);
    expect(changeCreds.body.loginId).toBe('MadhuAdmin');

    const revokedOldSession = await request(app)
      .get('/api/manage/students')
      .set('Authorization', `Bearer ${adminSecondLogin.body.token}`);
    expect(revokedOldSession.status).toBe(401);

    const oldIdLogin = await loginWith('Admin', 'StrongAdmin#2026');
    expect(oldIdLogin.status).toBe(401);

    const newIdLogin = await loginWith('MadhuAdmin', 'StrongAdmin#2026');
    expect(newIdLogin.status).toBe(200);
    expect(newIdLogin.body.user.loginId).toBe('MadhuAdmin');
  });

  it('supports 30-day Live Registration ON/OFF, delete fake, and approve with Student (mobile/last4) + Parent (P+mobile/last4)', async () => {
    const pubOpen = await request(app).get('/api/public/institute');
    expect(pubOpen.status).toBe(200);
    expect(pubOpen.body.liveRegistration.isOpen).toBe(true);
    expect(pubOpen.body.liveRegistration.daysRemaining).toBeGreaterThanOrEqual(29);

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

    const regFake = await request(app).post('/api/public/live-register').send({
      name: 'Fake Entry',
      phone: '9988776655',
      parentName: 'Fake Parent',
      parentPhone: '9988776600',
      courses: ['MS Office'],
    });
    expect(regFake.status).toBe(201);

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

    const notifRes = await request(app)
      .get('/api/manage/notifications')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.pendingLiveRegistrationsCount).toBe(2);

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

    const turnOn = await request(app)
      .post('/api/manage/live-registrations/toggle')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true, resetWindow30Days: true });
    expect(turnOn.status).toBe(200);
    expect(turnOn.body.liveRegistration.isOpen).toBe(true);

    const delFake = await request(app)
      .delete(`/api/manage/live-registrations/${regFake.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delFake.status).toBe(200);

    // Admin edits student profile before approving (fix name, courses, and batches)
    const editReg = await request(app)
      .put(`/api/manage/live-registrations/${regGenuine.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Kiranmai Devi K',
        phone: '9911223344',
        parentName: 'Ramesh Babu K',
        parentPhone: '9911223300',
        email: 'kiranmai@example.com',
        qualificationOrSchool: 'B.Sc Computer Science',
        address: 'Mydukur Main Rd',
        notes: 'Verified office copy',
        courses: ['Python', 'C-Language'],
        batchIds: ['b2', 'b3'],
      });
    expect(editReg.status).toBe(200);

    const queueAfterEdit = await request(app)
      .get('/api/manage/live-registrations')
      .set('Authorization', `Bearer ${adminToken}`);
    const editedItem = queueAfterEdit.body.pending.find(
      (r: { id: string }) => r.id === regGenuine.body.id
    );
    expect(editedItem.name).toBe('Kiranmai Devi K');
    expect(editedItem.courses).toEqual(['Python', 'C-Language']);
    expect(editedItem.batchIds).toEqual(['b2', 'b3']);

    const approveRes = await request(app)
      .post(`/api/manage/live-registrations/${regGenuine.body.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({});
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.loginId).toBe('9911223344');
    expect(approveRes.body.tempPassword).toBe('3344');
    expect(approveRes.body.parentLoginId).toBe('P9911223344');
    expect(approveRes.body.parentTempPassword).toBe('3344');

    const editAfterApprove = await request(app)
      .put(`/api/manage/live-registrations/${regGenuine.body.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Should Fail',
        phone: '9911223344',
        parentName: 'Ramesh Babu K',
        parentPhone: '9911223300',
        courses: ['Python'],
        batchIds: ['b3'],
      });
    expect(editAfterApprove.status).toBe(409);

    // Student logs in with mobile + last 4 digits
    const stuFirstLogin = await loginWith('9911223344', '3344');
    expect(stuFirstLogin.status).toBe(200);
    expect(stuFirstLogin.body.user.mustChangePassword).toBe(true);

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
    expect(allowedPortal.body.profile.name).toBe('Kiranmai Devi K');

    // Parent logs in with P + mobile + last 4 digits -> forced password change -> sees child dashboard
    const parentFirstLogin = await loginWith('P9911223344', '3344');
    expect(parentFirstLogin.status).toBe(200);
    expect(parentFirstLogin.body.user.role).toBe('parent');
    expect(parentFirstLogin.body.user.mustChangePassword).toBe(true);

    const blockedParent = await request(app)
      .get('/api/parent/home')
      .set('Authorization', `Bearer ${parentFirstLogin.body.token}`);
    expect(blockedParent.status).toBe(403);

    await request(app)
      .post('/api/auth/set-new-password')
      .set('Authorization', `Bearer ${parentFirstLogin.body.token}`)
      .send({ newPassword: 'RameshParent@26' });

    const allowedParent = await request(app)
      .get('/api/parent/home')
      .set('Authorization', `Bearer ${parentFirstLogin.body.token}`);
    expect(allowedParent.status).toBe(200);
    expect(allowedParent.body.selectedChild.name).toBe('Kiranmai Devi K');

    // Admin batch & timing edits reflect immediately in /api/public/institute courses & batches
    const newBatch = await request(app)
      .post('/api/manage/batches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: 'LI-JAV',
        name: 'Core Java Evening',
        courses: ['Java'],
        days: 'Mon - Fri',
        startTime: '18:00',
        endTime: '19:30',
        room: 'Lab 2',
        monthlyFee: 3500,
        capacity: 20,
      });
    expect(newBatch.status).toBe(201);
    const pubAfterBatch = await request(app).get('/api/public/institute');
    expect(pubAfterBatch.body.courses).toContain('Java');
    expect(
      pubAfterBatch.body.batches.some(
        (b: { code: string; start_time: string }) => b.code === 'LI-JAV' && b.start_time === '18:00'
      )
    ).toBe(true);
  });
});
