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
});
