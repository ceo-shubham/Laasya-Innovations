import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { COURSES, hashPassword, normalizeLoginId, verifyPassword } from '../db.js';
import {
  checkRateLimit,
  createSession,
  escapeHtml,
  generateOtpCode,
  getClientIp,
  getLiveRegistrationState,
  isDemoModeEnabled,
  requireAuth,
  resetRateLimit,
  safeEqualString,
  sendResendEmail,
  triggerB2AutoSync,
  uid,
  type AuthedRequest,
} from '../helpers.js';

interface DbUserRow {
  id: string;
  login_id: string;
  email: string;
  password_hash: string;
  must_change_password: number;
  role: 'owner' | 'teacher' | 'student' | 'parent';
  name: string;
  phone: string;
  linked_student_id: string | null;
}

function findUserByIdentifier(db: DatabaseSync, rawIdentifier: string): DbUserRow | undefined {
  const norm = normalizeLoginId(rawIdentifier);
  if (!norm) return undefined;
  return db
    .prepare(
      `SELECT id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id
       FROM users
       WHERE LOWER(login_id) = LOWER(?)
          OR (email != '' AND LOWER(email) = LOWER(?))`
    )
    .get(norm, norm) as DbUserRow | undefined;
}

function formatUserResponse(user: DbUserRow) {
  return {
    id: user.id,
    loginId: user.login_id,
    email: user.email,
    role: user.role,
    name: user.name,
    phone: user.phone,
    linkedStudentId: user.linked_student_id,
    mustChangePassword: Boolean(user.must_change_password),
  };
}

export function createAuthRouter(db: DatabaseSync): Router {
  const router = Router();

  // Public institute branding + courses (NO student data)
  router.get('/public/institute', (_req, res) => {
    const settings = db
      .prepare(
        `SELECT name, tagline, address, phone, website, hours, brand_color, logo_data_url,
                whatsapp_connected, active_plan, billing_cycle, upi_id,
                live_registration_enabled, live_registration_expires_at
         FROM institute_settings WHERE id = 1`
      )
      .get() as Record<string, unknown> | undefined;
    const batches = db
      .prepare(
        `SELECT b.id, b.code, b.name, b.courses_json, b.days, b.start_time, b.end_time, b.monthly_fee,
                t.name as teacher_name
         FROM batches b
         LEFT JOIN teachers t ON t.id = b.teacher_id
         WHERE b.status = 'Active'
         ORDER BY b.start_time ASC`
      )
      .all() as Array<{
      id: string;
      code: string;
      name: string;
      courses_json: string;
      days: string;
      start_time: string;
      end_time: string;
      monthly_fee: number;
      teacher_name: string | null;
    }>;

    const parsedBatches = batches.map((b) => ({
      ...b,
      courses: JSON.parse(b.courses_json) as string[],
    }));
    const dynamicCourses = Array.from(
      new Set([...parsedBatches.flatMap((b) => b.courses), ...COURSES])
    );

    res.json({
      institute: settings,
      demoMode: isDemoModeEnabled(),
      liveRegistration: getLiveRegistrationState(
        settings as { live_registration_enabled?: number | null; live_registration_expires_at?: string | null }
      ),
      courses: dynamicCourses,
      batches: parsedBatches,
    });
  });

  // Public Admissions / Enquiry form
  router.post('/public/enquire', (req, res) => {
    const rl = checkRateLimit(db, `enquire:${getClientIp(req)}`, 20, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({ error: 'Too many enquiry submissions. Please try again shortly.' });
      return;
    }
    const { name, phone, email, courses, preferredTiming, source, demoDate, notes } = req.body ?? {};
    if (!name || !phone || !Array.isArray(courses) || courses.length === 0) {
      res.status(400).json({ error: 'Name, phone number, and at least one course are required.' });
      return;
    }
    const id = uid('enq');
    const status = demoDate ? 'Demo Booked' : 'New';
    db.prepare(
      `INSERT INTO enquiries (id, name, phone, email, courses_json, preferred_timing, source, status, demo_date, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      String(name).trim().slice(0, 120),
      String(phone).trim().slice(0, 30),
      String(email || '').trim().slice(0, 120),
      JSON.stringify(courses.slice(0, 12)),
      String(preferredTiming || 'Flexible (9:00 AM - 7:00 PM)').slice(0, 80),
      String(source || 'Instagram Bio').slice(0, 60),
      status,
      demoDate ? String(demoDate).slice(0, 20) : null,
      String(notes || '').trim().slice(0, 500),
      new Date().toISOString()
    );
    res.status(201).json({ id, status, message: 'Enquiry submitted successfully. Laasya Innovations will contact you shortly.' });
  });

  // Public 30-day Live Student Self-Registration
  router.post('/public/live-register', (req, res) => {
    const rl = checkRateLimit(db, `live_reg:${getClientIp(req)}`, 120, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({ error: 'Too many registrations from this network. Please wait a few minutes.' });
      return;
    }
    const settings = db
      .prepare(`SELECT live_registration_enabled, live_registration_expires_at FROM institute_settings WHERE id = 1`)
      .get() as { live_registration_enabled?: number | null; live_registration_expires_at?: string | null } | undefined;
    if (!getLiveRegistrationState(settings).isOpen) {
      res.status(403).json({ error: 'Live Registration is currently closed. Please contact Laasya Innovations Admin.' });
      return;
    }

    const body = req.body ?? {};
    const cleanName = String(body.name || '').trim().slice(0, 120);
    const mobile = normalizeLoginId(String(body.phone || ''));
    const cleanEmail = String(body.email || '').trim().toLowerCase().slice(0, 120);
    const parentName = String(body.parentName || '').trim().slice(0, 120);
    const parentPhone = normalizeLoginId(String(body.parentPhone || ''));
    const address = String(body.address || '').trim().slice(0, 250);
    const qualificationOrSchool = String(body.qualificationOrSchool || '').trim().slice(0, 150);
    const notes = String(body.notes || '').trim().slice(0, 500);

    if (cleanName.length < 2 || !/^\d{10}$/.test(mobile)) {
      res.status(400).json({ error: 'Full name and a valid 10-digit student mobile number are required.' });
      return;
    }
    if (parentName.length < 2 || !/^\d{10}$/.test(parentPhone)) {
      res.status(400).json({ error: 'Guardian/parent name and valid 10-digit mobile number are required.' });
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address or leave it blank.' });
      return;
    }

    const rawBatchIds: string[] = Array.isArray(body.batchIds) ? body.batchIds.map(String) : [];
    const activeBatches = db.prepare(`SELECT id FROM batches WHERE status = 'Active'`).all() as Array<{ id: string }>;
    const validBatchSet = new Set(activeBatches.map((b) => b.id));
    const batchIds = rawBatchIds.filter((bid: string) => validBatchSet.has(bid));
    const courses = Array.isArray(body.courses) ? body.courses.map((c: unknown) => String(c).trim()).filter(Boolean).slice(0, 10) : [];
    if (batchIds.length === 0 && courses.length === 0) {
      res.status(400).json({ error: 'Please select at least one batch or course.' });
      return;
    }

    const existingUser = db.prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?)`).get(mobile);
    if (existingUser) {
      res.status(409).json({
        error: `Mobile number ${mobile} already has an account. Please sign in or use Forgot Password.`,
      });
      return;
    }
    const pendingDup = db
      .prepare(`SELECT id FROM live_registrations WHERE phone = ? AND status = 'pending'`)
      .get(mobile);
    if (pendingDup) {
      res.status(409).json({
        error: `Registration for ${mobile} is already submitted and awaiting Admin verification.`,
      });
      return;
    }

    const id = uid('lreg');
    db.prepare(
      `INSERT INTO live_registrations (
         id, name, phone, email, parent_name, parent_phone, batch_ids_json, courses_json,
         address, qualification_or_school, notes, status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    ).run(
      id,
      cleanName,
      mobile,
      cleanEmail,
      parentName,
      parentPhone,
      JSON.stringify(batchIds),
      JSON.stringify(courses),
      address,
      qualificationOrSchool,
      notes,
      new Date().toISOString()
    );

    res.status(201).json({
      id,
      loginId: mobile,
      message: 'Registration submitted! Once Admin verifies and approves your profile, sign in with your mobile number and the last 4 digits of your mobile as temporary password.',
    });
    triggerB2AutoSync(db);
  });

  router.get('/manifest.webmanifest', (_req, res) => {
    const settings = db
      .prepare('SELECT name, tagline, brand_color FROM institute_settings WHERE id = 1')
      .get() as { name: string; tagline: string; brand_color: string };

    res.type('application/manifest+json').json({
      name: settings.name,
      short_name: settings.name,
      description: `${settings.name} (${settings.tagline})`,
      start_url: '/',
      display: 'standalone',
      background_color: '#F8F9FA',
      theme_color: settings.brand_color || '#1E3A5F',
    });
  });

  // Current authenticated user
  router.get('/auth/me', (req: AuthedRequest, res) => {
    if (!req.user) {
      res.json({ user: null });
      return;
    }
    let linkedChildren: Array<{ id: string; name: string; rollNo: string }> = [];
    if (req.user.role === 'parent') {
      linkedChildren = db
        .prepare(
          `SELECT s.id, s.name, s.roll_no as rollNo
           FROM parent_children pc
           JOIN students s ON s.id = pc.student_id
           WHERE pc.parent_user_id = ?
           ORDER BY s.roll_no ASC`
        )
        .all(req.user.id) as Array<{ id: string; name: string; rollNo: string }>;
    }
    res.json({ user: req.user, linkedChildren });
  });

  // Login using ID (Admin, mobile number, or email) + Password
  router.post('/auth/login', (req, res) => {
    const rawId = String(req.body?.identifier ?? req.body?.email ?? '').trim();
    const password = String(req.body?.password ?? '');
    if (!rawId || !password) {
      res.status(400).json({ error: 'Login ID and password are required.' });
      return;
    }
    const rlKey = `login:${getClientIp(req)}:${normalizeLoginId(rawId).toLowerCase()}`;
    const rl = checkRateLimit(db, rlKey, 12, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({ error: 'Too many login attempts. Please wait 15 minutes or use Forgot Password.' });
      return;
    }
    const user = findUserByIdentifier(db, rawId);
    if (!user || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid Login ID or password.' });
      return;
    }

    resetRateLimit(db, rlKey);
    const token = createSession(db, user.id);
    res.cookie('laasya_session', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production' || req.secure,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.json({
      token,
      user: formatUserResponse(user),
    });
  });

  // First-login / teacher-reset forced password creation
  router.post('/auth/set-new-password', requireAuth, (req: AuthedRequest, res) => {
    const newPassword = String(req.body?.newPassword ?? '');
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters long.' });
      return;
    }
    const hash = hashPassword(newPassword);
    db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`).run(
      hash,
      req.user!.id
    );
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : undefined;
    const cookieToken = req.cookies?.laasya_session as string | undefined;
    const currentToken = bearer || cookieToken || '';
    if (currentToken) {
      db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token != ?`).run(req.user!.id, currentToken);
    }
    res.json({ ok: true, mustChangePassword: false });
  });

  // Forgot Password OTP Request (Student or Owner/Admin)
  router.post('/auth/forgot-password', async (req, res) => {
    const rawId = String(req.body?.identifier ?? '').trim();
    if (!rawId) {
      res.status(400).json({ error: 'Enter your Login ID (mobile number or Admin).' });
      return;
    }
    const rl = checkRateLimit(
      db,
      `forgot:${getClientIp(req)}:${normalizeLoginId(rawId).toLowerCase()}`,
      5,
      15 * 60 * 1000
    );
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({ error: 'Too many OTP requests. Please wait 15 minutes before trying again.' });
      return;
    }
    const user = findUserByIdentifier(db, rawId);
    if (!user) {
      res.status(404).json({ error: 'No account found with that Login ID or mobile number.' });
      return;
    }

    const settings = db
      .prepare(`SELECT name, address, phone, hours, admin_email FROM institute_settings WHERE id = 1`)
      .get() as { name: string; address: string; phone: string; hours: string; admin_email: string };

    const otpCode = generateOtpCode();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();

    // Expire previous unused OTPs for this user
    db.prepare(`UPDATE password_reset_otps SET used = 1 WHERE user_id = ? AND used = 0`).run(user.id);

    const hasStudentEmail = user.role === 'student' && Boolean(user.email && user.email.trim());
    let deliveredTo = 'admin_panel';
    let userMessage = '';

    if (user.role === 'student') {
      if (hasStudentEmail) {
        deliveredTo = 'student_email_and_admin';
        const studentEmailBody = [
          `${settings.name}`,
          `Address: ${settings.address}`,
          `Phone: ${settings.phone}`,
          ``,
          `Hello ${user.name},`,
          `Your Forgot Password OTP is: ${otpCode}`,
          `This OTP is valid for 15 minutes.`,
        ].join('\n');

        await sendResendEmail(db, {
          to: user.email.trim(),
          subject: `${settings.name} - Password Reset OTP`,
          text: studentEmailBody,
          html: `<p><strong>${escapeHtml(settings.name)}</strong><br/>${escapeHtml(settings.address)}<br/>Phone: ${escapeHtml(settings.phone)}</p><p>Hello ${escapeHtml(user.name)},</p><p>Your Forgot Password OTP is: <strong>${escapeHtml(otpCode)}</strong> (valid for 15 minutes).</p>`,
          purpose: 'student_forgot_password',
        });

        await sendResendEmail(db, {
          to: settings.admin_email,
          subject: `${settings.name} - Student Password Reset OTP (${user.name})`,
          text: `Student ${user.name} (${user.phone}) requested a password reset OTP: ${otpCode}. Also sent to ${user.email.trim()}.`,
          html: `<p><strong>${escapeHtml(settings.name)}</strong></p><p>Student <strong>${escapeHtml(user.name)}</strong> (Mobile: ${escapeHtml(user.phone)}) requested a password reset.</p><p>OTP: <strong>${escapeHtml(otpCode)}</strong> (also emailed to ${escapeHtml(user.email.trim())}).</p>`,
          purpose: 'admin_student_otp_copy',
        });

        userMessage = `OTP sent to your registered email (${user.email.trim()}) and displayed in the Admin notifications panel.`;
      } else {
        deliveredTo = 'admin_panel';
        userMessage =
          'No email is linked to your profile. Your Forgot Password OTP has been sent to the Admin notification panel and next to your account info. Ask your teacher/admin for the OTP.';
      }
    } else {
      // Admin -> OTP goes to Admin Email (official@zenstro.in) with coaching info
      deliveredTo = 'admin_email';
      const adminBody = [
        `${settings.name}`,
        `Address: ${settings.address}`,
        `Phone: ${settings.phone}`,
        `Hours: ${settings.hours}`,
        ``,
        `Role: ${user.role.toUpperCase()}`,
        `Account: ${user.name} (ID: ${user.login_id})`,
        `Forgot Password OTP: ${otpCode}`,
        `Valid for 15 minutes.`,
      ].join('\n');

      const emailRes = await sendResendEmail(db, {
        to: settings.admin_email,
        subject: `${settings.name} - Admin Password Reset OTP`,
        text: adminBody,
        html: `<p><strong>${escapeHtml(settings.name)}</strong><br/>${escapeHtml(settings.address)}<br/>Phone: ${escapeHtml(settings.phone)}<br/>${escapeHtml(settings.hours)}</p><hr/><p><strong>Role:</strong> ${escapeHtml(user.role.toUpperCase())}<br/><strong>Account:</strong> ${escapeHtml(user.name)} (ID: ${escapeHtml(user.login_id)})</p><p><strong>Password Reset OTP:</strong> <span style="font-size:18px;letter-spacing:2px;">${escapeHtml(otpCode)}</span></p><p>Valid for 15 minutes.</p>`,
        purpose: `${user.role}_forgot_password`,
      });

      userMessage = emailRes.sent
        ? `OTP and coaching details sent to Admin email (${settings.admin_email}).`
        : `OTP generated for Admin email (${settings.admin_email}). Add your Resend API key in Settings to deliver emails live.`;
    }

    db.prepare(
      `INSERT INTO password_reset_otps (
         id, user_id, role, target_name, target_mobile, target_email, otp_code, delivered_to, used, expires_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      uid('otp'),
      user.id,
      user.role,
      user.name,
      user.phone || user.login_id,
      user.email || '',
      otpCode,
      deliveredTo,
      expiresAt,
      now.toISOString()
    );

    res.json({
      ok: true,
      role: user.role,
      deliveredTo,
      message: userMessage,
    });
  });

  // Reset password using OTP
  router.post('/auth/reset-with-otp', (req, res) => {
    const rawId = String(req.body?.identifier ?? '').trim();
    const otp = String(req.body?.otp ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '');
    if (!rawId || !otp || newPassword.length < 6) {
      res.status(400).json({ error: 'Login ID, 6-digit OTP, and a new password (min 6 chars) are required.' });
      return;
    }

    const user = findUserByIdentifier(db, rawId);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT id, otp_code, attempts, expires_at FROM password_reset_otps
         WHERE user_id = ? AND used = 0
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(user.id) as { id: string; otp_code: string; attempts: number; expires_at: string } | undefined;

    if (!row) {
      res.status(400).json({ error: 'No active OTP found. Please request a new OTP.' });
      return;
    }
    if (new Date(row.expires_at).getTime() < Date.now()) {
      db.prepare(`UPDATE password_reset_otps SET used = 1 WHERE id = ?`).run(row.id);
      res.status(400).json({ error: 'OTP has expired. Please request a new one.' });
      return;
    }
    if (!safeEqualString(row.otp_code, otp)) {
      const nextAttempts = (row.attempts || 0) + 1;
      if (nextAttempts >= 5) {
        db.prepare(`UPDATE password_reset_otps SET attempts = ?, used = 1 WHERE id = ?`).run(nextAttempts, row.id);
        res.status(429).json({ error: 'Too many invalid OTP attempts. Please request a new OTP.' });
        return;
      }
      db.prepare(`UPDATE password_reset_otps SET attempts = ? WHERE id = ?`).run(nextAttempts, row.id);
      res.status(400).json({ error: 'Invalid OTP code.' });
      return;
    }

    db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`).run(
      hashPassword(newPassword),
      user.id
    );
    db.prepare(`UPDATE password_reset_otps SET used = 1 WHERE id = ?`).run(row.id);
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(user.id);

    res.json({ ok: true, message: 'Password updated. You can now sign in with your new password.' });
  });

  // Quick Demo Switch (disabled in production unless ALLOW_DEMO_SWITCH=true)
  router.post('/auth/demo-switch', (req, res) => {
    if (!isDemoModeEnabled()) {
      res.status(403).json({ error: 'Quick role switching is disabled in production.' });
      return;
    }
    const { accountKey } = req.body ?? {};
    const map: Record<string, string> = {
      owner: 'Admin',
      student1: '9000111201',
      student2: '9000111203',
      parent1: '9848041101',
    };
    const loginId = map[String(accountKey)];
    if (!loginId) {
      res.status(400).json({ error: 'Unknown account key.' });
      return;
    }
    const user = findUserByIdentifier(db, loginId);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const token = createSession(db, user.id);
    res.cookie('laasya_session', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production' || req.secure,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.json({
      token,
      user: formatUserResponse(user),
    });
  });

  router.post('/auth/logout', (req, res) => {
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : undefined;
    const cookieToken = req.cookies?.laasya_session as string | undefined;
    const tokens = [bearer, cookieToken].filter((t): t is string => Boolean(t));
    for (const token of tokens) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    }
    res.clearCookie('laasya_session');
    res.json({ ok: true });
  });

  return router;
}
