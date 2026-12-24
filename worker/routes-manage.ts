import { Hono } from 'hono';
import QRCode from 'qrcode';
import {
  computeGrade,
  currentMonthISO,
  hashPassword,
  normalizeLoginId,
  todayISO,
  uid,
  verifyPassword,
} from './db';
import {
  buildStudentProgressReport,
  createAlert,
  escapeHtml,
  generateReceiptNo,
  generateSessionCode,
  getB2Config,
  getLiveRegistrationState,
  parseCookies,
  recordWhatsApp,
  safeEqualString,
  sendResendEmail,
  triggerB2AutoSync,
  uploadSnapshotToB2,
  type Env,
  type SessionUser,
} from './helpers';
import { authorizeB2, uploadToB2 } from '../shared/b2';

const ENQUIRY_STATUSES = ['New', 'Demo Booked', 'Contacted', 'Enrolled', 'Closed'] as const;

async function nextRollNo(db: D1Database): Promise<string> {
  const year = new Date().getUTCFullYear();
  const prefix = `LI-${year}-`;
  const rows = (await db.prepare(`SELECT roll_no FROM students WHERE roll_no LIKE ?`).bind(`${prefix}%`).all<{ roll_no: string }>()).results;
  let maxSeq = 0;
  for (const r of rows) {
    const tail = r.roll_no.slice(prefix.length);
    const n = Number.parseInt(tail, 10);
    if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export function registerManageRoutes(
  app: Hono<{ Bindings: Env; Variables: { user: SessionUser | null } }>
) {
  app.use('/api/manage/*', async (c, next) => {
    const user = c.get('user');
    if (!user) return c.json({ error: 'Authentication required' }, 401);
    if (user.role !== 'owner') {
      return c.json({ error: 'Access denied: Admin role required' }, 403);
    }
    if (user.mustChangePassword) {
      return c.json({ error: 'Password change required before accessing admin portal.', mustChangePassword: true }, 403);
    }
    await next();
  });

  app.get('/api/manage/notifications', async (c) => {
    const nowIso = new Date().toISOString();
    const studentOtps = (
      await c.env.DB.prepare(
        `SELECT id, target_name as studentName, target_mobile as mobile, target_email as email,
                otp_code as otpCode, delivered_to as deliveredTo, expires_at as expiresAt, created_at as createdAt
         FROM password_reset_otps
         WHERE role = 'student' AND used = 0 AND expires_at > ?
         ORDER BY created_at DESC`
      )
        .bind(nowIso)
        .all()
    ).results;
    const pendingRaw = (
      await c.env.DB.prepare(
        `SELECT id, name, phone, email, parent_name as parentName, parent_phone as parentPhone,
                courses_json, batch_ids_json, created_at as createdAt
         FROM live_registrations WHERE status = 'pending' ORDER BY created_at DESC`
      ).all<Record<string, unknown>>()
    ).results;
    const pendingLiveRegistrations = pendingRaw.map((r) => ({
      ...r,
      courses: JSON.parse(String(r.courses_json || '[]')),
      batchIds: JSON.parse(String(r.batch_ids_json || '[]')),
    }));
    return c.json({
      studentOtps,
      pendingLiveRegistrations,
      pendingLiveRegistrationsCount: pendingLiveRegistrations.length,
    });
  });

  app.get('/api/manage/dashboard', async (c) => {
    const db = c.env.DB;
    const today = todayISO();
    const month = currentMonthISO();
    await db
      .prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`)
      .bind(new Date().toISOString(), today)
      .run();
    const dayName = new Date(today + 'T00:00:00Z').toLocaleDateString('en-US', {
      weekday: 'long',
      timeZone: 'UTC',
    });

    const batches = (
      await db
        .prepare(
          `SELECT b.*, t.name as teacher_name,
                  (SELECT COUNT(*) FROM student_batches sb WHERE sb.batch_id = b.id) as enrolled_count
           FROM batches b
           LEFT JOIN teachers t ON t.id = b.teacher_id
           WHERE b.status = 'Active'
           ORDER BY b.start_time ASC`
        )
        .all<Record<string, unknown>>()
    ).results;

    const todayClasses = [];
    for (const b of batches) {
      const att = (
        await db
          .prepare(`SELECT status, COUNT(*) as cnt FROM attendance_records WHERE batch_id = ? AND date = ? GROUP BY status`)
          .bind(String(b.id), today)
          .all<{ status: string; cnt: number }>()
      ).results;
      const activeQr = await db
        .prepare(`SELECT id, session_code, started_at FROM qr_sessions WHERE batch_id = ? AND date = ? AND status = 'active'`)
        .bind(String(b.id), today)
        .first<{ id: string; session_code: string; started_at: string }>();
      todayClasses.push({
        id: b.id,
        code: b.code,
        name: b.name,
        courses: JSON.parse(String(b.courses_json)),
        teacherName: b.teacher_name,
        startTime: b.start_time,
        endTime: b.end_time,
        room: b.room,
        enrolledCount: b.enrolled_count,
        presentCount: att.find((a) => a.status === 'present')?.cnt ?? 0,
        lateCount: att.find((a) => a.status === 'late')?.cnt ?? 0,
        absentCount: att.find((a) => a.status === 'absent')?.cnt ?? 0,
        activeQr: activeQr || null,
      });
    }

    const absentToday = (
      await db
        .prepare(
          `SELECT ar.id, ar.batch_id, b.name as batch_name, s.id as student_id, s.roll_no, s.name as student_name,
                  s.parent_name, s.parent_phone, ar.marked_at
           FROM attendance_records ar
           JOIN students s ON s.id = ar.student_id
           JOIN batches b ON b.id = ar.batch_id
           WHERE ar.date = ? AND ar.status = 'absent'
           ORDER BY ar.marked_at DESC`
        )
        .bind(today)
        .all()
    ).results;

    const feesCollectedRow = await db
      .prepare(`SELECT COALESCE(SUM(amount), 0) as total FROM fee_invoices WHERE status = 'paid' AND (month = ? OR verified_at LIKE ?)`)
      .bind(month, `${month}%`)
      .first<{ total: number }>();

    const pendingFeesCountRow = await db
      .prepare(`SELECT COUNT(*) as cnt FROM fee_invoices WHERE status = 'pending_verification'`)
      .first<{ cnt: number }>();

    const dueFeesRow = await db
      .prepare(`SELECT COALESCE(SUM(amount), 0) as total, COUNT(*) as cnt FROM fee_invoices WHERE status = 'due'`)
      .first<{ total: number; cnt: number }>();

    const pendingPayments = (
      await db
        .prepare(
          `SELECT fi.*, s.name as student_name, s.roll_no, s.parent_name, b.name as batch_name
           FROM fee_invoices fi
           JOIN students s ON s.id = fi.student_id
           JOIN batches b ON b.id = fi.batch_id
           WHERE fi.status = 'pending_verification'
           ORDER BY fi.paid_at DESC`
        )
        .all()
    ).results;

    const newEnquiries = (
      await db
        .prepare(`SELECT * FROM enquiries WHERE status IN ('New', 'Demo Booked') ORDER BY created_at DESC LIMIT 5`)
        .all<Record<string, unknown>>()
    ).results;

    const draftTests = (
      await db
        .prepare(`SELECT t.*, b.name as batch_name FROM tests t JOIN batches b ON b.id = t.batch_id WHERE t.status = 'draft'`)
        .all()
    ).results;

    const totalStudents =
      (await db.prepare(`SELECT COUNT(*) as cnt FROM students WHERE status = 'Active'`).first<{ cnt: number }>())?.cnt ?? 0;
    const liveRegSettings = await db
      .prepare(`SELECT live_registration_enabled, live_registration_expires_at FROM institute_settings WHERE id = 1`)
      .first<{ live_registration_enabled?: number | null; live_registration_expires_at?: string | null }>();
    const pendingLiveRegCount =
      (
        await db
          .prepare(`SELECT COUNT(*) as cnt FROM live_registrations WHERE status = 'pending'`)
          .first<{ cnt: number }>()
      )?.cnt ?? 0;

    return c.json({
      today,
      dayName,
      isSundayClosed: dayName === 'Sunday',
      metrics: {
        totalStudents,
        activeBatches: batches.length,
        feesCollectedMonth: feesCollectedRow?.total ?? 0,
        pendingVerificationCount: pendingFeesCountRow?.cnt ?? 0,
        dueFeesTotal: dueFeesRow?.total ?? 0,
        dueFeesCount: dueFeesRow?.cnt ?? 0,
        absentTodayCount: absentToday.length,
        pendingLiveRegistrationsCount: pendingLiveRegCount,
      },
      liveRegistration: {
        ...getLiveRegistrationState(liveRegSettings),
        pendingCount: pendingLiveRegCount,
      },
      todayClasses,
      absentToday,
      pendingPayments,
      newEnquiries: newEnquiries.map((e) => ({ ...e, courses: JSON.parse(String(e.courses_json)) })),
      draftTests,
    });
  });

  // 30-Day Live Student Self-Registration Queue & Toggle
  app.get('/api/manage/live-registrations', async (c) => {
    const db = c.env.DB;
    const settings = await db
      .prepare(`SELECT live_registration_enabled, live_registration_expires_at FROM institute_settings WHERE id = 1`)
      .first<{ live_registration_enabled?: number | null; live_registration_expires_at?: string | null }>();
    const rows = (
      await db
        .prepare(`SELECT * FROM live_registrations ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC`)
        .all<Record<string, unknown>>()
    ).results;
    const batches = (
      await db
        .prepare(`SELECT id, code, name, start_time, end_time, monthly_fee, courses_json FROM batches WHERE status = 'Active' ORDER BY start_time ASC`)
        .all<Record<string, unknown>>()
    ).results;
    const mapped: Array<Record<string, unknown> & { status: string; batchIds: string[]; courses: string[] }> = rows.map(
      (r) => ({
        ...r,
        status: String(r.status || 'pending'),
        batchIds: JSON.parse(String(r.batch_ids_json || '[]')) as string[],
        courses: JSON.parse(String(r.courses_json || '[]')) as string[],
      })
    );
    return c.json({
      liveRegistration: getLiveRegistrationState(settings),
      pending: mapped.filter((r) => r.status === 'pending'),
      approved: mapped.filter((r) => r.status === 'approved'),
      batches: batches.map((b) => ({ ...b, courses: JSON.parse(String(b.courses_json || '[]')) })),
    });
  });

  app.post('/api/manage/live-registrations/toggle', async (c) => {
    const db = c.env.DB;
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean; resetWindow30Days?: boolean };
    const enabled = Boolean(body.enabled);
    const resetWindow30Days = Boolean(body.resetWindow30Days);
    const current = await db
      .prepare(`SELECT live_registration_expires_at FROM institute_settings WHERE id = 1`)
      .first<{ live_registration_expires_at?: string | null }>();
    let nextExpiresAt = current?.live_registration_expires_at || null;
    if (enabled) {
      const currentExpMs = nextExpiresAt ? new Date(nextExpiresAt).getTime() : 0;
      if (resetWindow30Days || !nextExpiresAt || Number.isNaN(currentExpMs) || currentExpMs <= Date.now()) {
        nextExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      }
    }
    await db
      .prepare(`UPDATE institute_settings SET live_registration_enabled = ?, live_registration_expires_at = ? WHERE id = 1`)
      .bind(enabled ? 1 : 0, nextExpiresAt)
      .run();
    const updated = await db
      .prepare(`SELECT live_registration_enabled, live_registration_expires_at FROM institute_settings WHERE id = 1`)
      .first<{ live_registration_enabled?: number | null; live_registration_expires_at?: string | null }>();
    triggerB2AutoSync(db, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({ ok: true, liveRegistration: getLiveRegistrationState(updated) });
  });

  app.put('/api/manage/live-registrations/:id', async (c) => {
    const db = c.env.DB;
    const regId = c.req.param('id');
    const reg = await db.prepare(`SELECT * FROM live_registrations WHERE id = ?`).bind(regId).first<Record<string, unknown>>();
    if (!reg) return c.json({ error: 'Live registration entry not found.' }, 404);
    if (reg.status === 'approved') {
      return c.json({ error: 'Approved registrations can be edited from the Students page.' }, 409);
    }

    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const cleanName = String(body.name || '').trim();
    const cleanPhone = normalizeLoginId(String(body.phone || ''));
    const cleanParentName = String(body.parentName || '').trim();
    const cleanParentPhone = normalizeLoginId(String(body.parentPhone || ''));
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanQualification = String(body.qualificationOrSchool || '').trim();
    const cleanAddress = String(body.address || '').trim();
    const cleanNotes = String(body.notes || '').trim();

    if (!cleanName) {
      return c.json({ error: 'Student full name is required.' }, 400);
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      return c.json({ error: 'Enter a valid 10-digit student mobile number.' }, 400);
    }
    if (!cleanParentName) {
      return c.json({ error: 'Parent / Guardian name is required.' }, 400);
    }
    if (!/^\d{10}$/.test(cleanParentPhone)) {
      return c.json({ error: 'Enter a valid 10-digit parent/guardian mobile number.' }, 400);
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return c.json({ error: 'Enter a valid email address or leave it blank.' }, 400);
    }

    const parentLoginId = `P${cleanPhone}`;
    const dupUser = await db
      .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?) OR LOWER(login_id) = LOWER(?)`)
      .bind(cleanPhone, parentLoginId)
      .first();
    if (dupUser) {
      return c.json({ error: `Mobile Login ID "${cleanPhone}" or "${parentLoginId}" already exists in Students/Users.` }, 409);
    }
    const dupPending = await db
      .prepare(`SELECT id FROM live_registrations WHERE id != ? AND status = 'pending' AND phone = ?`)
      .bind(regId, cleanPhone)
      .first();
    if (dupPending) {
      return c.json({ error: `Another pending live registration already uses mobile "${cleanPhone}".` }, 409);
    }

    const rawCourses = Array.isArray(body.courses) ? body.courses : [];
    const cleanCourses = Array.from(
      new Set(rawCourses.map((x) => String(x || '').trim()).filter(Boolean))
    );

    const rawBatchIds = Array.isArray(body.batchIds) ? body.batchIds : [];
    const validBatchIds: string[] = [];
    for (const bid of Array.from(new Set(rawBatchIds.map((x) => String(x || '').trim()).filter(Boolean)))) {
      if (await db.prepare(`SELECT id FROM batches WHERE id = ?`).bind(bid).first()) {
        validBatchIds.push(bid);
      }
    }
    if (validBatchIds.length === 0 && cleanCourses.length === 0) {
      return c.json({ error: 'Select at least one course or batch.' }, 400);
    }

    await db
      .prepare(
        `UPDATE live_registrations
         SET name = ?, phone = ?, email = ?, parent_name = ?, parent_phone = ?,
             batch_ids_json = ?, courses_json = ?, address = ?, qualification_or_school = ?, notes = ?
         WHERE id = ?`
      )
      .bind(
        cleanName,
        cleanPhone,
        cleanEmail,
        cleanParentName,
        cleanParentPhone,
        JSON.stringify(validBatchIds),
        JSON.stringify(cleanCourses),
        cleanAddress,
        cleanQualification,
        cleanNotes,
        regId
      )
      .run();

    triggerB2AutoSync(db, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({ ok: true });
  });

  app.post('/api/manage/live-registrations/:id/approve', async (c) => {
    const db = c.env.DB;
    const regId = c.req.param('id');
    const reg = await db.prepare(`SELECT * FROM live_registrations WHERE id = ?`).bind(regId).first<Record<string, unknown>>();
    if (!reg) return c.json({ error: 'Live registration entry not found.' }, 404);
    if (reg.status === 'approved') return c.json({ error: 'This student registration has already been approved.' }, 409);

    const mobile = normalizeLoginId(String(reg.phone || ''));
    if (!/^\d{10}$/.test(mobile)) {
      return c.json({ error: 'Registration does not have a valid 10-digit mobile number.' }, 400);
    }
    const parentLoginId = `P${mobile}`;
    const dupUser = await db
      .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?) OR LOWER(login_id) = LOWER(?)`)
      .bind(mobile, parentLoginId)
      .first();
    if (dupUser) {
      return c.json({ error: `Mobile Login ID "${mobile}" or "${parentLoginId}" already exists in Students/Users.` }, 409);
    }

    const body = (await c.req.json().catch(() => ({}))) as { batchIds?: unknown[]; generateInvoice?: boolean };
    const requestedBatchIds = Array.isArray(body.batchIds)
      ? body.batchIds.map(String)
      : (JSON.parse(String(reg.batch_ids_json || '[]')) as string[]);
    const validBatchIds: string[] = [];
    for (const bid of requestedBatchIds) {
      if (await db.prepare(`SELECT id FROM batches WHERE id = ?`).bind(bid).first()) {
        validBatchIds.push(bid);
      }
    }

    const studentId = uid('stu');
    const rollNo = await nextRollNo(db);
    const today = todayISO();
    const defaultTempPassword = mobile.slice(-4);
    const cleanEmail = String(reg.email || '').trim().toLowerCase();
    const pName = String(reg.parent_name || '').trim() || `${String(reg.name).trim()} (Parent)`;
    const pPhone = String(reg.parent_phone || '').trim() || mobile;

    await db
      .prepare(
        `INSERT INTO students (id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone, parent_email)
         VALUES (?, ?, ?, ?, ?, ?, 'Active', ?, ?, '')`
      )
      .bind(studentId, rollNo, String(reg.name).trim(), mobile, cleanEmail, today, pName, pPhone)
      .run();

    const generateInvoice = Boolean(body.generateInvoice);
    for (const bid of validBatchIds) {
      await db.prepare(`INSERT OR IGNORE INTO student_batches (student_id, batch_id) VALUES (?, ?)`).bind(studentId, bid).run();
      if (generateInvoice) {
        const b = await db.prepare(`SELECT id, name, monthly_fee FROM batches WHERE id = ?`).bind(bid).first<{ id: string; name: string; monthly_fee: number }>();
        if (b) {
          const month = currentMonthISO();
          await db
            .prepare(`INSERT INTO fee_invoices (id, student_id, batch_id, title, month, amount, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'due')`)
            .bind(uid('inv'), studentId, b.id, `Tuition Fee - ${b.name}`, month, b.monthly_fee, `${month}-20`)
            .run();
        }
      }
    }

    const tempHash = hashPassword(defaultTempPassword);
    await db
      .prepare(
        `INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id)
         VALUES (?, ?, ?, ?, 1, 'student', ?, ?, ?)`
      )
      .bind(uid('u'), mobile, cleanEmail, tempHash, String(reg.name).trim(), mobile, studentId)
      .run();

    const parentUserId = uid('u');
    await db
      .prepare(
        `INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id)
         VALUES (?, ?, '', ?, 1, 'parent', ?, ?, ?)`
      )
      .bind(parentUserId, parentLoginId, tempHash, pName, pPhone, studentId)
      .run();
    await db.prepare(`INSERT OR IGNORE INTO parent_children (parent_user_id, student_id) VALUES (?, ?)`).bind(parentUserId, studentId).run();

    await db
      .prepare(`UPDATE live_registrations SET status = 'approved', approved_student_id = ?, reviewed_at = ? WHERE id = ?`)
      .bind(studentId, new Date().toISOString(), regId)
      .run();

    triggerB2AutoSync(db, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({
      ok: true,
      studentId,
      rollNo,
      loginId: mobile,
      tempPassword: defaultTempPassword,
      parentLoginId,
      parentTempPassword: defaultTempPassword,
    });
  });

  app.delete('/api/manage/live-registrations/:id', async (c) => {
    const regId = c.req.param('id');
    const existing = await c.env.DB.prepare(`SELECT id FROM live_registrations WHERE id = ?`).bind(regId).first();
    if (!existing) return c.json({ error: 'Live registration entry not found.' }, 404);
    await c.env.DB.prepare(`DELETE FROM live_registrations WHERE id = ?`).bind(regId).run();
    triggerB2AutoSync(c.env.DB, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({ ok: true });
  });

  // Attendance & Live QR
  app.get('/api/manage/attendance', async (c) => {
    const db = c.env.DB;
    const today = todayISO();
    await db
      .prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`)
      .bind(new Date().toISOString(), today)
      .run();
    const date = c.req.query('date') || today;
    const batchId = c.req.query('batchId') || '';

    const batchesRaw = (
      await db
        .prepare(
          `SELECT b.id, b.code, b.name, b.courses_json, b.start_time, b.end_time, b.room, t.name as teacher_name,
                  (SELECT COUNT(*) FROM student_batches sb WHERE sb.batch_id = b.id) as enrolled_count
           FROM batches b LEFT JOIN teachers t ON t.id = b.teacher_id
           WHERE b.status = 'Active' ORDER BY b.start_time ASC`
        )
        .all<Record<string, unknown>>()
    ).results;
    const batches = batchesRaw.map((b) => ({
      ...b,
      courses: JSON.parse(String(b.courses_json || '[]')) as string[],
    }));
    const courses = Array.from(new Set(batches.flatMap((b) => b.courses)));

    const activeSessionsRaw = (
      await db
        .prepare(
          `SELECT q.*, b.name as batch_name, b.code as batch_code
           FROM qr_sessions q JOIN batches b ON b.id = q.batch_id
           WHERE q.date = ? AND q.status = 'active'`
        )
        .bind(date)
        .all<Record<string, unknown>>()
    ).results;

    const activeSessions = await Promise.all(
      activeSessionsRaw.map(async (s) => {
        const scannedStudents = (
          await db
            .prepare(
              `SELECT ar.student_id, st.name, st.roll_no, ar.marked_at, ar.distance_m, ar.source
               FROM attendance_records ar JOIN students st ON st.id = ar.student_id
               WHERE ar.batch_id = ? AND ar.date = ? AND ar.status IN ('present', 'late')
               ORDER BY ar.marked_at DESC`
            )
            .bind(String(s.batch_id), date)
            .all()
        ).results;

        const totalInBatch =
          (
            await db
              .prepare(`SELECT COUNT(*) as cnt FROM student_batches WHERE batch_id = ?`)
              .bind(String(s.batch_id))
              .first<{ cnt: number }>()
          )?.cnt ?? 0;

        const payload = JSON.stringify({
          type: 'LAASYA_QR_ATTENDANCE',
          sessionId: s.id,
          code: s.session_code,
          batchId: s.batch_id,
          date: s.date,
        });
        const qrSvg = await QRCode.toString(payload, { type: 'svg', margin: 1, width: 200 });

        return {
          ...s,
          qrSvg,
          scannedCount: scannedStudents.length,
          totalInBatch,
          scannedStudents,
        };
      })
    );

    const registerRaw = (
      batchId
        ? await db
            .prepare(
              `SELECT sb.batch_id, b.code as batch_code, b.name as batch_name, b.courses_json,
                      s.id as student_id, s.roll_no, s.name as student_name, s.parent_phone,
                      ar.status, ar.source, ar.distance_m, ar.marked_at
               FROM student_batches sb
               JOIN students s ON s.id = sb.student_id
               JOIN batches b ON b.id = sb.batch_id
               LEFT JOIN attendance_records ar ON ar.student_id = s.id AND ar.batch_id = sb.batch_id AND ar.date = ?
               WHERE sb.batch_id = ?
               ORDER BY s.roll_no ASC`
            )
            .bind(date, batchId)
            .all<Record<string, unknown>>()
        : await db
            .prepare(
              `SELECT sb.batch_id, b.code as batch_code, b.name as batch_name, b.courses_json,
                      s.id as student_id, s.roll_no, s.name as student_name, s.parent_phone,
                      ar.status, ar.source, ar.distance_m, ar.marked_at
               FROM student_batches sb
               JOIN students s ON s.id = sb.student_id
               JOIN batches b ON b.id = sb.batch_id
               LEFT JOIN attendance_records ar ON ar.student_id = s.id AND ar.batch_id = sb.batch_id AND ar.date = ?
               ORDER BY b.start_time ASC, s.roll_no ASC`
            )
            .bind(date)
            .all<Record<string, unknown>>()
    ).results;
    const register = registerRaw.map((r) => ({
      ...r,
      courses: JSON.parse(String(r.courses_json || '[]')) as string[],
    }));

    return c.json({ date, batches, courses, activeSessions, register });
  });

  app.post('/api/manage/attendance/qr/start', async (c) => {
    const db = c.env.DB;
    const body = (await c.req.json().catch(() => ({}))) as { batchId?: string; date?: string };
    if (!body.batchId) return c.json({ error: 'batchId is required' }, 400);
    const today = todayISO();
    const date = body.date || today;
    if (date !== today) {
      return c.json({ error: 'Live QR attendance can only be started for today.' }, 400);
    }

    await db
      .prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`)
      .bind(new Date().toISOString(), today)
      .run();

    const existing = await db
      .prepare(`SELECT id, session_code FROM qr_sessions WHERE batch_id = ? AND date = ? AND status = 'active'`)
      .bind(body.batchId, date)
      .first<{ id: string; session_code: string }>();
    if (existing) return c.json({ sessionId: existing.id, sessionCode: existing.session_code, alreadyActive: true });

    const settings = await db
      .prepare(`SELECT campus_lat, campus_lng, geofence_radius_m FROM institute_settings WHERE id = 1`)
      .first<{ campus_lat: number; campus_lng: number; geofence_radius_m: number }>();

    const id = uid('qr');
    const code = generateSessionCode();
    await db
      .prepare(
        `INSERT INTO qr_sessions (id, batch_id, session_code, date, status, campus_lat, campus_lng, radius_m, started_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`
      )
      .bind(
        id,
        body.batchId,
        code,
        date,
        settings?.campus_lat ?? 14.7245,
        settings?.campus_lng ?? 78.7322,
        settings?.geofence_radius_m ?? 150,
        new Date().toISOString()
      )
      .run();

    return c.json({ sessionId: id, sessionCode: code }, 201);
  });

  app.post('/api/manage/attendance/qr/:sessionId/rotate', async (c) => {
    const db = c.env.DB;
    const sessionId = c.req.param('sessionId');
    const today = todayISO();
    await db
      .prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`)
      .bind(new Date().toISOString(), today)
      .run();
    const session = await db
      .prepare(`SELECT id, session_code, date, status FROM qr_sessions WHERE id = ?`)
      .bind(sessionId)
      .first<{ id: string; session_code: string; date: string; status: string }>();
    if (!session || session.status !== 'active' || session.date !== today) {
      return c.json({ error: 'Active QR session for today not found' }, 404);
    }
    let nextCode = generateSessionCode();
    if (nextCode === session.session_code) {
      nextCode = generateSessionCode();
    }
    await db
      .prepare(`UPDATE qr_sessions SET session_code = ?, started_at = ? WHERE id = ?`)
      .bind(nextCode, new Date().toISOString(), session.id)
      .run();
    return c.json({ ok: true, sessionId: session.id, sessionCode: nextCode });
  });

  app.post('/api/manage/attendance/qr/:sessionId/close', async (c) => {
    const db = c.env.DB;
    const sessionId = c.req.param('sessionId');
    const session = await db
      .prepare(`SELECT q.*, b.name as batch_name FROM qr_sessions q JOIN batches b ON b.id = q.batch_id WHERE q.id = ?`)
      .bind(sessionId)
      .first<{ id: string; batch_id: string; batch_name: string; date: string; status: string }>();

    if (!session || session.status !== 'active') return c.json({ error: 'Active QR session not found' }, 404);

    const now = new Date().toISOString();
    await db.prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE id = ?`).bind(now, session.id).run();

    const missing = (
      await db
        .prepare(
          `SELECT s.id, s.name, s.parent_name, s.parent_phone
           FROM student_batches sb
           JOIN students s ON s.id = sb.student_id
           WHERE sb.batch_id = ?
             AND NOT EXISTS (
               SELECT 1 FROM attendance_records ar
               WHERE ar.batch_id = sb.batch_id AND ar.student_id = s.id AND ar.date = ?
             )`
        )
        .bind(session.batch_id, session.date)
        .all<{ id: string; name: string; parent_name: string; parent_phone: string }>()
    ).results;

    for (const st of missing) {
      await db
        .prepare(
          `INSERT INTO attendance_records (id, batch_id, student_id, date, status, source, qr_session_id, distance_m, marked_at)
           VALUES (?, ?, ?, ?, 'absent', 'auto_absent', ?, NULL, ?)`
        )
        .bind(uid('att'), session.batch_id, st.id, session.date, session.id, now)
        .run();

      await createAlert(db, st.id, 'attendance', `Absent Alert: ${session.batch_name}`, `${st.name} was marked absent for ${session.batch_name} on ${session.date}.`);
      await recordWhatsApp(db, `${st.parent_name} (Parent of ${st.name})`, st.parent_phone, 'attendance_absent', `Laasya Innovations: ${st.name} was marked ABSENT for ${session.batch_name} on ${session.date}. Please call +91 98856 46700 if informed.`);
    }

    return c.json({ closed: true, markedAbsentCount: missing.length });
  });

  app.post('/api/manage/attendance/manual', async (c) => {
    const db = c.env.DB;
    const { batchId, studentId, date, status } = (await c.req.json().catch(() => ({}))) as Record<string, string>;
    if (!batchId || !studentId || !date || !['present', 'absent', 'late'].includes(status)) {
      return c.json({ error: 'Invalid attendance payload' }, 400);
    }
    const now = new Date().toISOString();
    const existing = await db
      .prepare(`SELECT id FROM attendance_records WHERE batch_id = ? AND student_id = ? AND date = ?`)
      .bind(batchId, studentId, date)
      .first<{ id: string }>();
    if (existing) {
      await db.prepare(`UPDATE attendance_records SET status = ?, source = 'manual', marked_at = ? WHERE id = ?`).bind(status, now, existing.id).run();
    } else {
      await db
        .prepare(
          `INSERT INTO attendance_records (id, batch_id, student_id, date, status, source, qr_session_id, distance_m, marked_at)
           VALUES (?, ?, ?, ?, ?, 'manual', NULL, NULL, ?)`
        )
        .bind(uid('att'), batchId, studentId, date, status, now)
        .run();
    }
    triggerB2AutoSync(db, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({ ok: true });
  });

  app.post('/api/manage/attendance/manual/bulk', async (c) => {
    const db = c.env.DB;
    const body = (await c.req.json().catch(() => ({}))) as {
      date?: string;
      status?: string;
      entries?: Array<{ batchId?: string; studentId?: string }>;
    };
    const date = String(body.date || '');
    const status = String(body.status || '');
    const entries = Array.isArray(body.entries) ? body.entries : [];
    if (!date || !['present', 'absent', 'late'].includes(status) || entries.length === 0) {
      return c.json({ error: 'date, valid status, and at least one student entry are required' }, 400);
    }
    const now = new Date().toISOString();
    let updatedCount = 0;
    for (const entry of entries) {
      const batchId = String(entry.batchId || '');
      const studentId = String(entry.studentId || '');
      if (!batchId || !studentId) continue;
      const enrolled = await db
        .prepare(`SELECT 1 FROM student_batches WHERE batch_id = ? AND student_id = ?`)
        .bind(batchId, studentId)
        .first();
      if (!enrolled) continue;
      const existing = await db
        .prepare(`SELECT id FROM attendance_records WHERE batch_id = ? AND student_id = ? AND date = ?`)
        .bind(batchId, studentId, date)
        .first<{ id: string }>();
      if (existing) {
        await db
          .prepare(`UPDATE attendance_records SET status = ?, source = 'manual', marked_at = ? WHERE id = ?`)
          .bind(status, now, existing.id)
          .run();
      } else {
        await db
          .prepare(
            `INSERT INTO attendance_records (id, batch_id, student_id, date, status, source, qr_session_id, distance_m, marked_at)
             VALUES (?, ?, ?, ?, ?, 'manual', NULL, NULL, ?)`
          )
          .bind(uid('att'), batchId, studentId, date, status, now)
          .run();
      }
      updatedCount += 1;
    }
    triggerB2AutoSync(db, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({ ok: true, updatedCount });
  });

  // Batches
  app.get('/api/manage/batches', async (c) => {
    const db = c.env.DB;
    const rows = (
      await db
        .prepare(
          `SELECT b.*, t.name as teacher_name,
                  (SELECT COUNT(*) FROM student_batches sb WHERE sb.batch_id = b.id) as enrolled_count
           FROM batches b LEFT JOIN teachers t ON t.id = b.teacher_id
           ORDER BY b.start_time ASC`
        )
        .all<Record<string, unknown>>()
    ).results;
    const teachers = (await db.prepare(`SELECT id, name, specialization FROM teachers ORDER BY name ASC`).all()).results;
    return c.json({
      batches: rows.map((b) => ({ ...b, courses: JSON.parse(String(b.courses_json)) })),
      teachers,
    });
  });

  app.post('/api/manage/batches', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (!body.code || !body.name || !Array.isArray(body.courses) || body.courses.length === 0) {
      return c.json({ error: 'Batch code, name, and courses are required' }, 400);
    }
    const id = uid('bat');
    await c.env.DB.prepare(
      `INSERT INTO batches (id, code, name, courses_json, teacher_id, days, start_time, end_time, room, monthly_fee, capacity, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')`
    )
      .bind(
        id,
        String(body.code).trim(),
        String(body.name).trim(),
        JSON.stringify(body.courses),
        body.teacherId ? String(body.teacherId) : null,
        String(body.days || 'Mon - Sat'),
        String(body.startTime || '09:00'),
        String(body.endTime || '10:30'),
        String(body.room || 'Lab 1'),
        Number(body.monthlyFee) || 3000,
        Number(body.capacity) || 24
      )
      .run();
    triggerB2AutoSync(c.env.DB, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({ id }, 201);
  });

  app.put('/api/manage/batches/:id', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    await c.env.DB.prepare(
      `UPDATE batches
       SET code = ?, name = ?, courses_json = ?, teacher_id = ?, days = ?, start_time = ?, end_time = ?,
           room = ?, monthly_fee = ?, capacity = ?, status = ?
       WHERE id = ?`
    )
      .bind(
        String(body.code || ''),
        String(body.name || ''),
        JSON.stringify(body.courses || []),
        body.teacherId ? String(body.teacherId) : null,
        String(body.days || 'Mon - Sat'),
        String(body.startTime || '09:00'),
        String(body.endTime || '10:30'),
        String(body.room || 'Lab 1'),
        Number(body.monthlyFee) || 3000,
        Number(body.capacity) || 24,
        String(body.status || 'Active'),
        c.req.param('id')
      )
      .run();
    triggerB2AutoSync(c.env.DB, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({ ok: true });
  });

  app.delete('/api/manage/batches/:id', async (c) => {
    await c.env.DB.prepare(`DELETE FROM batches WHERE id = ?`).bind(c.req.param('id')).run();
    triggerB2AutoSync(c.env.DB, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({ ok: true });
  });

  // Students
  app.get('/api/manage/students', async (c) => {
    const db = c.env.DB;
    const nowIso = new Date().toISOString();
    const students = (await db.prepare(`SELECT * FROM students ORDER BY roll_no ASC`).all<Record<string, unknown>>()).results;
    const enrollments = (
      await db
        .prepare(
          `SELECT sb.student_id, b.id as batch_id, b.code, b.name, b.courses_json
           FROM student_batches sb JOIN batches b ON b.id = sb.batch_id`
        )
        .all<{ student_id: string; batch_id: string; code: string; name: string; courses_json: string }>()
    ).results;
    const batches = (await db.prepare(`SELECT id, code, name, monthly_fee FROM batches WHERE status = 'Active' ORDER BY start_time ASC`).all()).results;

    const enriched = [];
    for (const s of students) {
      const sid = String(s.id);
      const myBatches = enrollments.filter((e) => e.student_id === sid);
      const att = (await db.prepare(`SELECT status FROM attendance_records WHERE student_id = ?`).bind(sid).all<{ status: string }>()).results;
      const present = att.filter((a) => a.status === 'present' || a.status === 'late').length;
      const attPct = att.length > 0 ? Math.round((present / att.length) * 100) : 100;
      const dueAmount =
        (
          await db
            .prepare(`SELECT COALESCE(SUM(amount), 0) as total FROM fee_invoices WHERE student_id = ? AND status IN ('due', 'rejected')`)
            .bind(sid)
            .first<{ total: number }>()
        )?.total ?? 0;
      const userRow = await db
        .prepare(`SELECT id, login_id, must_change_password FROM users WHERE linked_student_id = ? AND role = 'student'`)
        .bind(sid)
        .first<{ id: string; login_id: string; must_change_password: number }>();
      const parentRow = await db
        .prepare(`SELECT login_id, must_change_password FROM users WHERE linked_student_id = ? AND role = 'parent'`)
        .bind(sid)
        .first<{ login_id: string; must_change_password: number }>();

      const activeOtp = userRow
        ? await db
            .prepare(
              `SELECT otp_code as otpCode, delivered_to as deliveredTo, expires_at as expiresAt, created_at as createdAt
               FROM password_reset_otps WHERE user_id = ? AND used = 0 AND expires_at > ? ORDER BY created_at DESC LIMIT 1`
            )
            .bind(userRow.id, nowIso)
            .first()
        : null;

      const stuLoginId = userRow?.login_id || normalizeLoginId(String(s.phone || ''));
      enriched.push({
        ...s,
        loginId: stuLoginId,
        parentLoginId: parentRow?.login_id || (stuLoginId ? `P${stuLoginId}` : ''),
        parentMustChangePassword: Boolean(parentRow?.must_change_password),
        mustChangePassword: Boolean(userRow?.must_change_password),
        activeOtp: activeOtp || null,
        batches: myBatches.map((b) => ({
          id: b.batch_id,
          code: b.code,
          name: b.name,
          courses: JSON.parse(b.courses_json),
        })),
        attendancePercentage: attPct,
        dueAmount,
      });
    }

    return c.json({ students: enriched, batches });
  });

  app.post('/api/manage/students', async (c) => {
    const db = c.env.DB;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (!body.name || !body.phone || !body.parentName || !body.parentPhone) {
      return c.json({ error: 'Student name, mobile number, parent name, and parent phone are required.' }, 400);
    }
    const loginId = normalizeLoginId(String(body.phone));
    if (!loginId) return c.json({ error: 'Valid student mobile number is required as Login ID.' }, 400);

    const parentLoginId = `P${loginId}`;
    const existingUser = await db
      .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?) OR LOWER(login_id) = LOWER(?)`)
      .bind(loginId, parentLoginId)
      .first();
    if (existingUser) return c.json({ error: `A student/user with mobile Login ID "${loginId}" already exists.` }, 409);

    const rollNo = await nextRollNo(db);
    const id = uid('stu');
    const studentEmail = String(body.email || '').trim().toLowerCase();
    const pEmail = String(body.parentEmail || '').trim().toLowerCase();
    const today = todayISO();
    const digitsOnly = loginId.replace(/\D/g, '');
    const defaultLast4 = digitsOnly.length >= 4 ? digitsOnly.slice(-4) : '1234';
    const assignedPass = String(body.initialPassword || '').trim() || defaultLast4;

    await db
      .prepare(
        `INSERT INTO students (id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone, parent_email)
         VALUES (?, ?, ?, ?, ?, ?, 'Active', ?, ?, ?)`
      )
      .bind(id, rollNo, String(body.name).trim(), String(body.phone).trim(), studentEmail, today, String(body.parentName).trim(), String(body.parentPhone).trim(), pEmail)
      .run();

    const selectedBatches = Array.isArray(body.batchIds) ? body.batchIds : [];
    for (const bid of selectedBatches) {
      await db.prepare(`INSERT OR IGNORE INTO student_batches (student_id, batch_id) VALUES (?, ?)`).bind(id, String(bid)).run();
      if (body.generateInvoice) {
        const b = await db.prepare(`SELECT id, name, monthly_fee FROM batches WHERE id = ?`).bind(String(bid)).first<{ id: string; name: string; monthly_fee: number }>();
        if (b) {
          const month = currentMonthISO();
          await db
            .prepare(`INSERT INTO fee_invoices (id, student_id, batch_id, title, month, amount, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'due')`)
            .bind(uid('inv'), id, b.id, `Tuition Fee - ${b.name}`, month, b.monthly_fee, `${month}-20`)
            .run();
        }
      }
    }

    await db
      .prepare(
        `INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id)
         VALUES (?, ?, ?, ?, 1, 'student', ?, ?, ?)`
      )
      .bind(uid('u'), loginId, studentEmail, hashPassword(assignedPass), String(body.name).trim(), String(body.phone).trim(), id)
      .run();

    const parentUserId = uid('u');
    await db
      .prepare(
        `INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id)
         VALUES (?, ?, ?, ?, 1, 'parent', ?, ?, ?)`
      )
      .bind(parentUserId, parentLoginId, pEmail, hashPassword(defaultLast4), String(body.parentName).trim(), String(body.parentPhone).trim(), id)
      .run();
    await db.prepare(`INSERT OR IGNORE INTO parent_children (parent_user_id, student_id) VALUES (?, ?)`).bind(parentUserId, id).run();

    triggerB2AutoSync(db, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json(
      {
        id,
        rollNo,
        loginId,
        tempPassword: assignedPass,
        parentLoginId,
        parentTempPassword: defaultLast4,
      },
      201
    );
  });

  app.put('/api/manage/students/:id', async (c) => {
    const db = c.env.DB;
    const stuId = c.req.param('id');
    const existingStudent = await db.prepare(`SELECT id FROM students WHERE id = ?`).bind(stuId).first();
    if (!existingStudent) return c.json({ error: 'Student not found.' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const cleanName = String(body.name || '').trim();
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanPhone = String(body.phone || '').trim();
    if (!cleanName || !cleanPhone) {
      return c.json({ error: 'Student name and mobile number are required.' }, 400);
    }
    const loginId = normalizeLoginId(cleanPhone);
    const parentLoginId = loginId ? `P${loginId}` : '';
    if (loginId) {
      const stuUser = await db
        .prepare(`SELECT id FROM users WHERE linked_student_id = ? AND role = 'student'`)
        .bind(stuId)
        .first<{ id: string }>();
      const parentUser = await db
        .prepare(`SELECT id FROM users WHERE linked_student_id = ? AND role = 'parent'`)
        .bind(stuId)
        .first<{ id: string }>();
      const conflict = await db
        .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?)`)
        .bind(loginId)
        .first<{ id: string }>();
      if (conflict && conflict.id !== stuUser?.id) {
        return c.json({ error: `Another account already uses mobile Login ID "${loginId}".` }, 409);
      }
      const pConflict = await db
        .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?)`)
        .bind(parentLoginId)
        .first<{ id: string }>();
      if (pConflict && pConflict.id !== parentUser?.id) {
        return c.json({ error: `Another account already uses parent Login ID "${parentLoginId}".` }, 409);
      }
    }

    await db
      .prepare(
        `UPDATE students SET name = ?, phone = ?, email = ?, parent_name = ?, parent_phone = ?, parent_email = ?, status = ?
         WHERE id = ?`
      )
      .bind(
        cleanName,
        cleanPhone,
        cleanEmail,
        String(body.parentName || '').trim(),
        String(body.parentPhone || '').trim(),
        String(body.parentEmail || '').trim().toLowerCase(),
        String(body.status || 'Active'),
        stuId
      )
      .run();

    if (loginId) {
      await db
        .prepare(`UPDATE users SET login_id = ?, email = ?, name = ?, phone = ? WHERE linked_student_id = ? AND role = 'student'`)
        .bind(loginId, cleanEmail, cleanName, cleanPhone, stuId)
        .run();
      await db
        .prepare(`UPDATE users SET login_id = ?, name = ?, phone = ? WHERE linked_student_id = ? AND role = 'parent'`)
        .bind(parentLoginId, String(body.parentName || '').trim() || cleanName, String(body.parentPhone || '').trim() || cleanPhone, stuId)
        .run();
    }

    if (Array.isArray(body.batchIds)) {
      await db.prepare(`DELETE FROM student_batches WHERE student_id = ?`).bind(stuId).run();
      for (const bid of body.batchIds) {
        await db.prepare(`INSERT OR IGNORE INTO student_batches (student_id, batch_id) VALUES (?, ?)`).bind(stuId, String(bid)).run();
      }
    }
    triggerB2AutoSync(db, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({ ok: true });
  });

  app.post('/api/manage/students/:id/reset-password', async (c) => {
    const db = c.env.DB;
    const stuId = c.req.param('id');
    const body = (await c.req.json().catch(() => ({}))) as { target?: string; tempPassword?: string; requireChange?: boolean };
    const targetRole = body.target === 'parent' ? 'parent' : 'student';
    const allowNewPassword = body.requireChange !== false;

    const userRow = await db
      .prepare(`SELECT id, login_id FROM users WHERE linked_student_id = ? AND role = ?`)
      .bind(stuId, targetRole)
      .first<{ id: string; login_id: string }>();
    if (!userRow) return c.json({ error: `${targetRole === 'parent' ? 'Parent' : 'Student'} login account not found.` }, 404);

    const digits = userRow.login_id.replace(/\D/g, '');
    const defaultLast4 = digits.length >= 4 ? digits.slice(-4) : '1234';
    const tempPassword = String(body.tempPassword || '').trim() || defaultLast4;

    await db
      .prepare(`UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?`)
      .bind(hashPassword(tempPassword), allowNewPassword ? 1 : 0, userRow.id)
      .run();
    await db.prepare(`UPDATE password_reset_otps SET used = 1 WHERE user_id = ? AND used = 0`).bind(userRow.id).run();

    return c.json({ ok: true, loginId: userRow.login_id, tempPassword, mustChangePassword: allowNewPassword });
  });

  // Fees
  app.get('/api/manage/fees', async (c) => {
    const db = c.env.DB;
    const invoices = (
      await db
        .prepare(
          `SELECT fi.*, s.name as student_name, s.roll_no, s.parent_name, s.parent_phone, b.name as batch_name
           FROM fee_invoices fi
           JOIN students s ON s.id = fi.student_id
           JOIN batches b ON b.id = fi.batch_id
           ORDER BY CASE fi.status WHEN 'pending_verification' THEN 0 WHEN 'due' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END, fi.due_date DESC`
        )
        .all()
    ).results;
    const auditLogs = (
      await db
        .prepare(
          `SELECT fal.*, fi.title as invoice_title, s.name as student_name, fi.amount
           FROM fee_audit_logs fal
           JOIN fee_invoices fi ON fi.id = fal.invoice_id
           JOIN students s ON s.id = fi.student_id
           ORDER BY fal.created_at DESC LIMIT 50`
        )
        .all()
    ).results;
    const students = (await db.prepare(`SELECT id, roll_no, name FROM students ORDER BY roll_no ASC`).all()).results;
    const batches = (await db.prepare(`SELECT id, name, monthly_fee FROM batches ORDER BY start_time ASC`).all()).results;
    return c.json({ invoices, auditLogs, students, batches });
  });

  app.post('/api/manage/fees', async (c) => {
    const db = c.env.DB;
    const user = c.get('user')!;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const parsedAmount = Number(body.amount);
    if (!body.studentId || !body.batchId || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return c.json({ error: 'studentId, batchId, and a positive amount are required' }, 400);
    }
    if (!(await db.prepare(`SELECT id FROM students WHERE id = ?`).bind(String(body.studentId)).first())) {
      return c.json({ error: 'Student not found' }, 404);
    }
    if (!(await db.prepare(`SELECT id FROM batches WHERE id = ?`).bind(String(body.batchId)).first())) {
      return c.json({ error: 'Batch not found' }, 404);
    }
    const id = uid('inv');
    const m = String(body.month || currentMonthISO());
    const dDate = String(body.dueDate || `${m}-20`);
    await db
      .prepare(`INSERT INTO fee_invoices (id, student_id, batch_id, title, month, amount, due_date, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'due')`)
      .bind(id, String(body.studentId), String(body.batchId), String(body.title || 'Monthly Tuition Fee'), m, Math.round(parsedAmount), dDate)
      .run();
    await db
      .prepare(`INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at) VALUES (?, ?, 'created_invoice', NULL, 'due', ?, 'owner', NULL, ?, ?)`)
      .bind(uid('aud'), id, user.name, `Created invoice Rs. ${Math.round(parsedAmount)}`, new Date().toISOString())
      .run();
    return c.json({ id }, 201);
  });

  app.post('/api/manage/fees/:id/verify', async (c) => {
    const db = c.env.DB;
    const user = c.get('user')!;
    const inv = await db
      .prepare(`SELECT fi.*, s.name as student_name, s.parent_name, s.parent_phone FROM fee_invoices fi JOIN students s ON s.id = fi.student_id WHERE fi.id = ?`)
      .bind(c.req.param('id'))
      .first<{ id: string; student_id: string; student_name: string; parent_name: string; parent_phone: string; amount: number; status: string; utr: string | null; receipt_no: string | null }>();
    if (!inv) return c.json({ error: 'Invoice not found' }, 404);
    if (inv.status === 'paid') return c.json({ error: 'Invoice is already verified and marked paid.' }, 409);
    const now = new Date().toISOString();
    const receiptNo = inv.receipt_no || generateReceiptNo();

    await db
      .prepare(`UPDATE fee_invoices SET status = 'paid', verified_at = ?, verified_by = ?, receipt_no = ?, rejection_reason = NULL, payment_method = COALESCE(payment_method, 'UPI') WHERE id = ?`)
      .bind(now, user.name, receiptNo, inv.id)
      .run();
    await db
      .prepare(`INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at) VALUES (?, ?, 'verified_received', ?, 'paid', ?, 'owner', ?, ?, ?)`)
      .bind(uid('aud'), inv.id, inv.status, user.name, inv.utr, `Payment verified. Receipt ${receiptNo} issued.`, now)
      .run();
    await createAlert(db, inv.student_id, 'fee', `Fee Receipt Issued: ${receiptNo}`, `Payment of Rs. ${inv.amount} verified (${inv.utr || 'Direct'}). PDF receipt ${receiptNo} is ready.`);
    await recordWhatsApp(db, `${inv.parent_name} (Parent of ${inv.student_name})`, inv.parent_phone, 'fee_receipt', `Laasya Innovations: Payment of Rs. ${inv.amount} received & verified${inv.utr ? ` (UTR: ${inv.utr})` : ''}. Receipt ${receiptNo} is available in your Parent Portal.`);
    return c.json({ ok: true, receiptNo });
  });

  app.post('/api/manage/fees/:id/reject', async (c) => {
    const db = c.env.DB;
    const user = c.get('user')!;
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    const inv = await db
      .prepare(`SELECT fi.*, s.name as student_name FROM fee_invoices fi JOIN students s ON s.id = fi.student_id WHERE fi.id = ?`)
      .bind(c.req.param('id'))
      .first<{ id: string; student_id: string; status: string; utr: string | null; amount: number }>();
    if (!inv) return c.json({ error: 'Invoice not found' }, 404);
    if (inv.status === 'paid') return c.json({ error: 'Cannot reject an invoice that is already paid.' }, 409);
    const now = new Date().toISOString();
    const rejectionReason = String(body.reason || 'UTR could not be matched in bank statement');

    await db.prepare(`UPDATE fee_invoices SET status = 'rejected', rejection_reason = ? WHERE id = ?`).bind(rejectionReason, inv.id).run();
    await db
      .prepare(`INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at) VALUES (?, ?, 'marked_rejected', ?, 'rejected', ?, 'owner', ?, ?, ?)`)
      .bind(uid('aud'), inv.id, inv.status, user.name, inv.utr, rejectionReason, now)
      .run();
    await createAlert(db, inv.student_id, 'fee', 'Payment Clarification Needed', `Payment of Rs. ${inv.amount} (${inv.utr || 'N/A'}) was marked rejected: ${rejectionReason}. Please re-submit.`);
    return c.json({ ok: true });
  });

  app.post('/api/manage/fees/:id/status', async (c) => {
    const db = c.env.DB;
    const user = c.get('user')!;
    const body = (await c.req.json().catch(() => ({}))) as { status?: string; note?: string };
    if (!body.status || !['due', 'pending_verification', 'paid', 'rejected'].includes(body.status)) {
      return c.json({ error: 'Invalid status' }, 400);
    }
    const inv = await db
      .prepare(`SELECT id, status, utr, receipt_no FROM fee_invoices WHERE id = ?`)
      .bind(c.req.param('id'))
      .first<{ id: string; status: string; utr: string | null; receipt_no: string | null }>();
    if (!inv) return c.json({ error: 'Invoice not found' }, 404);

    const now = new Date().toISOString();
    const receiptNo = body.status === 'paid' ? inv.receipt_no || generateReceiptNo() : inv.receipt_no;
    await db
      .prepare(`UPDATE fee_invoices SET status = ?, receipt_no = ?, verified_at = ?, verified_by = ? WHERE id = ?`)
      .bind(body.status, receiptNo, body.status === 'paid' ? now : null, body.status === 'paid' ? user.name : null, inv.id)
      .run();
    await db
      .prepare(`INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at) VALUES (?, ?, 'status_changed', ?, ?, ?, 'owner', ?, ?, ?)`)
      .bind(uid('aud'), inv.id, inv.status, body.status, user.name, inv.utr, body.note || `Status updated from ${inv.status} to ${body.status}`, now)
      .run();
    return c.json({ ok: true, receiptNo });
  });

  // Tests & Marks
  app.get('/api/manage/tests', async (c) => {
    const db = c.env.DB;
    const tests = (
      await db
        .prepare(`SELECT t.*, b.name as batch_name, b.code as batch_code FROM tests t JOIN batches b ON b.id = t.batch_id ORDER BY CASE t.status WHEN 'draft' THEN 0 ELSE 1 END, t.test_date DESC`)
        .all<Record<string, unknown>>()
    ).results;
    const batches = (await db.prepare(`SELECT id, code, name, courses_json FROM batches WHERE status = 'Active'`).all<Record<string, unknown>>()).results;

    const enriched = [];
    for (const t of tests) {
      const roster = (
        await db
          .prepare(
            `SELECT s.id as student_id, s.roll_no, s.name as student_name, tm.marks, tm.absent, tm.remarks
             FROM student_batches sb
             JOIN students s ON s.id = sb.student_id
             LEFT JOIN test_marks tm ON tm.test_id = ? AND tm.student_id = s.id
             WHERE sb.batch_id = ?
             ORDER BY s.roll_no ASC`
          )
          .bind(String(t.id), String(t.batch_id))
          .all<{ student_id: string; roll_no: string; student_name: string; marks: number | null; absent: number | null; remarks: string | null }>()
      ).results;

      enriched.push({
        ...t,
        marksEntries: roster.map((r) => ({
          studentId: r.student_id,
          rollNo: r.roll_no,
          studentName: r.student_name,
          marks: r.marks,
          absent: Boolean(r.absent),
          remarks: r.remarks || '',
        })),
      });
    }

    return c.json({
      tests: enriched,
      batches: batches.map((b) => ({ ...b, courses: JSON.parse(String(b.courses_json)) })),
    });
  });

  app.post('/api/manage/tests', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (!body.title || !body.batchId || !body.subject) return c.json({ error: 'title, batchId, and subject are required' }, 400);
    if (!(await c.env.DB.prepare(`SELECT id FROM batches WHERE id = ?`).bind(String(body.batchId)).first())) {
      return c.json({ error: 'Batch not found' }, 404);
    }
    const parsedMax = body.maxMarks === undefined || body.maxMarks === '' ? 50 : Number(body.maxMarks);
    if (!Number.isFinite(parsedMax) || parsedMax <= 0) {
      return c.json({ error: 'maxMarks must be a positive number' }, 400);
    }
    const id = uid('tst');
    await c.env.DB.prepare(`INSERT INTO tests (id, title, batch_id, subject, test_date, max_marks, status, published_at) VALUES (?, ?, ?, ?, ?, ?, 'draft', NULL)`)
      .bind(id, String(body.title).trim(), String(body.batchId), String(body.subject).trim(), String(body.testDate || todayISO()), parsedMax)
      .run();
    return c.json({ id }, 201);
  });

  app.put('/api/manage/tests/:id/marks', async (c) => {
    const db = c.env.DB;
    const testId = c.req.param('id');
    const test = await db.prepare(`SELECT id, max_marks FROM tests WHERE id = ?`).bind(testId).first<{ id: string; max_marks: number }>();
    if (!test) return c.json({ error: 'Test not found' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { entries?: Array<{ studentId: string; marks: number | string | null; absent?: boolean; remarks?: string }> };
    if (!Array.isArray(body.entries)) return c.json({ error: 'entries array required' }, 400);
    for (const entry of body.entries) {
      const marksVal = entry.absent ? null : entry.marks === '' || entry.marks === null || entry.marks === undefined ? null : Number(entry.marks);
      if (marksVal !== null && (!Number.isFinite(marksVal) || marksVal < 0 || marksVal > test.max_marks)) {
        return c.json({ error: `Marks must be between 0 and ${test.max_marks}.` }, 400);
      }
      const existing = await db.prepare(`SELECT id FROM test_marks WHERE test_id = ? AND student_id = ?`).bind(testId, entry.studentId).first<{ id: string }>();
      if (existing) {
        await db.prepare(`UPDATE test_marks SET marks = ?, absent = ?, remarks = ? WHERE id = ?`).bind(marksVal, entry.absent ? 1 : 0, String(entry.remarks || ''), existing.id).run();
      } else {
        await db.prepare(`INSERT INTO test_marks (id, test_id, student_id, marks, absent, remarks) VALUES (?, ?, ?, ?, ?, ?)`).bind(uid('tm'), testId, entry.studentId, marksVal, entry.absent ? 1 : 0, String(entry.remarks || '')).run();
      }
    }
    return c.json({ ok: true });
  });

  app.post('/api/manage/tests/:id/publish', async (c) => {
    const db = c.env.DB;
    const testId = c.req.param('id');
    const test = await db
      .prepare(`SELECT t.*, b.name as batch_name FROM tests t JOIN batches b ON b.id = t.batch_id WHERE t.id = ?`)
      .bind(testId)
      .first<{ id: string; title: string; subject: string; max_marks: number; status: string }>();
    if (!test) return c.json({ error: 'Test not found' }, 404);
    if (test.status === 'published') return c.json({ error: 'Test is already published.' }, 409);
    if (!Number.isFinite(test.max_marks) || test.max_marks <= 0) {
      return c.json({ error: 'Cannot publish test with invalid max marks.' }, 400);
    }

    const body = (await c.req.json().catch(() => ({}))) as { entries?: Array<{ studentId: string; marks: number | string | null; absent?: boolean; remarks?: string }> };
    if (Array.isArray(body.entries)) {
      for (const entry of body.entries) {
        const marksVal = entry.absent ? null : entry.marks === '' || entry.marks === null || entry.marks === undefined ? null : Number(entry.marks);
        if (marksVal !== null && (!Number.isFinite(marksVal) || marksVal < 0 || marksVal > test.max_marks)) {
          return c.json({ error: `Marks must be between 0 and ${test.max_marks}.` }, 400);
        }
        const existing = await db.prepare(`SELECT id FROM test_marks WHERE test_id = ? AND student_id = ?`).bind(test.id, entry.studentId).first<{ id: string }>();
        if (existing) {
          await db.prepare(`UPDATE test_marks SET marks = ?, absent = ?, remarks = ? WHERE id = ?`).bind(marksVal, entry.absent ? 1 : 0, String(entry.remarks || ''), existing.id).run();
        } else {
          await db.prepare(`INSERT INTO test_marks (id, test_id, student_id, marks, absent, remarks) VALUES (?, ?, ?, ?, ?, ?)`).bind(uid('tm'), test.id, entry.studentId, marksVal, entry.absent ? 1 : 0, String(entry.remarks || '')).run();
        }
      }
    }

    const now = new Date().toISOString();
    await db.prepare(`UPDATE tests SET status = 'published', published_at = ? WHERE id = ?`).bind(now, test.id).run();

    const marksRows = (
      await db
        .prepare(`SELECT tm.*, s.name as student_name, s.parent_name, s.parent_phone FROM test_marks tm JOIN students s ON s.id = tm.student_id WHERE tm.test_id = ?`)
        .bind(test.id)
        .all<{ student_id: string; student_name: string; parent_name: string; parent_phone: string; marks: number | null; absent: number }>()
    ).results;

    const sorted = marksRows.filter((m) => !m.absent && m.marks !== null).sort((a, b) => (b.marks ?? 0) - (a.marks ?? 0));
    let currentRank = 1;
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && sorted[i].marks !== sorted[i - 1].marks) currentRank = i + 1;
      const m = sorted[i];
      const pct = Math.round(((m.marks ?? 0) / test.max_marks) * 1000) / 10;
      const grade = computeGrade(pct);
      await createAlert(db, m.student_id, 'result', `Test Published: ${test.title}`, `${m.student_name} scored ${m.marks}/${test.max_marks} (${pct}%, Grade ${grade}, Rank ${currentRank}/${sorted.length}).`);
      await recordWhatsApp(db, `${m.parent_name} (Parent of ${m.student_name})`, m.parent_phone, 'test_result', `Laasya Innovations: ${test.title} (${test.subject}) published. ${m.student_name} scored ${m.marks}/${test.max_marks} (${pct}%, Grade ${grade}, Rank ${currentRank}).`);
    }

    return c.json({ ok: true, rankedCount: sorted.length });
  });

  // Homework
  app.get('/api/manage/homework', async (c) => {
    const db = c.env.DB;
    const items = (await db.prepare(`SELECT h.*, b.name as batch_name FROM homework h JOIN batches b ON b.id = h.batch_id ORDER BY h.due_date DESC`).all<Record<string, unknown>>()).results;
    const enriched = [];
    for (const h of items) {
      const submissions = (
        await db
          .prepare(
            `SELECT s.id as student_id, s.roll_no, s.name as student_name, COALESCE(hs.status, 'pending') as status, hs.note, hs.submitted_at
             FROM student_batches sb JOIN students s ON s.id = sb.student_id
             LEFT JOIN homework_submissions hs ON hs.homework_id = ? AND hs.student_id = s.id
             WHERE sb.batch_id = ? ORDER BY s.roll_no ASC`
          )
          .bind(String(h.id), String(h.batch_id))
          .all()
      ).results;
      enriched.push({ ...h, submissions });
    }
    const batches = (await db.prepare(`SELECT id, name, courses_json FROM batches WHERE status = 'Active'`).all()).results;
    return c.json({ homework: enriched, batches });
  });

  app.post('/api/manage/homework', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, string>;
    if (!body.batchId || !body.subject || !body.title) return c.json({ error: 'batchId, subject, and title are required' }, 400);
    const id = uid('hw');
    await c.env.DB.prepare(`INSERT INTO homework (id, batch_id, subject, title, description, due_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, body.batchId, body.subject, body.title, body.description || '', body.dueDate || todayISO(), new Date().toISOString())
      .run();
    return c.json({ id }, 201);
  });

  app.post('/api/manage/homework/:id/status', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { studentId?: string; status?: string };
    if (!body.studentId || !body.status || !['pending', 'submitted', 'reviewed'].includes(body.status)) {
      return c.json({ error: 'Invalid status' }, 400);
    }
    await c.env.DB.prepare(
      `INSERT INTO homework_submissions (homework_id, student_id, status, submitted_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(homework_id, student_id) DO UPDATE SET status = excluded.status`
    )
      .bind(c.req.param('id'), body.studentId, body.status, new Date().toISOString())
      .run();
    return c.json({ ok: true });
  });

  app.delete('/api/manage/homework/:id', async (c) => {
    await c.env.DB.prepare(`DELETE FROM homework WHERE id = ?`).bind(c.req.param('id')).run();
    return c.json({ ok: true });
  });

  // Notes / Materials + B2 file upload
  app.get('/api/manage/materials', async (c) => {
    const notes = (
      await c.env.DB.prepare(`SELECT sn.*, b.name as batch_name FROM study_notes sn LEFT JOIN batches b ON b.id = sn.batch_id ORDER BY sn.created_at DESC`).all()
    ).results;
    const batches = (await c.env.DB.prepare(`SELECT id, name FROM batches WHERE status = 'Active'`).all()).results;
    return c.json({ notes, batches });
  });

  app.post('/api/manage/materials', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, string>;
    if (!body.course || !body.title || !body.content) return c.json({ error: 'course, title, and content are required' }, 400);
    const id = uid('nt');
    await c.env.DB.prepare(
      `INSERT INTO study_notes (id, batch_id, course, title, summary, content, resource_type, file_key, file_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, body.batchId || null, body.course, body.title, body.summary || '', body.content, body.resourceType || 'Guide', body.fileKey || '', body.fileName || '', new Date().toISOString())
      .run();
    return c.json({ id }, 201);
  });

  app.post('/api/manage/materials/upload', async (c) => {
    const b2 = getB2Config(c.env);
    if (!b2) return c.json({ error: 'Backblaze B2 storage is not configured.' }, 500);
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) return c.json({ error: 'File upload required' }, 400);

    const bytes = new Uint8Array(await file.arrayBuffer());
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileKey = `materials/${Date.now()}_${safeName}`;
    const uploaded = await uploadToB2(b2, {
      fileName: fileKey,
      contentType: file.type || 'application/octet-stream',
      bytes,
    });
    return c.json({ fileKey: uploaded.fileName, fileName: file.name, contentLength: uploaded.contentLength });
  });

  app.delete('/api/manage/materials/:id', async (c) => {
    await c.env.DB.prepare(`DELETE FROM study_notes WHERE id = ?`).bind(c.req.param('id')).run();
    return c.json({ ok: true });
  });

  // Notices
  app.get('/api/manage/notices', async (c) => {
    const notices = (await c.env.DB.prepare(`SELECT n.*, b.name as batch_name FROM notices n LEFT JOIN batches b ON b.id = n.batch_id ORDER BY n.created_at DESC`).all()).results;
    const batches = (await c.env.DB.prepare(`SELECT id, name FROM batches WHERE status = 'Active'`).all()).results;
    return c.json({ notices, batches });
  });

  app.post('/api/manage/notices', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, string>;
    if (!body.title || !body.body) return c.json({ error: 'title and body are required' }, 400);
    const id = uid('no');
    await c.env.DB.prepare(`INSERT INTO notices (id, batch_id, title, body, priority, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(id, body.batchId || null, body.title, body.body, body.priority || 'Normal', new Date().toISOString())
      .run();
    return c.json({ id }, 201);
  });

  app.delete('/api/manage/notices/:id', async (c) => {
    await c.env.DB.prepare(`DELETE FROM notices WHERE id = ?`).bind(c.req.param('id')).run();
    return c.json({ ok: true });
  });

  // Timetable
  app.get('/api/manage/timetable', async (c) => {
    const slots = (await c.env.DB.prepare(`SELECT ts.*, b.name as batch_name, b.code as batch_code FROM timetable_slots ts JOIN batches b ON b.id = ts.batch_id ORDER BY ts.start_time ASC`).all()).results;
    const batches = (await c.env.DB.prepare(`SELECT id, code, name, room FROM batches WHERE status = 'Active'`).all()).results;
    const teachers = (await c.env.DB.prepare(`SELECT id, name FROM teachers`).all()).results;
    return c.json({ slots, batches, teachers });
  });

  app.post('/api/manage/timetable', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, string>;
    if (!body.batchId || !body.dayOfWeek || !body.startTime || !body.endTime || !body.subject) {
      return c.json({ error: 'All slot fields are required' }, 400);
    }
    const id = uid('tt');
    await c.env.DB.prepare(`INSERT INTO timetable_slots (id, batch_id, day_of_week, start_time, end_time, subject, room, teacher_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, body.batchId, body.dayOfWeek, body.startTime, body.endTime, body.subject, body.room || 'Lab 1', body.teacherName || 'Faculty')
      .run();
    return c.json({ id }, 201);
  });

  app.delete('/api/manage/timetable/:id', async (c) => {
    await c.env.DB.prepare(`DELETE FROM timetable_slots WHERE id = ?`).bind(c.req.param('id')).run();
    return c.json({ ok: true });
  });

  // Enquiries
  app.get('/api/manage/enquiries', async (c) => {
    const rows = (await c.env.DB.prepare(`SELECT * FROM enquiries ORDER BY created_at DESC`).all<Record<string, unknown>>()).results;
    const batches = (await c.env.DB.prepare(`SELECT id, code, name, start_time, end_time, monthly_fee, courses_json FROM batches WHERE status = 'Active'`).all<Record<string, unknown>>()).results;
    return c.json({
      enquiries: rows.map((r) => ({ ...r, courses: JSON.parse(String(r.courses_json)) })),
      batches: batches.map((b) => ({ ...b, courses: JSON.parse(String(b.courses_json)) })),
    });
  });

  app.post('/api/manage/enquiries', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    if (!body.name || !body.phone) return c.json({ error: 'name and phone required' }, 400);
    const id = uid('enq');
    const status = body.demoDate ? 'Demo Booked' : 'New';
    await c.env.DB.prepare(
      `INSERT INTO enquiries (id, name, phone, email, courses_json, preferred_timing, source, status, demo_date, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        String(body.name),
        String(body.phone),
        String(body.email || ''),
        JSON.stringify(Array.isArray(body.courses) && body.courses.length ? body.courses : ['MS Office']),
        String(body.preferredTiming || 'Morning (9:00 AM - 10:30 AM)'),
        String(body.source || 'Walk-in'),
        status,
        body.demoDate ? String(body.demoDate) : null,
        String(body.notes || ''),
        new Date().toISOString()
      )
      .run();
    return c.json({ id }, 201);
  });

  app.put('/api/manage/enquiries/:id', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, string>;
    if (!body.status || !(ENQUIRY_STATUSES as readonly string[]).includes(String(body.status))) {
      return c.json({ error: 'Invalid enquiry status' }, 400);
    }
    const existing = await c.env.DB.prepare(`SELECT id FROM enquiries WHERE id = ?`).bind(c.req.param('id')).first();
    if (!existing) return c.json({ error: 'Enquiry not found' }, 404);
    await c.env.DB.prepare(`UPDATE enquiries SET status = ?, demo_date = ?, notes = ? WHERE id = ?`)
      .bind(body.status, body.demoDate || null, body.notes || '', c.req.param('id'))
      .run();
    return c.json({ ok: true });
  });

  app.post('/api/manage/enquiries/:id/whatsapp-reply', async (c) => {
    const db = c.env.DB;
    const enq = await db.prepare(`SELECT * FROM enquiries WHERE id = ?`).bind(c.req.param('id')).first<{ id: string; name: string; phone: string; courses_json: string; preferred_timing: string; status: string }>();
    if (!enq) return c.json({ error: 'Enquiry not found' }, 404);
    const courses = JSON.parse(enq.courses_json) as string[];
    const settings = await db.prepare(`SELECT name, address, phone, hours FROM institute_settings WHERE id = 1`).first<{ name: string; address: string; phone: string; hours: string }>();
    const body = (await c.req.json().catch(() => ({}))) as { message?: string };
    const customMsg =
      body.message ||
      `Hello ${enq.name}, thank you for contacting ${settings?.name}. For ${courses.join(', ')}, our ${enq.preferred_timing} batch has seats open. Visit us at ${settings?.address} (${settings?.hours}) or call ${settings?.phone} for your demo session.`;

    await recordWhatsApp(db, enq.name, enq.phone, 'enquiry_reply', customMsg);
    if (enq.status === 'New') await db.prepare(`UPDATE enquiries SET status = 'Contacted' WHERE id = ?`).bind(enq.id).run();
    const waUrl = `https://wa.me/${enq.phone.replace(/\D/g, '')}?text=${encodeURIComponent(customMsg)}`;
    return c.json({ ok: true, message: customMsg, waUrl });
  });

  app.post('/api/manage/enquiries/:id/convert', async (c) => {
    const db = c.env.DB;
    const enq = await db.prepare(`SELECT * FROM enquiries WHERE id = ?`).bind(c.req.param('id')).first<{ id: string; name: string; phone: string; email: string }>();
    if (!enq) return c.json({ error: 'Enquiry not found' }, 404);
    const body = (await c.req.json().catch(() => ({}))) as { batchId?: string };
    const requestedBatchId = String(body.batchId || '');
    const batch = requestedBatchId
      ? await db.prepare(`SELECT id FROM batches WHERE id = ?`).bind(requestedBatchId).first<{ id: string }>()
      : await db.prepare(`SELECT id FROM batches WHERE status = 'Active' ORDER BY start_time ASC LIMIT 1`).first<{ id: string }>();
    if (!batch) return c.json({ error: 'Valid batchId is required to enroll this enquiry.' }, 400);
    const loginId = normalizeLoginId(enq.phone);
    const parentLoginId = loginId ? `P${loginId}` : '';
    if (loginId) {
      const existingUser = await db
        .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?) OR LOWER(login_id) = LOWER(?)`)
        .bind(loginId, parentLoginId)
        .first();
      if (existingUser) {
        return c.json({ error: `A student/user with mobile Login ID "${loginId}" already exists.` }, 409);
      }
    }
    const rollNo = await nextRollNo(db);
    const stuId = uid('stu');
    const sEmail = (enq.email || '').trim().toLowerCase();
    const digitsOnly = loginId.replace(/\D/g, '');
    const defaultLast4 = digitsOnly.length >= 4 ? digitsOnly.slice(-4) : '1234';
    await db
      .prepare(`INSERT INTO students (id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone, parent_email) VALUES (?, ?, ?, ?, ?, ?, 'Active', ?, ?, ?)`)
      .bind(stuId, rollNo, enq.name, enq.phone, sEmail, todayISO(), `${enq.name} (Guardian)`, enq.phone, '')
      .run();
    await db.prepare(`INSERT OR IGNORE INTO student_batches (student_id, batch_id) VALUES (?, ?)`).bind(stuId, batch.id).run();
    if (loginId) {
      const tempHash = hashPassword(defaultLast4);
      await db
        .prepare(`INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id) VALUES (?, ?, ?, ?, 1, 'student', ?, ?, ?)`)
        .bind(uid('u'), loginId, sEmail, tempHash, enq.name.trim(), enq.phone.trim(), stuId)
        .run();
      const parentUserId = uid('u');
      await db
        .prepare(`INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id) VALUES (?, ?, '', ?, 1, 'parent', ?, ?, ?)`)
        .bind(parentUserId, parentLoginId, tempHash, `${enq.name.trim()} (Parent)`, enq.phone.trim(), stuId)
        .run();
      await db.prepare(`INSERT OR IGNORE INTO parent_children (parent_user_id, student_id) VALUES (?, ?)`).bind(parentUserId, stuId).run();
    }
    await db.prepare(`UPDATE enquiries SET status = 'Enrolled' WHERE id = ?`).bind(enq.id).run();
    triggerB2AutoSync(db, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({ ok: true, studentId: stuId, rollNo, loginId: loginId || undefined, tempPassword: defaultLast4, parentLoginId: parentLoginId || undefined });
  });

  // Reports
  app.get('/api/manage/reports', async (c) => {
    const db = c.env.DB;
    const month = c.req.query('month') || currentMonthISO();
    const students = (await db.prepare(`SELECT id, roll_no, name FROM students ORDER BY roll_no ASC`).all<{ id: string; roll_no: string; name: string }>()).results;
    const selectedId = c.req.query('studentId') || students[0]?.id;
    const report = selectedId ? await buildStudentProgressReport(db, selectedId, month) : null;
    return c.json({ students, month, report });
  });

  app.post('/api/manage/reports/:studentId/remark', async (c) => {
    if (!(await c.env.DB.prepare(`SELECT id FROM students WHERE id = ?`).bind(c.req.param('studentId')).first())) {
      return c.json({ error: 'Student not found' }, 404);
    }
    const body = (await c.req.json().catch(() => ({}))) as { month?: string; teacherRemark?: string };
    const m = body.month || currentMonthISO();
    await c.env.DB.prepare(
      `INSERT INTO report_remarks (id, student_id, month, teacher_remark, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(student_id, month) DO UPDATE SET teacher_remark = excluded.teacher_remark, updated_at = excluded.updated_at`
    )
      .bind(uid('rem'), c.req.param('studentId'), m, String(body.teacherRemark || ''), new Date().toISOString())
      .run();
    return c.json({ ok: true });
  });

  // Single Instructor / Admin Profile (read-only; Admin is the sole teacher)
  app.get('/api/manage/teachers', async (c) => {
    const db = c.env.DB;
    const teachers = (await db.prepare(`SELECT * FROM teachers ORDER BY name ASC`).all<Record<string, unknown>>()).results;
    const enriched = [];
    for (const t of teachers) {
      const assignedBatches = (await db.prepare(`SELECT id, code, name, start_time, end_time FROM batches WHERE teacher_id = ?`).bind(String(t.id)).all()).results;
      enriched.push({ ...t, batches: assignedBatches });
    }
    return c.json({ teachers: enriched });
  });

  // Holidays
  app.get('/api/manage/holidays', async (c) => {
    const holidays = (await c.env.DB.prepare(`SELECT * FROM holidays ORDER BY date ASC`).all()).results;
    return c.json({ holidays });
  });

  app.post('/api/manage/holidays', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, string>;
    if (!body.date || !body.title) return c.json({ error: 'date and title required' }, 400);
    const id = uid('hol');
    await c.env.DB.prepare(`INSERT INTO holidays (id, date, title, type) VALUES (?, ?, ?, ?)`).bind(id, body.date, body.title, body.type || 'Institute Holiday').run();
    return c.json({ id }, 201);
  });

  app.delete('/api/manage/holidays/:id', async (c) => {
    await c.env.DB.prepare(`DELETE FROM holidays WHERE id = ?`).bind(c.req.param('id')).run();
    return c.json({ ok: true });
  });

  // Settings, Resend & Backblaze B2 Storage
  app.get('/api/manage/settings', async (c) => {
    const db = c.env.DB;
    const raw = (await db.prepare(`SELECT * FROM institute_settings WHERE id = 1`).first<Record<string, unknown>>()) || {};
    const dbKey = String(raw.resend_api_key || '');
    const effectiveKey = dbKey || c.env.RESEND_API_KEY || '';
    const maskedKey = effectiveKey ? `${effectiveKey.slice(0, 6)}...${effectiveKey.slice(-4)}` : '';
    const emailLogs = (await db.prepare(`SELECT * FROM email_logs ORDER BY created_at DESC LIMIT 20`).all()).results;
    const b2 = getB2Config(c.env);
    return c.json({
      settings: {
        ...raw,
        resend_api_key: '',
        has_resend_api_key: Boolean(effectiveKey),
        resend_api_key_masked: maskedKey,
        b2_configured: Boolean(b2),
        b2_bucket_name: b2?.bucketName || '',
      },
      emailLogs,
    });
  });

  app.put('/api/manage/settings', async (c) => {
    const db = c.env.DB;
    const current = (await db.prepare(`SELECT * FROM institute_settings WHERE id = 1`).first<Record<string, unknown>>()) || {};
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const incomingResendKey =
      typeof body.resend_api_key === 'string' && body.resend_api_key.trim() !== ''
        ? body.resend_api_key.trim()
        : String(current.resend_api_key || '');

    const campusLat = body.campus_lat !== undefined && body.campus_lat !== '' ? Number(body.campus_lat) : Number(current.campus_lat ?? 14.7245);
    const campusLng = body.campus_lng !== undefined && body.campus_lng !== '' ? Number(body.campus_lng) : Number(current.campus_lng ?? 78.7322);
    const geofenceRadiusM = body.geofence_radius_m !== undefined && body.geofence_radius_m !== '' ? Number(body.geofence_radius_m) : Number(current.geofence_radius_m ?? 150);
    if (!Number.isFinite(campusLat) || campusLat < -90 || campusLat > 90) {
      return c.json({ error: 'campus_lat must be a number between -90 and 90.' }, 400);
    }
    if (!Number.isFinite(campusLng) || campusLng < -180 || campusLng > 180) {
      return c.json({ error: 'campus_lng must be a number between -180 and 180.' }, 400);
    }
    if (!Number.isFinite(geofenceRadiusM) || geofenceRadiusM <= 0) {
      return c.json({ error: 'geofence_radius_m must be a positive number.' }, 400);
    }
    const brandColor = String(body.brand_color ?? current.brand_color ?? '#1E3A5F').trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(brandColor)) {
      return c.json({ error: 'brand_color must be a valid 6-digit hex color.' }, 400);
    }
    let logoDataUrl: string | null = current.logo_data_url ? String(current.logo_data_url) : null;
    if (body.logo_data_url !== undefined) {
      if (!body.logo_data_url) {
        logoDataUrl = null;
      } else {
        const rawLogo = String(body.logo_data_url).trim();
        if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(rawLogo) || rawLogo.length > 1_500_000) {
          return c.json({ error: 'Logo must be a PNG, JPEG, or WebP image under 1.5 MB.' }, 400);
        }
        logoDataUrl = rawLogo;
      }
    }

    await db
      .prepare(
        `UPDATE institute_settings
         SET name = ?, tagline = ?, address = ?, phone = ?, website = ?, hours = ?, upi_id = ?,
             brand_color = ?, logo_data_url = ?, campus_lat = ?, campus_lng = ?, geofence_radius_m = ?,
             whatsapp_connected = ?, whatsapp_number = ?, admin_email = ?, resend_api_key = ?, resend_from_email = ?
         WHERE id = 1`
      )
      .bind(
        String(body.name ?? current.name ?? ''),
        String(body.tagline ?? current.tagline ?? ''),
        String(body.address ?? current.address ?? ''),
        String(body.phone ?? current.phone ?? ''),
        String(body.website ?? current.website ?? ''),
        String(body.hours ?? current.hours ?? ''),
        String(body.upi_id ?? current.upi_id ?? ''),
        brandColor,
        logoDataUrl,
        campusLat,
        campusLng,
        Math.round(geofenceRadiusM),
        body.whatsapp_connected !== undefined ? (body.whatsapp_connected ? 1 : 0) : Number(current.whatsapp_connected ?? 0),
        String(body.whatsapp_number ?? current.whatsapp_number ?? ''),
        String(body.admin_email ?? current.admin_email ?? 'official@zenstro.in').trim(),
        incomingResendKey,
        String(body.resend_from_email ?? current.resend_from_email ?? 'Laasya Innovations <onboarding@resend.dev>').trim()
      )
      .run();
    const updated = (await db.prepare(`SELECT * FROM institute_settings WHERE id = 1`).first<Record<string, unknown>>()) || {};
    const effectiveKey = String(updated.resend_api_key || '') || c.env.RESEND_API_KEY || '';
    return c.json({
      settings: {
        ...updated,
        resend_api_key: '',
        has_resend_api_key: Boolean(effectiveKey),
        resend_api_key_masked: effectiveKey ? `${effectiveKey.slice(0, 6)}...${effectiveKey.slice(-4)}` : '',
      },
    });
  });

  app.post('/api/manage/change-password', async (c) => {
    const user = c.get('user')!;
    const body = (await c.req.json().catch(() => ({}))) as {
      oldLoginId?: string;
      newLoginId?: string;
      currentPassword?: string;
      newPassword?: string;
    };
    const oldLoginId = String(body.oldLoginId ?? '').trim();
    const newLoginIdRaw = String(body.newLoginId ?? '').trim();
    const currentPassword = String(body.currentPassword ?? '');
    const newPassword = String(body.newPassword ?? '');
    if (!currentPassword || newPassword.length < 6) {
      return c.json({ error: 'Current password and a new password (min 6 chars) are required.' }, 400);
    }
    const userRow = await c.env.DB.prepare(`SELECT id, login_id, password_hash FROM users WHERE id = ?`)
      .bind(user.id)
      .first<{ id: string; login_id: string; password_hash: string }>();
    if (!userRow) return c.json({ error: 'Admin account not found.' }, 404);
    if (oldLoginId && !safeEqualString(userRow.login_id.toLowerCase(), oldLoginId.toLowerCase())) {
      return c.json({ error: 'Current Login ID is incorrect.' }, 401);
    }
    if (!verifyPassword(currentPassword, userRow.password_hash)) {
      return c.json({ error: 'Current password is incorrect.' }, 401);
    }

    const finalLoginId = newLoginIdRaw || userRow.login_id;
    if (finalLoginId.length < 3 || finalLoginId.length > 40 || !/^[a-zA-Z0-9._@-]+$/.test(finalLoginId)) {
      return c.json({ error: 'New Login ID must be 3-40 characters (letters, numbers, . _ @ -).' }, 400);
    }
    const conflict = await c.env.DB.prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?)`)
      .bind(finalLoginId)
      .first<{ id: string }>();
    if (conflict && conflict.id !== userRow.id) {
      return c.json({ error: `Login ID "${finalLoginId}" is already in use.` }, 409);
    }

    await c.env.DB.prepare(`UPDATE users SET login_id = ?, password_hash = ?, must_change_password = 0 WHERE id = ?`)
      .bind(finalLoginId, hashPassword(newPassword), user.id)
      .run();
    const authHeader = c.req.header('Authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookies = parseCookies(c.req.header('Cookie') || undefined);
    const currentToken = bearer || cookies.laasya_session || '';
    if (currentToken) {
      await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND token != ?`).bind(user.id, currentToken).run();
    }
    triggerB2AutoSync(c.env.DB, c.env, (p) => c.executionCtx.waitUntil(p));
    return c.json({
      ok: true,
      loginId: finalLoginId,
      message: `Admin credentials updated (Login ID: ${finalLoginId}).`,
    });
  });

  app.post('/api/manage/settings/test-email', async (c) => {
    const settings = await c.env.DB.prepare(`SELECT name, address, phone, admin_email FROM institute_settings WHERE id = 1`).first<{ name: string; address: string; phone: string; admin_email: string }>();
    if (!settings) return c.json({ sent: false, status: 'Missing settings' }, 500);
    const result = await sendResendEmail(c.env.DB, c.env, {
      to: settings.admin_email,
      subject: `${settings.name} - Test Email Verification`,
      text: `${settings.name}\n${settings.address}\nPhone: ${settings.phone}\n\nYour Resend email configuration is working.`,
      html: `<p><strong>${escapeHtml(settings.name)}</strong><br/>${escapeHtml(settings.address)}<br/>Phone: ${escapeHtml(settings.phone)}</p><p>Your Resend email configuration is working.</p>`,
      purpose: 'test_email',
    });
    return c.json(result);
  });

  app.post('/api/manage/storage/test', async (c) => {
    const b2 = getB2Config(c.env);
    if (!b2) return c.json({ ok: false, error: 'Backblaze B2 credentials not configured' }, 400);
    try {
      const auth = await authorizeB2(b2);
      return c.json({ ok: true, bucketName: b2.bucketName, apiUrl: auth.apiUrl });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : 'B2 error' }, 500);
    }
  });

  app.post('/api/manage/storage/backup', async (c) => {
    const b2 = getB2Config(c.env);
    if (!b2) return c.json({ ok: false, error: 'Backblaze B2 credentials not configured' }, 400);
    const fileName = `backups/snapshot_${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    try {
      const uploaded = await uploadSnapshotToB2(c.env.DB, b2, fileName);
      await uploadSnapshotToB2(c.env.DB, b2, 'backups/latest_snapshot.json');
      return c.json({ ok: true, ...uploaded });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : 'B2 backup error' }, 500);
    }
  });

  // WhatsApp & Billing
  app.get('/api/manage/whatsapp', async (c) => {
    const settings = await c.env.DB.prepare(`SELECT whatsapp_connected, whatsapp_number, name FROM institute_settings WHERE id = 1`).first();
    const logs = (await c.env.DB.prepare(`SELECT * FROM whatsapp_logs ORDER BY created_at DESC LIMIT 100`).all()).results;
    return c.json({ settings, logs });
  });

  app.post('/api/manage/whatsapp/toggle', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { connected?: boolean; number?: string };
    await c.env.DB.prepare(`UPDATE institute_settings SET whatsapp_connected = ?, whatsapp_number = COALESCE(?, whatsapp_number) WHERE id = 1`)
      .bind(body.connected ? 1 : 0, body.number || null)
      .run();
    return c.json({ ok: true });
  });
}
