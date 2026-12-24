import { Hono } from 'hono';
import {
  COURSES,
  currentMonthISO,
  ensureSeeded,
  hashPassword,
  haversineMeters,
  normalizeLoginId,
  todayISO,
  uid,
  verifyPassword,
} from './db';
import {
  buildStudentProgressReport,
  buildStudentTestRows,
  checkRateLimit,
  createAlert,
  createSession,
  escapeHtml,
  generateOtpCode,
  generateUtrCode,
  getB2Config,
  getClientIp,
  getLiveRegistrationState,
  getSessionUser,
  isDemoModeEnabled,
  parseCookies,
  recordWhatsApp,
  resetRateLimit,
  safeEqualString,
  sendResendEmail,
  sessionCookieHeader,
  triggerB2AutoSync,
  type Env,
  type SessionUser,
} from './helpers';
import { registerManageRoutes } from './routes-manage';
import { downloadFromB2 } from '../shared/b2';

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

async function findUserByIdentifier(db: D1Database, rawIdentifier: string): Promise<DbUserRow | null> {
  const norm = normalizeLoginId(rawIdentifier);
  if (!norm) return null;
  return await db
    .prepare(
      `SELECT id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id
       FROM users
       WHERE LOWER(login_id) = LOWER(?)
          OR (email != '' AND LOWER(email) = LOWER(?))`
    )
    .bind(norm, norm)
    .first<DbUserRow>();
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

const app = new Hono<{ Bindings: Env; Variables: { user: SessionUser | null } }>();

app.get('/favicon.ico', (c) => c.body(null, 204));
app.get('/api/health', (c) => c.json({ ok: true, runtime: 'cloudflare-workers' }));

// Security headers + ensure D1 seed + attach session user on all /api/* routes
app.use('*', async (c, next) => {
  await next();
  c.res.headers.set('X-Content-Type-Options', 'nosniff');
  c.res.headers.set('X-Frame-Options', 'DENY');
  c.res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  c.res.headers.set('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=()');
  if (c.req.path.startsWith('/api/')) {
    c.res.headers.set('Cache-Control', 'no-store');
  }
});

app.use('/api/*', async (c, next) => {
  await ensureSeeded(c.env.DB);
  const user = await getSessionUser(c.env.DB, c.req.raw);
  c.set('user', user);
  await next();
});

// Public Routes
app.get('/api/public/institute', async (c) => {
  const db = c.env.DB;
  const settings = await db
    .prepare(
      `SELECT name, tagline, address, phone, website, hours, brand_color, logo_data_url,
              whatsapp_connected, active_plan, billing_cycle, upi_id,
              live_registration_enabled, live_registration_expires_at
       FROM institute_settings WHERE id = 1`
    )
    .first<Record<string, unknown>>();
  const batches = (
    await db
      .prepare(
        `SELECT b.id, b.code, b.name, b.courses_json, b.days, b.start_time, b.end_time, b.monthly_fee,
                t.name as teacher_name
         FROM batches b LEFT JOIN teachers t ON t.id = b.teacher_id
         WHERE b.status = 'Active' ORDER BY b.start_time ASC`
      )
      .all<Record<string, unknown>>()
  ).results;

  const parsedBatches = batches.map((b) => ({
    ...b,
    courses: JSON.parse(String(b.courses_json)) as string[],
  }));
  const dynamicCourses = Array.from(
    new Set([...parsedBatches.flatMap((b) => b.courses), ...COURSES])
  );

  return c.json({
    institute: settings,
    demoMode: isDemoModeEnabled(c.env),
    liveRegistration: getLiveRegistrationState(
      settings as { live_registration_enabled?: number | null; live_registration_expires_at?: string | null }
    ),
    courses: dynamicCourses,
    batches: parsedBatches,
  });
});

app.post('/api/public/enquire', async (c) => {
  const rl = await checkRateLimit(c.env.DB, `enquire:${getClientIp(c.req.raw)}`, 20, 15 * 60 * 1000);
  if (!rl.allowed) {
    c.header('Retry-After', String(rl.retryAfterSec));
    return c.json({ error: 'Too many enquiry submissions. Please try again shortly.' }, 429);
  }
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  if (!body.name || !body.phone || !Array.isArray(body.courses) || body.courses.length === 0) {
    return c.json({ error: 'Name, phone number, and at least one course are required.' }, 400);
  }
  const id = uid('enq');
  const status = body.demoDate ? 'Demo Booked' : 'New';
  await c.env.DB.prepare(
    `INSERT INTO enquiries (id, name, phone, email, courses_json, preferred_timing, source, status, demo_date, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      String(body.name).trim().slice(0, 120),
      String(body.phone).trim().slice(0, 30),
      String(body.email || '').trim().slice(0, 120),
      JSON.stringify(body.courses.slice(0, 12)),
      String(body.preferredTiming || 'Flexible (9:00 AM - 7:00 PM)').slice(0, 80),
      String(body.source || 'Instagram Bio').slice(0, 60),
      status,
      body.demoDate ? String(body.demoDate).slice(0, 20) : null,
      String(body.notes || '').trim().slice(0, 500),
      new Date().toISOString()
    )
    .run();
  return c.json({ id, status, message: 'Enquiry submitted successfully. Laasya Innovations will contact you shortly.' }, 201);
});

app.post('/api/public/live-register', async (c) => {
  const db = c.env.DB;
  const rl = await checkRateLimit(db, `live_reg:${getClientIp(c.req.raw)}`, 120, 15 * 60 * 1000);
  if (!rl.allowed) {
    c.header('Retry-After', String(rl.retryAfterSec));
    return c.json({ error: 'Too many registrations from this network. Please wait a few minutes.' }, 429);
  }
  const settings = await db
    .prepare(`SELECT live_registration_enabled, live_registration_expires_at FROM institute_settings WHERE id = 1`)
    .first<{ live_registration_enabled?: number | null; live_registration_expires_at?: string | null }>();
  if (!getLiveRegistrationState(settings).isOpen) {
    return c.json({ error: 'Live Registration is currently closed. Please contact Laasya Innovations Admin.' }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const cleanName = String(body.name || '').trim().slice(0, 120);
  const mobile = normalizeLoginId(String(body.phone || ''));
  const cleanEmail = String(body.email || '').trim().toLowerCase().slice(0, 120);
  const parentName = String(body.parentName || '').trim().slice(0, 120);
  const parentPhone = normalizeLoginId(String(body.parentPhone || ''));
  const address = String(body.address || '').trim().slice(0, 250);
  const qualificationOrSchool = String(body.qualificationOrSchool || '').trim().slice(0, 150);
  const notes = String(body.notes || '').trim().slice(0, 500);

  if (cleanName.length < 2 || !/^\d{10}$/.test(mobile)) {
    return c.json({ error: 'Full name and a valid 10-digit student mobile number are required.' }, 400);
  }
  if (parentName.length < 2 || !/^\d{10}$/.test(parentPhone)) {
    return c.json({ error: 'Guardian/parent name and valid 10-digit mobile number are required.' }, 400);
  }
  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return c.json({ error: 'Please enter a valid email address or leave it blank.' }, 400);
  }

  const rawBatchIds = Array.isArray(body.batchIds) ? body.batchIds.map(String) : [];
  const activeBatches = (await db.prepare(`SELECT id FROM batches WHERE status = 'Active'`).all<{ id: string }>()).results;
  const validBatchSet = new Set(activeBatches.map((b) => b.id));
  const batchIds = rawBatchIds.filter((bid) => validBatchSet.has(bid));
  const courses = Array.isArray(body.courses) ? body.courses.map((x) => String(x).trim()).filter(Boolean).slice(0, 10) : [];
  if (batchIds.length === 0 && courses.length === 0) {
    return c.json({ error: 'Please select at least one batch or course.' }, 400);
  }

  const existingUser = await db.prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?)`).bind(mobile).first();
  if (existingUser) {
    return c.json({ error: `Mobile number ${mobile} already has an account. Please sign in or use Forgot Password.` }, 409);
  }
  const pendingDup = await db
    .prepare(`SELECT id FROM live_registrations WHERE phone = ? AND status = 'pending'`)
    .bind(mobile)
    .first();
  if (pendingDup) {
    return c.json({ error: `Registration for ${mobile} is already submitted and awaiting Admin verification.` }, 409);
  }

  const id = uid('lreg');
  await db
    .prepare(
      `INSERT INTO live_registrations (
         id, name, phone, email, parent_name, parent_phone, batch_ids_json, courses_json,
         address, qualification_or_school, notes, status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
    .bind(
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
    )
    .run();

  triggerB2AutoSync(db, c.env, (p) => c.executionCtx.waitUntil(p));
  return c.json(
    {
      id,
      loginId: mobile,
      message:
        'Registration submitted! Once Admin verifies and approves your profile, sign in with your mobile number and the last 4 digits of your mobile as temporary password.',
    },
    201
  );
});

app.get('/api/manifest.webmanifest', async (c) => {
  const settings = await c.env.DB.prepare('SELECT name, tagline, brand_color FROM institute_settings WHERE id = 1').first<{ name: string; tagline: string; brand_color: string }>();
  return c.json(
    {
      name: settings?.name || 'Laasya Innovations',
      short_name: settings?.name || 'Laasya Innovations',
      description: `${settings?.name || 'Laasya Innovations'} (${settings?.tagline || 'Software Training Institute'})`,
      start_url: '/',
      display: 'standalone',
      background_color: '#F8F9FA',
      theme_color: settings?.brand_color || '#1E3A5F',
    },
    200,
    { 'Content-Type': 'application/manifest+json' }
  );
});

// Auth Routes
app.get('/api/auth/me', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ user: null });
  let linkedChildren: Array<{ id: string; name: string; rollNo: string }> = [];
  if (user.role === 'parent') {
    linkedChildren = (
      await c.env.DB.prepare(
        `SELECT s.id, s.name, s.roll_no as rollNo
         FROM parent_children pc JOIN students s ON s.id = pc.student_id
         WHERE pc.parent_user_id = ? ORDER BY s.roll_no ASC`
      )
        .bind(user.id)
        .all<{ id: string; name: string; rollNo: string }>()
    ).results;
  }
  return c.json({ user, linkedChildren });
});

app.post('/api/auth/login', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { identifier?: string; email?: string; password?: string };
  const rawId = String(body.identifier ?? body.email ?? '').trim();
  const password = String(body.password ?? '');
  if (!rawId || !password) return c.json({ error: 'Login ID and password are required.' }, 400);

  const rlKey = `login:${getClientIp(c.req.raw)}:${normalizeLoginId(rawId).toLowerCase()}`;
  const rl = await checkRateLimit(c.env.DB, rlKey, 12, 15 * 60 * 1000);
  if (!rl.allowed) {
    c.header('Retry-After', String(rl.retryAfterSec));
    return c.json({ error: 'Too many login attempts. Please wait 15 minutes or use Forgot Password.' }, 429);
  }

  const user = await findUserByIdentifier(c.env.DB, rawId);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return c.json({ error: 'Invalid Login ID or password.' }, 401);
  }
  await resetRateLimit(c.env.DB, rlKey);
  const token = await createSession(c.env.DB, user.id);
  const isHttps = c.req.url.startsWith('https://');
  c.header('Set-Cookie', sessionCookieHeader(token, 7 * 24 * 60 * 60, isHttps));
  return c.json({ token, user: formatUserResponse(user) });
});

app.post('/api/auth/set-new-password', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Authentication required' }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { newPassword?: string };
  const newPassword = String(body.newPassword ?? '');
  if (newPassword.length < 6) return c.json({ error: 'New password must be at least 6 characters long.' }, 400);
  await c.env.DB.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`)
    .bind(hashPassword(newPassword), user.id)
    .run();
  const authHeader = c.req.header('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookies = parseCookies(c.req.header('Cookie') || undefined);
  const currentToken = bearer || cookies.laasya_session || '';
  if (currentToken) {
    await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND token != ?`).bind(user.id, currentToken).run();
  }
  return c.json({ ok: true, mustChangePassword: false });
});

app.post('/api/auth/forgot-password', async (c) => {
  const db = c.env.DB;
  const body = (await c.req.json().catch(() => ({}))) as { identifier?: string };
  const rawId = String(body.identifier ?? '').trim();
  if (!rawId) return c.json({ error: 'Enter your Login ID (mobile number or Admin).' }, 400);

  const rl = await checkRateLimit(
    db,
    `forgot:${getClientIp(c.req.raw)}:${normalizeLoginId(rawId).toLowerCase()}`,
    5,
    15 * 60 * 1000
  );
  if (!rl.allowed) {
    c.header('Retry-After', String(rl.retryAfterSec));
    return c.json({ error: 'Too many OTP requests. Please wait 15 minutes before trying again.' }, 429);
  }

  const user = await findUserByIdentifier(db, rawId);
  if (!user) return c.json({ error: 'No account found with that Login ID or mobile number.' }, 404);

  const settings = (await db
    .prepare(`SELECT name, address, phone, hours, admin_email FROM institute_settings WHERE id = 1`)
    .first<{ name: string; address: string; phone: string; hours: string; admin_email: string }>())!;

  const otpCode = generateOtpCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
  await db.prepare(`UPDATE password_reset_otps SET used = 1 WHERE user_id = ? AND used = 0`).bind(user.id).run();

  const hasStudentEmail = user.role === 'student' && Boolean(user.email && user.email.trim());
  let deliveredTo = 'admin_panel';
  let userMessage = '';

  if (user.role === 'student') {
    if (hasStudentEmail) {
      deliveredTo = 'student_email_and_admin';
      const studentEmailBody = [
        settings.name,
        `Address: ${settings.address}`,
        `Phone: ${settings.phone}`,
        ``,
        `Hello ${user.name},`,
        `Your Forgot Password OTP is: ${otpCode}`,
        `This OTP is valid for 15 minutes.`,
      ].join('\n');

      await sendResendEmail(db, c.env, {
        to: user.email.trim(),
        subject: `${settings.name} - Password Reset OTP`,
        text: studentEmailBody,
        html: `<p><strong>${escapeHtml(settings.name)}</strong><br/>${escapeHtml(settings.address)}<br/>Phone: ${escapeHtml(settings.phone)}</p><p>Hello ${escapeHtml(user.name)},</p><p>Your Forgot Password OTP is: <strong>${escapeHtml(otpCode)}</strong> (valid for 15 minutes).</p>`,
        purpose: 'student_forgot_password',
      });

      await sendResendEmail(db, c.env, {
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
    deliveredTo = 'admin_email';
    const adminBody = [
      settings.name,
      `Address: ${settings.address}`,
      `Phone: ${settings.phone}`,
      `Hours: ${settings.hours}`,
      ``,
      `Role: ${user.role.toUpperCase()}`,
      `Account: ${user.name} (ID: ${user.login_id})`,
      `Forgot Password OTP: ${otpCode}`,
      `Valid for 15 minutes.`,
    ].join('\n');

    const emailRes = await sendResendEmail(db, c.env, {
      to: settings.admin_email,
      subject: `${settings.name} - Admin Password Reset OTP`,
      text: adminBody,
      html: `<p><strong>${escapeHtml(settings.name)}</strong><br/>${escapeHtml(settings.address)}<br/>Phone: ${escapeHtml(settings.phone)}<br/>${escapeHtml(settings.hours)}</p><hr/><p><strong>Role:</strong> ${escapeHtml(user.role.toUpperCase())}<br/><strong>Account:</strong> ${escapeHtml(user.name)} (ID: ${escapeHtml(user.login_id)})</p><p><strong>Password Reset OTP:</strong> <span style="font-size:18px;letter-spacing:2px;">${escapeHtml(otpCode)}</span></p><p>Valid for 15 minutes.</p>`,
      purpose: `${user.role}_forgot_password`,
    });

    userMessage = emailRes.sent
      ? `OTP and coaching details sent to Admin email (${settings.admin_email}).`
      : `OTP generated for Admin email (${settings.admin_email}). Check Settings -> Email status.`;
  }

  await db
    .prepare(
      `INSERT INTO password_reset_otps (id, user_id, role, target_name, target_mobile, target_email, otp_code, delivered_to, used, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    )
    .bind(uid('otp'), user.id, user.role, user.name, user.phone || user.login_id, user.email || '', otpCode, deliveredTo, expiresAt, now.toISOString())
    .run();

  return c.json({ ok: true, role: user.role, deliveredTo, message: userMessage });
});

app.post('/api/auth/reset-with-otp', async (c) => {
  const db = c.env.DB;
  const body = (await c.req.json().catch(() => ({}))) as { identifier?: string; otp?: string; newPassword?: string };
  const rawId = String(body.identifier ?? '').trim();
  const otp = String(body.otp ?? '').trim();
  const newPassword = String(body.newPassword ?? '');
  if (!rawId || !otp || newPassword.length < 6) {
    return c.json({ error: 'Login ID, 6-digit OTP, and a new password (min 6 chars) are required.' }, 400);
  }
  const user = await findUserByIdentifier(db, rawId);
  if (!user) return c.json({ error: 'Account not found.' }, 404);

  const row = await db
    .prepare(`SELECT id, otp_code, attempts, expires_at FROM password_reset_otps WHERE user_id = ? AND used = 0 ORDER BY created_at DESC LIMIT 1`)
    .bind(user.id)
    .first<{ id: string; otp_code: string; attempts: number; expires_at: string }>();

  if (!row) return c.json({ error: 'No active OTP found. Please request a new OTP.' }, 400);
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await db.prepare(`UPDATE password_reset_otps SET used = 1 WHERE id = ?`).bind(row.id).run();
    return c.json({ error: 'OTP has expired. Please request a new one.' }, 400);
  }
  if (!safeEqualString(row.otp_code, otp)) {
    const nextAttempts = (row.attempts || 0) + 1;
    if (nextAttempts >= 5) {
      await db.prepare(`UPDATE password_reset_otps SET attempts = ?, used = 1 WHERE id = ?`).bind(nextAttempts, row.id).run();
      return c.json({ error: 'Too many invalid OTP attempts. Please request a new OTP.' }, 429);
    }
    await db.prepare(`UPDATE password_reset_otps SET attempts = ? WHERE id = ?`).bind(nextAttempts, row.id).run();
    return c.json({ error: 'Invalid OTP code.' }, 400);
  }

  await db.prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`).bind(hashPassword(newPassword), user.id).run();
  await db.prepare(`UPDATE password_reset_otps SET used = 1 WHERE id = ?`).bind(row.id).run();
  await db.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(user.id).run();
  return c.json({ ok: true, message: 'Password updated. You can now sign in with your new password.' });
});

app.post('/api/auth/demo-switch', async (c) => {
  if (!isDemoModeEnabled(c.env)) {
    return c.json({ error: 'Quick role switching is disabled in production.' }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as { accountKey?: string };
  const map: Record<string, string> = {
    owner: 'Admin',
    student1: '9000111201',
    student2: '9000111203',
    parent1: '9848041101',
  };
  const loginId = map[String(body.accountKey)];
  if (!loginId) return c.json({ error: 'Unknown account key.' }, 400);
  const user = await findUserByIdentifier(c.env.DB, loginId);
  if (!user) return c.json({ error: 'User not found.' }, 404);
  const token = await createSession(c.env.DB, user.id);
  const isHttps = c.req.url.startsWith('https://');
  c.header('Set-Cookie', sessionCookieHeader(token, 7 * 24 * 60 * 60, isHttps));
  return c.json({ token, user: formatUserResponse(user) });
});

app.post('/api/auth/logout', async (c) => {
  const authHeader = c.req.header('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookies = parseCookies(c.req.header('Cookie') || undefined);
  const tokens = [bearer, cookies.laasya_session].filter((t): t is string => Boolean(t));
  for (const token of tokens) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
  }
  c.header('Set-Cookie', sessionCookieHeader('', 0));
  return c.json({ ok: true });
});

// Authenticated Backblaze B2 file download proxy
app.get('/api/files/:key{.+}', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Authentication required' }, 401);
  const b2 = getB2Config(c.env);
  if (!b2) return c.json({ error: 'Storage not configured' }, 500);
  const fileKey = String(c.req.param('key') || '').replace(/\\/g, '/');
  if (!fileKey || fileKey.startsWith('/') || fileKey.split('/').some((seg) => seg === '..' || seg === '.')) {
    return c.json({ error: 'Invalid file key' }, 400);
  }
  if (fileKey.startsWith('backups/') && user.role !== 'owner') {
    return c.json({ error: 'Access denied' }, 403);
  }
  if (!fileKey.startsWith('materials/') && user.role !== 'owner') {
    return c.json({ error: 'Access denied' }, 403);
  }
  let upstream: Response;
  try {
    upstream = await downloadFromB2(b2, fileKey);
  } catch {
    return c.json({ error: 'Storage download failed' }, 502);
  }
  if (!upstream.ok) {
    const status = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
    return c.json({ error: 'File not found in storage' }, status as 404);
  }
  const headers = new Headers();
  headers.set('Content-Type', upstream.headers.get('Content-Type') || 'application/octet-stream');
  const baseName = (fileKey.split('/').pop() || 'attachment').replace(/[^a-zA-Z0-9._-]/g, '_');
  headers.set('Content-Disposition', `inline; filename="${baseName}"`);
  return new Response(upstream.body, { status: 200, headers });
});

// Manage routes (Owner + Teacher)
registerManageRoutes(app);

// Student routes (strict isolation)
app.use('/api/student/*', async (c, next) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Authentication required' }, 401);
  if (user.role !== 'student') return c.json({ error: 'Access denied: student role required' }, 403);
  if (user.mustChangePassword) {
    return c.json({ error: 'Password change required before accessing portal.', mustChangePassword: true }, 403);
  }
  await next();
});

app.get('/api/student/profile/:targetId', (c) => {
  const user = c.get('user')!;
  if (!user.linkedStudentId || c.req.param('targetId') !== user.linkedStudentId) {
    return c.json({ error: 'Access denied: students cannot view other student profiles.' }, 403);
  }
  return c.redirect('/api/student/home');
});

app.get('/api/student/peers', (c) => c.json({ error: 'Access denied: peer profiles are private.' }, 403));

app.get('/api/student/home', async (c) => {
  const db = c.env.DB;
  const studentId = c.get('user')!.linkedStudentId;
  if (!studentId) return c.json({ error: 'Student profile not linked' }, 404);
  const today = todayISO();

  const profile = await db.prepare(`SELECT id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone FROM students WHERE id = ?`).bind(studentId).first();
  const batches = (
    await db
      .prepare(
        `SELECT b.id, b.code, b.name, b.courses_json, b.days, b.start_time, b.end_time, b.room, t.name as teacher_name
         FROM student_batches sb JOIN batches b ON b.id = sb.batch_id LEFT JOIN teachers t ON t.id = b.teacher_id
         WHERE sb.student_id = ? ORDER BY b.start_time ASC`
      )
      .bind(studentId)
      .all<Record<string, unknown>>()
  ).results;

  const attendanceHistory = (
    await db
      .prepare(
        `SELECT ar.id, ar.batch_id, b.name as batch_name, ar.date, ar.status, ar.source, ar.distance_m, ar.marked_at
         FROM attendance_records ar JOIN batches b ON b.id = ar.batch_id
         WHERE ar.student_id = ? ORDER BY ar.date DESC, ar.marked_at DESC LIMIT 40`
      )
      .bind(studentId)
      .all<{ status: string }>()
  ).results;

  const totalAtt = attendanceHistory.length;
  const presentAtt = attendanceHistory.filter((a) => a.status === 'present' || a.status === 'late').length;
  const attendancePercentage = totalAtt > 0 ? Math.round((presentAtt / totalAtt) * 100) : 100;

  const batchIds = batches.map((b) => String(b.id));
  const placeholders = batchIds.map(() => '?').join(',');

  await db
    .prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`)
    .bind(new Date().toISOString(), today)
    .run();

  const activeQrSessions =
    batchIds.length > 0
      ? (
          await db
            .prepare(
              `SELECT q.id, q.batch_id, b.name as batch_name, b.code as batch_code, q.date,
                      q.campus_lat, q.campus_lng, q.radius_m, q.started_at,
                      (SELECT ar.status FROM attendance_records ar WHERE ar.batch_id = q.batch_id AND ar.student_id = ? AND ar.date = q.date) as my_status
               FROM qr_sessions q JOIN batches b ON b.id = q.batch_id
               WHERE q.date = ? AND q.status = 'active' AND q.batch_id IN (${placeholders})`
            )
            .bind(studentId, today, ...batchIds)
            .all()
        ).results
      : [];

  const tests = await buildStudentTestRows(db, studentId);

  const homework =
    batchIds.length > 0
      ? (
          await db
            .prepare(
              `SELECT h.*, b.name as batch_name, COALESCE(hs.status, 'pending') as my_status, hs.note as my_note, hs.submitted_at
               FROM homework h JOIN batches b ON b.id = h.batch_id
               LEFT JOIN homework_submissions hs ON hs.homework_id = h.id AND hs.student_id = ?
               WHERE h.batch_id IN (${placeholders}) ORDER BY h.due_date ASC`
            )
            .bind(studentId, ...batchIds)
            .all()
        ).results
      : [];

  const notes =
    batchIds.length > 0
      ? (
          await db
            .prepare(`SELECT sn.*, b.name as batch_name FROM study_notes sn LEFT JOIN batches b ON b.id = sn.batch_id WHERE sn.batch_id IS NULL OR sn.batch_id IN (${placeholders}) ORDER BY sn.created_at DESC`)
            .bind(...batchIds)
            .all()
        ).results
      : (await db.prepare(`SELECT sn.*, NULL as batch_name FROM study_notes sn WHERE sn.batch_id IS NULL ORDER BY sn.created_at DESC`).all()).results;

  const notices =
    batchIds.length > 0
      ? (
          await db
            .prepare(`SELECT n.*, b.name as batch_name FROM notices n LEFT JOIN batches b ON b.id = n.batch_id WHERE n.batch_id IS NULL OR n.batch_id IN (${placeholders}) ORDER BY n.created_at DESC`)
            .bind(...batchIds)
            .all()
        ).results
      : (await db.prepare(`SELECT n.*, NULL as batch_name FROM notices n WHERE n.batch_id IS NULL ORDER BY n.created_at DESC`).all()).results;

  const timetable =
    batchIds.length > 0
      ? (
          await db
            .prepare(`SELECT ts.*, b.name as batch_name, b.code as batch_code FROM timetable_slots ts JOIN batches b ON b.id = ts.batch_id WHERE ts.batch_id IN (${placeholders}) ORDER BY ts.start_time ASC`)
            .bind(...batchIds)
            .all()
        ).results
      : [];

  const holidays = (await db.prepare(`SELECT * FROM holidays ORDER BY date ASC`).all()).results;
  const settings = await db.prepare(`SELECT campus_lat, campus_lng, geofence_radius_m, name, hours, phone FROM institute_settings WHERE id = 1`).first();

  return c.json({
    profile,
    batches: batches.map((b) => ({ ...b, courses: JSON.parse(String(b.courses_json)) })),
    attendancePercentage,
    attendanceHistory,
    activeQrSessions,
    tests,
    homework,
    notes,
    notices,
    timetable,
    holidays,
    campusSettings: settings,
  });
});

app.post('/api/student/scan', async (c) => {
  const db = c.env.DB;
  const studentId = c.get('user')!.linkedStudentId;
  if (!studentId) return c.json({ error: 'Student profile not found' }, 401);
  const body = (await c.req.json().catch(() => ({}))) as { sessionId?: string; sessionCode?: string; lat?: number; lng?: number; mode?: string };
  const today = todayISO();

  await db
    .prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`)
    .bind(new Date().toISOString(), today)
    .run();

  const session = body.sessionId
    ? await db.prepare(`SELECT q.*, b.name as batch_name FROM qr_sessions q JOIN batches b ON b.id = q.batch_id WHERE q.id = ? AND q.date = ? AND q.status = 'active'`).bind(body.sessionId, today).first<Record<string, unknown>>()
    : body.sessionCode
      ? await db.prepare(`SELECT q.*, b.name as batch_name FROM qr_sessions q JOIN batches b ON b.id = q.batch_id WHERE UPPER(q.session_code) = UPPER(?) AND q.date = ? AND q.status = 'active'`).bind(body.sessionCode.trim(), today).first<Record<string, unknown>>()
      : null;

  if (!session) return c.json({ error: 'No active QR attendance session found for today.' }, 404);
  if (!isDemoModeEnabled(c.env)) {
    const submittedCode = String(body.sessionCode || '').trim().toUpperCase();
    const expectedCode = String(session.session_code || '').trim().toUpperCase();
    if (!submittedCode) {
      return c.json({ error: 'Enter or scan today’s live classroom QR code to mark attendance.' }, 400);
    }
    if (!safeEqualString(submittedCode, expectedCode)) {
      return c.json({ error: 'Invalid or expired classroom QR code. Please scan the latest QR shown in class.' }, 403);
    }
  }
  const enrolled = await db.prepare(`SELECT 1 FROM student_batches WHERE student_id = ? AND batch_id = ?`).bind(studentId, String(session.batch_id)).first();
  if (!enrolled) return c.json({ error: 'You are not enrolled in this batch.' }, 403);

  const campusLat = Number(session.campus_lat);
  const campusLng = Number(session.campus_lng);
  const radiusM = Number(session.radius_m);

  let scanLat: number;
  let scanLng: number;
  if (body.mode === 'outside_campus') {
    scanLat = campusLat + 0.0145;
    scanLng = campusLng + 0.0082;
  } else if (body.mode === 'inside_campus') {
    if (!isDemoModeEnabled(c.env)) {
      return c.json({ error: 'Simulated campus scan is disabled in production. Use device GPS.' }, 403);
    }
    scanLat = campusLat + 0.00012;
    scanLng = campusLng + 0.0001;
  } else if (
    typeof body.lat === 'number' &&
    typeof body.lng === 'number' &&
    Number.isFinite(body.lat) &&
    Number.isFinite(body.lng) &&
    body.lat >= -90 &&
    body.lat <= 90 &&
    body.lng >= -180 &&
    body.lng <= 180
  ) {
    scanLat = body.lat;
    scanLng = body.lng;
  } else {
    return c.json({ error: 'Valid GPS coordinates (lat, lng) are required to scan campus QR.' }, 400);
  }

  const distanceM = haversineMeters(scanLat, scanLng, campusLat, campusLng);
  if (distanceM > radiusM) {
    return c.json(
      {
        rejected: true,
        distanceMeters: distanceM,
        maxRadiusMeters: radiusM,
        error: `Scan rejected: you are ${distanceM.toLocaleString('en-IN')}m away from campus (allowed radius: ${radiusM}m).`,
      },
      403
    );
  }

  const student = (await db.prepare(`SELECT id, name, parent_name, parent_phone FROM students WHERE id = ?`).bind(studentId).first<{ id: string; name: string; parent_name: string; parent_phone: string }>())!;
  const now = new Date().toISOString();
  const existing = await db.prepare(`SELECT id FROM attendance_records WHERE batch_id = ? AND student_id = ? AND date = ?`).bind(String(session.batch_id), studentId, String(session.date)).first<{ id: string }>();

  if (existing) {
    await db.prepare(`UPDATE attendance_records SET status = 'present', source = 'qr', qr_session_id = ?, distance_m = ?, marked_at = ? WHERE id = ?`).bind(String(session.id), distanceM, now, existing.id).run();
  } else {
    await db.prepare(`INSERT INTO attendance_records (id, batch_id, student_id, date, status, source, qr_session_id, distance_m, marked_at) VALUES (?, ?, ?, ?, 'present', 'qr', ?, ?, ?)`).bind(uid('att'), String(session.batch_id), studentId, String(session.date), String(session.id), distanceM, now).run();
  }

  await createAlert(db, studentId, 'attendance', `Checked In: ${session.batch_name}`, `${student.name} checked in via Campus QR (${distanceM}m from campus).`);
  await recordWhatsApp(db, `${student.parent_name} (Parent of ${student.name})`, student.parent_phone, 'attendance_checkin', `Laasya Innovations: ${student.name} checked in for ${session.batch_name} via Campus QR.`);
  return c.json({ accepted: true, batchName: session.batch_name, distanceMeters: distanceM, markedAt: now });
});

app.post('/api/student/homework/:homeworkId/submit', async (c) => {
  const db = c.env.DB;
  const studentId = c.get('user')!.linkedStudentId;
  if (!studentId) return c.json({ error: 'Student not found' }, 401);
  const homeworkId = c.req.param('homeworkId');
  const hw = await db
    .prepare(`SELECT id, batch_id FROM homework WHERE id = ?`)
    .bind(homeworkId)
    .first<{ id: string; batch_id: string }>();
  if (!hw) return c.json({ error: 'Homework assignment not found.' }, 404);
  const enrolled = await db
    .prepare(`SELECT 1 FROM student_batches WHERE student_id = ? AND batch_id = ?`)
    .bind(studentId, hw.batch_id)
    .first();
  if (!enrolled) return c.json({ error: 'Access denied: you are not enrolled in this batch.' }, 403);
  const body = (await c.req.json().catch(() => ({}))) as { note?: string };
  await db
    .prepare(
      `INSERT INTO homework_submissions (homework_id, student_id, status, note, submitted_at) VALUES (?, ?, 'submitted', ?, ?)
       ON CONFLICT(homework_id, student_id) DO UPDATE SET status = 'submitted', note = excluded.note, submitted_at = excluded.submitted_at`
    )
    .bind(homeworkId, studentId, String(body.note || 'Completed'), new Date().toISOString())
    .run();
  return c.json({ ok: true });
});

// Parent routes (strict linked-child isolation)
app.use('/api/parent/*', async (c, next) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Authentication required' }, 401);
  if (user.role !== 'parent') return c.json({ error: 'Access denied: parent role required' }, 403);
  if (user.mustChangePassword) {
    return c.json({ error: 'Password change required before accessing portal.', mustChangePassword: true }, 403);
  }
  await next();
});

app.get('/api/parent/home', async (c) => {
  const db = c.env.DB;
  const parentId = c.get('user')!.id;
  const children = (
    await db
      .prepare(`SELECT s.id, s.roll_no, s.name, s.phone, s.email, s.join_date FROM parent_children pc JOIN students s ON s.id = pc.student_id WHERE pc.parent_user_id = ? ORDER BY s.roll_no ASC`)
      .bind(parentId)
      .all<{ id: string; roll_no: string; name: string; phone: string; email: string; join_date: string }>()
  ).results;

  if (children.length === 0) return c.json({ children: [], selectedChild: null });
  const requestedChildId = c.req.query('childId') || children[0].id;
  if (!children.some((ch) => ch.id === requestedChildId)) {
    return c.json({ error: 'Access denied: child is not linked to your parent account.' }, 403);
  }
  const child = children.find((ch) => ch.id === requestedChildId)!;
  const batches = (
    await db
      .prepare(`SELECT b.id, b.code, b.name, b.courses_json, b.days, b.start_time, b.end_time, b.room, t.name as teacher_name FROM student_batches sb JOIN batches b ON b.id = sb.batch_id LEFT JOIN teachers t ON t.id = b.teacher_id WHERE sb.student_id = ?`)
      .bind(child.id)
      .all<Record<string, unknown>>()
  ).results;

  const alerts = (await db.prepare(`SELECT * FROM alerts WHERE student_id = ? ORDER BY created_at DESC LIMIT 20`).bind(child.id).all()).results;
  const attendanceHistory = (
    await db
      .prepare(`SELECT ar.*, b.name as batch_name FROM attendance_records ar JOIN batches b ON b.id = ar.batch_id WHERE ar.student_id = ? ORDER BY ar.date DESC, ar.marked_at DESC LIMIT 30`)
      .bind(child.id)
      .all<{ status: string }>()
  ).results;

  const presentCount = attendanceHistory.filter((a) => a.status === 'present' || a.status === 'late').length;
  const attendancePercentage = attendanceHistory.length > 0 ? Math.round((presentCount / attendanceHistory.length) * 100) : 100;
  const invoices = (
    await db
      .prepare(`SELECT fi.*, b.name as batch_name FROM fee_invoices fi JOIN batches b ON b.id = fi.batch_id WHERE fi.student_id = ? ORDER BY CASE fi.status WHEN 'due' THEN 0 WHEN 'rejected' THEN 1 WHEN 'pending_verification' THEN 2 ELSE 3 END, fi.due_date DESC`)
      .bind(child.id)
      .all()
  ).results;

  const tests = await buildStudentTestRows(db, child.id);
  const report = await buildStudentProgressReport(db, child.id, currentMonthISO());
  const batchIds = batches.map((b) => String(b.id));
  const placeholders = batchIds.map(() => '?').join(',');

  const notices =
    batchIds.length > 0
      ? (await db.prepare(`SELECT n.*, b.name as batch_name FROM notices n LEFT JOIN batches b ON b.id = n.batch_id WHERE n.batch_id IS NULL OR n.batch_id IN (${placeholders}) ORDER BY n.created_at DESC`).bind(...batchIds).all()).results
      : (await db.prepare(`SELECT n.*, NULL as batch_name FROM notices n WHERE n.batch_id IS NULL ORDER BY n.created_at DESC`).all()).results;
  const homework =
    batchIds.length > 0
      ? (await db.prepare(`SELECT h.*, b.name as batch_name, COALESCE(hs.status, 'pending') as my_status FROM homework h JOIN batches b ON b.id = h.batch_id LEFT JOIN homework_submissions hs ON hs.homework_id = h.id AND hs.student_id = ? WHERE h.batch_id IN (${placeholders}) ORDER BY h.due_date ASC`).bind(child.id, ...batchIds).all()).results
      : [];
  const timetable =
    batchIds.length > 0
      ? (await db.prepare(`SELECT ts.*, b.name as batch_name FROM timetable_slots ts JOIN batches b ON b.id = ts.batch_id WHERE ts.batch_id IN (${placeholders}) ORDER BY ts.start_time ASC`).bind(...batchIds).all()).results
      : [];
  const institute = await db.prepare(`SELECT name, upi_id, phone, address, brand_color, logo_data_url FROM institute_settings WHERE id = 1`).first();

  return c.json({
    children,
    selectedChild: {
      ...child,
      batches: batches.map((b) => ({ ...b, courses: JSON.parse(String(b.courses_json)) })),
    },
    alerts,
    attendancePercentage,
    attendanceHistory,
    invoices,
    tests,
    report,
    notices,
    homework,
    timetable,
    institute,
  });
});

app.post('/api/parent/fees/:invoiceId/pay-upi', async (c) => {
  const db = c.env.DB;
  const user = c.get('user')!;
  const inv = await db
    .prepare(`SELECT fi.*, s.name as student_name FROM fee_invoices fi JOIN students s ON s.id = fi.student_id WHERE fi.id = ?`)
    .bind(c.req.param('invoiceId'))
    .first<{ id: string; student_id: string; student_name: string; amount: number; status: string }>();

  if (!inv) return c.json({ error: 'Invoice not found' }, 404);
  const linked = await db.prepare(`SELECT 1 FROM parent_children WHERE parent_user_id = ? AND student_id = ?`).bind(user.id, inv.student_id).first();
  if (!linked) return c.json({ error: 'Access denied: invoice does not belong to your child.' }, 403);
  if (inv.status === 'paid') {
    return c.json({ error: 'This invoice is already paid and verified.' }, 409);
  }

  const body = (await c.req.json().catch(() => ({}))) as { utr?: string };
  const utr = String(body.utr || '').trim() || generateUtrCode();
  const now = new Date().toISOString();

  await db.prepare(`UPDATE fee_invoices SET status = 'pending_verification', payment_method = 'UPI', utr = ?, paid_at = ?, rejection_reason = NULL WHERE id = ?`).bind(utr, now, inv.id).run();
  await db
    .prepare(`INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at) VALUES (?, ?, 'submitted_upi', ?, 'pending_verification', ?, 'parent', ?, ?, ?)`)
    .bind(uid('aud'), inv.id, inv.status, user.name, utr, 'UPI payment submitted by parent', now)
    .run();
  await createAlert(db, inv.student_id, 'fee', 'UPI Payment Submitted', `UPI payment of Rs. ${inv.amount} (${utr}) submitted for ${inv.student_name}. Awaiting Owner verification.`);
  return c.json({ ok: true, utr, status: 'pending_verification' });
});

app.post('/api/parent/alerts/:alertId/read', async (c) => {
  const db = c.env.DB;
  const user = c.get('user')!;
  const alert = await db.prepare(`SELECT student_id FROM alerts WHERE id = ?`).bind(c.req.param('alertId')).first<{ student_id: string }>();
  if (!alert) return c.json({ error: 'Access denied' }, 403);
  const linked = await db.prepare(`SELECT 1 FROM parent_children WHERE parent_user_id = ? AND student_id = ?`).bind(user.id, alert.student_id).first();
  if (!linked) return c.json({ error: 'Access denied' }, 403);
  await db.prepare(`UPDATE alerts SET is_read = 1 WHERE id = ?`).bind(c.req.param('alertId')).run();
  return c.json({ ok: true });
});

// Fallback to Cloudflare Workers Static Assets (SPA)
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
