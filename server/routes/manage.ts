import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import QRCode from 'qrcode';
import { currentMonthISO, hashPassword, normalizeLoginId, todayISO, verifyPassword } from '../db.js';
import {
  buildStudentProgressReport,
  computeGrade,
  createAlert,
  escapeHtml,
  generateReceiptNo,
  generateSessionCode,
  getEnvB2Config,
  getLiveRegistrationState,
  recordWhatsApp,
  requireRole,
  safeEqualString,
  sendResendEmail,
  triggerB2AutoSync,
  uid,
  uploadSnapshotToB2,
  type AuthedRequest,
} from '../helpers.js';
import { authorizeB2, uploadToB2 } from '../../shared/b2.js';

const ENQUIRY_STATUSES = ['New', 'Demo Booked', 'Contacted', 'Enrolled', 'Closed'] as const;

function nextRollNo(db: DatabaseSync): string {
  const year = new Date().getFullYear();
  const prefix = `LI-${year}-`;
  const rows = db.prepare(`SELECT roll_no FROM students WHERE roll_no LIKE ?`).all(`${prefix}%`) as Array<{ roll_no: string }>;
  let maxSeq = 0;
  for (const r of rows) {
    const tail = r.roll_no.slice(prefix.length);
    const n = Number.parseInt(tail, 10);
    if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

export function createManageRouter(db: DatabaseSync): Router {
  const router = Router();
  router.use(requireRole(['owner']));
  router.use((req: AuthedRequest, res, next) => {
    if (req.user?.mustChangePassword) {
      res.status(403).json({
        error: 'Password change required before accessing admin portal.',
        mustChangePassword: true,
      });
      return;
    }
    next();
  });

  // Admin Notifications (Student Forgot Password OTPs + Pending Live Registrations)
  router.get('/notifications', (_req, res) => {
    const nowIso = new Date().toISOString();
    const studentOtps = db
      .prepare(
        `SELECT id, target_name as studentName, target_mobile as mobile, target_email as email,
                otp_code as otpCode, delivered_to as deliveredTo, expires_at as expiresAt, created_at as createdAt
         FROM password_reset_otps
         WHERE role = 'student' AND used = 0 AND expires_at > ?
         ORDER BY created_at DESC`
      )
      .all(nowIso);

    const pendingLiveRegistrations = db
      .prepare(
        `SELECT id, name, phone, email, parent_name as parentName, parent_phone as parentPhone,
                courses_json, batch_ids_json, created_at as createdAt
         FROM live_registrations
         WHERE status = 'pending'
         ORDER BY created_at DESC`
      )
      .all()
      .map((r: Record<string, unknown>) => ({
        ...r,
        courses: JSON.parse(String(r.courses_json || '[]')),
        batchIds: JSON.parse(String(r.batch_ids_json || '[]')),
      }));

    res.json({
      studentOtps,
      pendingLiveRegistrations,
      pendingLiveRegistrationsCount: pendingLiveRegistrations.length,
    });
  });

  // 1. Dashboard Overview
  router.get('/dashboard', (_req, res) => {
    const today = todayISO();
    const month = currentMonthISO();
    db.prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`).run(
      new Date().toISOString(),
      today
    );
    const dayName = new Date(today + 'T00:00:00Z').toLocaleDateString('en-US', {
      weekday: 'long',
      timeZone: 'UTC',
    });

    const batches = db
      .prepare(
        `SELECT b.*, t.name as teacher_name,
                (SELECT COUNT(*) FROM student_batches sb WHERE sb.batch_id = b.id) as enrolled_count
         FROM batches b
         LEFT JOIN teachers t ON t.id = b.teacher_id
         WHERE b.status = 'Active'
         ORDER BY b.start_time ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const todayClasses = batches.map((b) => {
      const att = db
        .prepare(
          `SELECT status, COUNT(*) as cnt FROM attendance_records
           WHERE batch_id = ? AND date = ? GROUP BY status`
        )
        .all(b.id as string, today) as Array<{ status: string; cnt: number }>;
      const activeQr = db
        .prepare(`SELECT id, session_code, started_at FROM qr_sessions WHERE batch_id = ? AND date = ? AND status = 'active'`)
        .get(b.id as string, today) as { id: string; session_code: string; started_at: string } | undefined;

      return {
        id: b.id,
        code: b.code,
        name: b.name,
        courses: JSON.parse(b.courses_json as string),
        teacherName: b.teacher_name,
        startTime: b.start_time,
        endTime: b.end_time,
        room: b.room,
        enrolledCount: b.enrolled_count,
        presentCount: att.find((a) => a.status === 'present')?.cnt ?? 0,
        lateCount: att.find((a) => a.status === 'late')?.cnt ?? 0,
        absentCount: att.find((a) => a.status === 'absent')?.cnt ?? 0,
        activeQr: activeQr || null,
      };
    });

    const absentToday = db
      .prepare(
        `SELECT ar.id, ar.batch_id, b.name as batch_name, s.id as student_id, s.roll_no, s.name as student_name,
                s.parent_name, s.parent_phone, ar.marked_at
         FROM attendance_records ar
         JOIN students s ON s.id = ar.student_id
         JOIN batches b ON b.id = ar.batch_id
         WHERE ar.date = ? AND ar.status = 'absent'
         ORDER BY ar.marked_at DESC`
      )
      .all(today);

    const feesCollectedRow = db
      .prepare(
        `SELECT COALESCE(SUM(amount), 0) as total
         FROM fee_invoices
         WHERE status = 'paid' AND (month = ? OR verified_at LIKE ?)`
      )
      .get(month, `${month}%`) as { total: number };

    const pendingFeesCountRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM fee_invoices WHERE status = 'pending_verification'`)
      .get() as { cnt: number };

    const dueFeesRow = db
      .prepare(`SELECT COALESCE(SUM(amount), 0) as total, COUNT(*) as cnt FROM fee_invoices WHERE status = 'due'`)
      .get() as { total: number; cnt: number };

    const pendingPayments = db
      .prepare(
        `SELECT fi.*, s.name as student_name, s.roll_no, s.parent_name, b.name as batch_name
         FROM fee_invoices fi
         JOIN students s ON s.id = fi.student_id
         JOIN batches b ON b.id = fi.batch_id
         WHERE fi.status = 'pending_verification'
         ORDER BY fi.paid_at DESC`
      )
      .all();

    const newEnquiries = db
      .prepare(`SELECT * FROM enquiries WHERE status IN ('New', 'Demo Booked') ORDER BY created_at DESC LIMIT 5`)
      .all() as Array<Record<string, unknown>>;

    const draftTests = db
      .prepare(`SELECT t.*, b.name as batch_name FROM tests t JOIN batches b ON b.id = t.batch_id WHERE t.status = 'draft'`)
      .all();

    const totalStudents = (db.prepare(`SELECT COUNT(*) as cnt FROM students WHERE status = 'Active'`).get() as { cnt: number }).cnt;
    const liveRegSettings = db
      .prepare(`SELECT live_registration_enabled, live_registration_expires_at FROM institute_settings WHERE id = 1`)
      .get() as { live_registration_enabled?: number | null; live_registration_expires_at?: string | null } | undefined;
    const pendingLiveRegCount = (
      db.prepare(`SELECT COUNT(*) as cnt FROM live_registrations WHERE status = 'pending'`).get() as { cnt: number }
    ).cnt;

    res.json({
      today,
      dayName,
      isSundayClosed: dayName === 'Sunday',
      metrics: {
        totalStudents,
        activeBatches: batches.length,
        feesCollectedMonth: feesCollectedRow.total,
        pendingVerificationCount: pendingFeesCountRow.cnt,
        dueFeesTotal: dueFeesRow.total,
        dueFeesCount: dueFeesRow.cnt,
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
      newEnquiries: newEnquiries.map((e) => ({ ...e, courses: JSON.parse(e.courses_json as string) })),
      draftTests,
    });
  });

  // 1b. 30-Day Live Student Self-Registration Queue & Toggle
  router.get('/live-registrations', (_req, res) => {
    const settings = db
      .prepare(`SELECT live_registration_enabled, live_registration_expires_at FROM institute_settings WHERE id = 1`)
      .get() as { live_registration_enabled?: number | null; live_registration_expires_at?: string | null } | undefined;
    const rows = db
      .prepare(`SELECT * FROM live_registrations ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC`)
      .all() as Array<Record<string, unknown>>;
    const batches = db
      .prepare(`SELECT id, code, name, start_time, end_time, monthly_fee, courses_json FROM batches WHERE status = 'Active' ORDER BY start_time ASC`)
      .all() as Array<Record<string, unknown>>;

    const mapped: Array<Record<string, unknown> & { status: string; batchIds: string[]; courses: string[] }> = rows.map(
      (r) => ({
        ...r,
        status: String(r.status || 'pending'),
        batchIds: JSON.parse(String(r.batch_ids_json || '[]')) as string[],
        courses: JSON.parse(String(r.courses_json || '[]')) as string[],
      })
    );

    res.json({
      liveRegistration: getLiveRegistrationState(settings),
      pending: mapped.filter((r) => r.status === 'pending'),
      approved: mapped.filter((r) => r.status === 'approved'),
      batches: batches.map((b) => ({ ...b, courses: JSON.parse(String(b.courses_json || '[]')) })),
    });
  });

  router.post('/live-registrations/toggle', (req, res) => {
    const enabled = Boolean(req.body?.enabled);
    const resetWindow30Days = Boolean(req.body?.resetWindow30Days);
    const current = db
      .prepare(`SELECT live_registration_expires_at FROM institute_settings WHERE id = 1`)
      .get() as { live_registration_expires_at?: string | null } | undefined;

    let nextExpiresAt = current?.live_registration_expires_at || null;
    if (enabled) {
      const currentExpMs = nextExpiresAt ? new Date(nextExpiresAt).getTime() : 0;
      if (resetWindow30Days || !nextExpiresAt || Number.isNaN(currentExpMs) || currentExpMs <= Date.now()) {
        nextExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      }
    }

    db.prepare(
      `UPDATE institute_settings SET live_registration_enabled = ?, live_registration_expires_at = ? WHERE id = 1`
    ).run(enabled ? 1 : 0, nextExpiresAt);

    const updated = db
      .prepare(`SELECT live_registration_enabled, live_registration_expires_at FROM institute_settings WHERE id = 1`)
      .get() as { live_registration_enabled?: number | null; live_registration_expires_at?: string | null };
    triggerB2AutoSync(db);
    res.json({ ok: true, liveRegistration: getLiveRegistrationState(updated) });
  });

  router.put('/live-registrations/:id', (req, res) => {
    const regId = String(req.params.id);
    const reg = db
      .prepare(`SELECT * FROM live_registrations WHERE id = ?`)
      .get(regId) as Record<string, unknown> | undefined;
    if (!reg) {
      res.status(404).json({ error: 'Live registration entry not found.' });
      return;
    }
    if (reg.status === 'approved') {
      res.status(409).json({ error: 'Approved registrations can be edited from the Students page.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const cleanName = String(body.name || '').trim();
    const cleanPhone = normalizeLoginId(String(body.phone || ''));
    const cleanParentName = String(body.parentName || '').trim();
    const cleanParentPhone = normalizeLoginId(String(body.parentPhone || ''));
    const cleanEmail = String(body.email || '').trim().toLowerCase();
    const cleanQualification = String(body.qualificationOrSchool || '').trim();
    const cleanAddress = String(body.address || '').trim();
    const cleanNotes = String(body.notes || '').trim();

    if (!cleanName) {
      res.status(400).json({ error: 'Student full name is required.' });
      return;
    }
    if (!/^\d{10}$/.test(cleanPhone)) {
      res.status(400).json({ error: 'Enter a valid 10-digit student mobile number.' });
      return;
    }
    if (!cleanParentName) {
      res.status(400).json({ error: 'Parent / Guardian name is required.' });
      return;
    }
    if (!/^\d{10}$/.test(cleanParentPhone)) {
      res.status(400).json({ error: 'Enter a valid 10-digit parent/guardian mobile number.' });
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Enter a valid email address or leave it blank.' });
      return;
    }

    const parentLoginId = `P${cleanPhone}`;
    const dupUser = db
      .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?) OR LOWER(login_id) = LOWER(?)`)
      .get(cleanPhone, parentLoginId);
    if (dupUser) {
      res.status(409).json({
        error: `Mobile Login ID "${cleanPhone}" or "${parentLoginId}" already exists in Students/Users.`,
      });
      return;
    }
    const dupPending = db
      .prepare(`SELECT id FROM live_registrations WHERE id != ? AND status = 'pending' AND phone = ?`)
      .get(regId, cleanPhone);
    if (dupPending) {
      res.status(409).json({
        error: `Another pending live registration already uses mobile "${cleanPhone}".`,
      });
      return;
    }

    const rawCourses = Array.isArray(body.courses) ? body.courses : [];
    const cleanCourses = Array.from(
      new Set(rawCourses.map((x) => String(x || '').trim()).filter(Boolean))
    );

    const rawBatchIds = Array.isArray(body.batchIds) ? body.batchIds : [];
    const validBatchIds = Array.from(
      new Set(rawBatchIds.map((x) => String(x || '').trim()).filter(Boolean))
    ).filter((bid) => Boolean(db.prepare(`SELECT id FROM batches WHERE id = ?`).get(bid)));

    if (validBatchIds.length === 0 && cleanCourses.length === 0) {
      res.status(400).json({ error: 'Select at least one course or batch.' });
      return;
    }

    db.prepare(
      `UPDATE live_registrations
       SET name = ?, phone = ?, email = ?, parent_name = ?, parent_phone = ?,
           batch_ids_json = ?, courses_json = ?, address = ?, qualification_or_school = ?, notes = ?
       WHERE id = ?`
    ).run(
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
    );

    triggerB2AutoSync(db);
    res.json({ ok: true });
  });

  router.post('/live-registrations/:id/approve', (req, res) => {
    const regId = String(req.params.id);
    const reg = db
      .prepare(`SELECT * FROM live_registrations WHERE id = ?`)
      .get(regId) as Record<string, unknown> | undefined;
    if (!reg) {
      res.status(404).json({ error: 'Live registration entry not found.' });
      return;
    }
    if (reg.status === 'approved') {
      res.status(409).json({ error: 'This student registration has already been approved.' });
      return;
    }

    const mobile = normalizeLoginId(String(reg.phone || ''));
    if (!/^\d{10}$/.test(mobile)) {
      res.status(400).json({ error: 'Registration does not have a valid 10-digit mobile number.' });
      return;
    }
    const parentLoginId = `P${mobile}`;
    const dupUser = db
      .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?) OR LOWER(login_id) = LOWER(?)`)
      .get(mobile, parentLoginId);
    if (dupUser) {
      res.status(409).json({ error: `Mobile Login ID "${mobile}" or "${parentLoginId}" already exists in Students/Users.` });
      return;
    }

    const requestedBatchIds: string[] = Array.isArray(req.body?.batchIds)
      ? req.body.batchIds.map(String)
      : (JSON.parse(String(reg.batch_ids_json || '[]')) as string[]);
    const validBatchIds = requestedBatchIds.filter((bid: string) =>
      Boolean(db.prepare(`SELECT id FROM batches WHERE id = ?`).get(bid))
    );

    const studentId = uid('stu');
    const rollNo = nextRollNo(db);
    const today = todayISO();
    const defaultTempPassword = mobile.slice(-4);
    const cleanEmail = String(reg.email || '').trim().toLowerCase();
    const pName = String(reg.parent_name || '').trim() || `${String(reg.name).trim()} (Parent)`;
    const pPhone = String(reg.parent_phone || '').trim() || mobile;

    db.prepare(
      `INSERT INTO students (id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone, parent_email)
       VALUES (?, ?, ?, ?, ?, ?, 'Active', ?, ?, '')`
    ).run(studentId, rollNo, String(reg.name).trim(), mobile, cleanEmail, today, pName, pPhone);

    const generateInvoice = Boolean(req.body?.generateInvoice);
    for (const bid of validBatchIds) {
      db.prepare(`INSERT OR IGNORE INTO student_batches (student_id, batch_id) VALUES (?, ?)`).run(studentId, bid);
      if (generateInvoice) {
        const b = db.prepare(`SELECT id, name, monthly_fee FROM batches WHERE id = ?`).get(bid) as
          | { id: string; name: string; monthly_fee: number }
          | undefined;
        if (b) {
          const month = currentMonthISO();
          db.prepare(
            `INSERT INTO fee_invoices (id, student_id, batch_id, title, month, amount, due_date, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'due')`
          ).run(uid('inv'), studentId, b.id, `Tuition Fee - ${b.name}`, month, b.monthly_fee, `${month}-20`);
        }
      }
    }

    const tempHash = hashPassword(defaultTempPassword);
    db.prepare(
      `INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id)
       VALUES (?, ?, ?, ?, 1, 'student', ?, ?, ?)`
    ).run(uid('u'), mobile, cleanEmail, tempHash, String(reg.name).trim(), mobile, studentId);

    const parentUserId = uid('u');
    db.prepare(
      `INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id)
       VALUES (?, ?, '', ?, 1, 'parent', ?, ?, ?)`
    ).run(parentUserId, parentLoginId, tempHash, pName, pPhone, studentId);
    db.prepare(`INSERT OR IGNORE INTO parent_children (parent_user_id, student_id) VALUES (?, ?)`).run(
      parentUserId,
      studentId
    );

    db.prepare(
      `UPDATE live_registrations SET status = 'approved', approved_student_id = ?, reviewed_at = ? WHERE id = ?`
    ).run(studentId, new Date().toISOString(), regId);

    triggerB2AutoSync(db);
    res.json({
      ok: true,
      studentId,
      rollNo,
      loginId: mobile,
      tempPassword: defaultTempPassword,
      parentLoginId,
      parentTempPassword: defaultTempPassword,
    });
  });

  router.delete('/live-registrations/:id', (req, res) => {
    const regId = String(req.params.id);
    const existing = db.prepare(`SELECT id FROM live_registrations WHERE id = ?`).get(regId);
    if (!existing) {
      res.status(404).json({ error: 'Live registration entry not found.' });
      return;
    }
    db.prepare(`DELETE FROM live_registrations WHERE id = ?`).run(regId);
    triggerB2AutoSync(db);
    res.json({ ok: true });
  });

  // 2. Attendance & Live QR
  router.get('/attendance', async (req, res) => {
    const today = todayISO();
    db.prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`).run(
      new Date().toISOString(),
      today
    );
    const date = (req.query.date as string) || today;
    const batchId = (req.query.batchId as string) || '';

    const batches = db
      .prepare(
        `SELECT b.id, b.code, b.name, b.start_time, b.end_time, b.room, t.name as teacher_name,
                (SELECT COUNT(*) FROM student_batches sb WHERE sb.batch_id = b.id) as enrolled_count
         FROM batches b
         LEFT JOIN teachers t ON t.id = b.teacher_id
         WHERE b.status = 'Active'
         ORDER BY b.start_time ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const activeSessionsRaw = db
      .prepare(
        `SELECT q.*, b.name as batch_name, b.code as batch_code
         FROM qr_sessions q
         JOIN batches b ON b.id = q.batch_id
         WHERE q.date = ? AND q.status = 'active'`
      )
      .all(date) as Array<Record<string, unknown>>;

    const activeSessions = await Promise.all(
      activeSessionsRaw.map(async (s) => {
        const scannedStudents = db
          .prepare(
            `SELECT ar.student_id, st.name, st.roll_no, ar.marked_at, ar.distance_m, ar.source
             FROM attendance_records ar
             JOIN students st ON st.id = ar.student_id
             WHERE ar.batch_id = ? AND ar.date = ? AND ar.status IN ('present', 'late')
             ORDER BY ar.marked_at DESC`
          )
          .all(s.batch_id as string, date);
        const totalInBatch = (
          db.prepare(`SELECT COUNT(*) as cnt FROM student_batches WHERE batch_id = ?`).get(s.batch_id as string) as { cnt: number }
        ).cnt;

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

    const registerQuery = batchId
      ? `SELECT sb.batch_id, b.name as batch_name, s.id as student_id, s.roll_no, s.name as student_name, s.parent_phone,
                ar.status, ar.source, ar.distance_m, ar.marked_at
         FROM student_batches sb
         JOIN students s ON s.id = sb.student_id
         JOIN batches b ON b.id = sb.batch_id
         LEFT JOIN attendance_records ar ON ar.student_id = s.id AND ar.batch_id = sb.batch_id AND ar.date = ?
         WHERE sb.batch_id = ?
         ORDER BY s.roll_no ASC`
      : `SELECT sb.batch_id, b.name as batch_name, s.id as student_id, s.roll_no, s.name as student_name, s.parent_phone,
                ar.status, ar.source, ar.distance_m, ar.marked_at
         FROM student_batches sb
         JOIN students s ON s.id = sb.student_id
         JOIN batches b ON b.id = sb.batch_id
         LEFT JOIN attendance_records ar ON ar.student_id = s.id AND ar.batch_id = sb.batch_id AND ar.date = ?
         ORDER BY b.start_time ASC, s.roll_no ASC`;

    const register = batchId
      ? db.prepare(registerQuery).all(date, batchId)
      : db.prepare(registerQuery).all(date);

    res.json({ date, batches, activeSessions, register });
  });

  router.post('/attendance/qr/start', (req, res) => {
    const { batchId } = req.body ?? {};
    const today = todayISO();
    const date = (req.body?.date as string) || today;
    if (!batchId) {
      res.status(400).json({ error: 'batchId is required' });
      return;
    }
    if (date !== today) {
      res.status(400).json({ error: 'Live QR attendance can only be started for today.' });
      return;
    }
    db.prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`).run(
      new Date().toISOString(),
      today
    );
    const existing = db
      .prepare(`SELECT id, session_code FROM qr_sessions WHERE batch_id = ? AND date = ? AND status = 'active'`)
      .get(batchId, date) as { id: string; session_code: string } | undefined;
    if (existing) {
      res.json({ sessionId: existing.id, sessionCode: existing.session_code, alreadyActive: true });
      return;
    }
    const settings = db
      .prepare(`SELECT campus_lat, campus_lng, geofence_radius_m FROM institute_settings WHERE id = 1`)
      .get() as { campus_lat: number; campus_lng: number; geofence_radius_m: number };

    const id = uid('qr');
    const code = generateSessionCode();
    db.prepare(
      `INSERT INTO qr_sessions (id, batch_id, session_code, date, status, campus_lat, campus_lng, radius_m, started_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`
    ).run(id, batchId, code, date, settings.campus_lat, settings.campus_lng, settings.geofence_radius_m, new Date().toISOString());

    res.status(201).json({ sessionId: id, sessionCode: code });
  });

  router.post('/attendance/qr/:sessionId/rotate', (req, res) => {
    const { sessionId } = req.params;
    const today = todayISO();
    db.prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`).run(
      new Date().toISOString(),
      today
    );
    const session = db
      .prepare(`SELECT id, session_code, date, status FROM qr_sessions WHERE id = ?`)
      .get(sessionId) as { id: string; session_code: string; date: string; status: string } | undefined;
    if (!session || session.status !== 'active' || session.date !== today) {
      res.status(404).json({ error: 'Active QR session for today not found' });
      return;
    }
    let nextCode = generateSessionCode();
    if (nextCode === session.session_code) {
      nextCode = generateSessionCode();
    }
    db.prepare(`UPDATE qr_sessions SET session_code = ?, started_at = ? WHERE id = ?`).run(
      nextCode,
      new Date().toISOString(),
      session.id
    );
    res.json({ ok: true, sessionId: session.id, sessionCode: nextCode });
  });

  router.post('/attendance/qr/:sessionId/simulate', (req, res) => {
    const { sessionId } = req.params;
    const session = db
      .prepare(`SELECT q.*, b.name as batch_name FROM qr_sessions q JOIN batches b ON b.id = q.batch_id WHERE q.id = ?`)
      .get(sessionId) as
      | { id: string; batch_id: string; batch_name: string; date: string; status: string }
      | undefined;

    if (!session || session.status !== 'active') {
      res.status(404).json({ error: 'Active QR session not found' });
      return;
    }

    const unscanned = db
      .prepare(
        `SELECT s.id, s.name, s.parent_name, s.parent_phone
         FROM student_batches sb
         JOIN students s ON s.id = sb.student_id
         WHERE sb.batch_id = ?
           AND NOT EXISTS (
             SELECT 1 FROM attendance_records ar
             WHERE ar.batch_id = sb.batch_id AND ar.student_id = s.id AND ar.date = ?
           )
         ORDER BY s.roll_no ASC`
      )
      .all(session.batch_id, session.date) as Array<{
      id: string;
      name: string;
      parent_name: string;
      parent_phone: string;
    }>;

    // Simulate up to 2 students scanning per click so the user sees the live count increment smoothly
    const toScan = unscanned.slice(0, Math.min(2, unscanned.length));
    const now = new Date().toISOString();
    for (let i = 0; i < toScan.length; i++) {
      const st = toScan[i];
      const dist = 14 + i * 9;
      db.prepare(
        `INSERT INTO attendance_records (id, batch_id, student_id, date, status, source, qr_session_id, distance_m, marked_at)
         VALUES (?, ?, ?, ?, 'present', 'qr', ?, ?, ?)`
      ).run(uid('att'), session.batch_id, st.id, session.date, session.id, dist, now);

      createAlert(
        db,
        st.id,
        'attendance',
        `Checked In: ${session.batch_name}`,
        `${st.name} scanned campus QR (${dist}m from campus) for ${session.batch_name}.`
      );
      recordWhatsApp(
        db,
        `${st.parent_name} (Parent of ${st.name})`,
        st.parent_phone,
        'attendance_checkin',
        `Laasya Innovations: ${st.name} checked in for ${session.batch_name} via Campus QR.`
      );
    }

    res.json({
      simulatedCount: toScan.length,
      remainingUnscanned: unscanned.length - toScan.length,
    });
  });

  router.post('/attendance/qr/:sessionId/close', (req, res) => {
    const { sessionId } = req.params;
    const session = db
      .prepare(`SELECT q.*, b.name as batch_name FROM qr_sessions q JOIN batches b ON b.id = q.batch_id WHERE q.id = ?`)
      .get(sessionId) as
      | { id: string; batch_id: string; batch_name: string; date: string; status: string }
      | undefined;

    if (!session || session.status !== 'active') {
      res.status(404).json({ error: 'Active QR session not found' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE id = ?`).run(now, session.id);

    const missing = db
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
      .all(session.batch_id, session.date) as Array<{
      id: string;
      name: string;
      parent_name: string;
      parent_phone: string;
    }>;

    for (const st of missing) {
      db.prepare(
        `INSERT INTO attendance_records (id, batch_id, student_id, date, status, source, qr_session_id, distance_m, marked_at)
         VALUES (?, ?, ?, ?, 'absent', 'auto_absent', ?, NULL, ?)`
      ).run(uid('att'), session.batch_id, st.id, session.date, session.id, now);

      createAlert(
        db,
        st.id,
        'attendance',
        `Absent Alert: ${session.batch_name}`,
        `${st.name} was marked absent for ${session.batch_name} on ${session.date}.`
      );
      recordWhatsApp(
        db,
        `${st.parent_name} (Parent of ${st.name})`,
        st.parent_phone,
        'attendance_absent',
        `Laasya Innovations: ${st.name} was marked ABSENT for ${session.batch_name} on ${session.date}. Please call +91 98856 46700 if informed.`
      );
    }

    res.json({ closed: true, markedAbsentCount: missing.length });
  });

  router.post('/attendance/manual', (req, res) => {
    const { batchId, studentId, date, status } = req.body ?? {};
    if (!batchId || !studentId || !date || !['present', 'absent', 'late'].includes(status)) {
      res.status(400).json({ error: 'Invalid attendance payload' });
      return;
    }
    const now = new Date().toISOString();
    const existing = db
      .prepare(`SELECT id FROM attendance_records WHERE batch_id = ? AND student_id = ? AND date = ?`)
      .get(batchId, studentId, date) as { id: string } | undefined;

    if (existing) {
      db.prepare(`UPDATE attendance_records SET status = ?, source = 'manual', marked_at = ? WHERE id = ?`).run(
        status,
        now,
        existing.id
      );
    } else {
      db.prepare(
        `INSERT INTO attendance_records (id, batch_id, student_id, date, status, source, qr_session_id, distance_m, marked_at)
         VALUES (?, ?, ?, ?, ?, 'manual', NULL, NULL, ?)`
      ).run(uid('att'), batchId, studentId, date, status, now);
    }
    res.json({ ok: true });
  });

  // 3. Batches
  router.get('/batches', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT b.*, t.name as teacher_name,
                (SELECT COUNT(*) FROM student_batches sb WHERE sb.batch_id = b.id) as enrolled_count
         FROM batches b
         LEFT JOIN teachers t ON t.id = b.teacher_id
         ORDER BY b.start_time ASC`
      )
      .all() as Array<Record<string, unknown>>;
    const teachers = db.prepare(`SELECT id, name, specialization FROM teachers ORDER BY name ASC`).all();
    res.json({
      batches: rows.map((b) => ({ ...b, courses: JSON.parse(b.courses_json as string) })),
      teachers,
    });
  });

  router.post('/batches', (req, res) => {
    const { code, name, courses, teacherId, days, startTime, endTime, room, monthlyFee, capacity } = req.body ?? {};
    if (!code || !name || !Array.isArray(courses) || courses.length === 0) {
      res.status(400).json({ error: 'Batch code, name, and courses are required' });
      return;
    }
    const id = uid('bat');
    db.prepare(
      `INSERT INTO batches (id, code, name, courses_json, teacher_id, days, start_time, end_time, room, monthly_fee, capacity, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')`
    ).run(
      id,
      String(code).trim(),
      String(name).trim(),
      JSON.stringify(courses),
      teacherId || null,
      days || 'Mon - Sat',
      startTime || '09:00',
      endTime || '10:30',
      room || 'Lab 1',
      Number(monthlyFee) || 3000,
      Number(capacity) || 24
    );
    triggerB2AutoSync(db);
    res.status(201).json({ id });
  });

  router.put('/batches/:id', (req, res) => {
    const { code, name, courses, teacherId, days, startTime, endTime, room, monthlyFee, capacity, status } = req.body ?? {};
    db.prepare(
      `UPDATE batches
       SET code = ?, name = ?, courses_json = ?, teacher_id = ?, days = ?, start_time = ?, end_time = ?,
           room = ?, monthly_fee = ?, capacity = ?, status = ?
       WHERE id = ?`
    ).run(
      code,
      name,
      JSON.stringify(courses || []),
      teacherId || null,
      days || 'Mon - Sat',
      startTime || '09:00',
      endTime || '10:30',
      room || 'Lab 1',
      Number(monthlyFee) || 3000,
      Number(capacity) || 24,
      status || 'Active',
      req.params.id
    );
    triggerB2AutoSync(db);
    res.json({ ok: true });
  });

  router.delete('/batches/:id', (req, res) => {
    db.prepare(`DELETE FROM batches WHERE id = ?`).run(req.params.id);
    triggerB2AutoSync(db);
    res.json({ ok: true });
  });

  // 4. Students (Owner & Teacher directory only)
  router.get('/students', (_req, res) => {
    const nowIso = new Date().toISOString();
    const students = db.prepare(`SELECT * FROM students ORDER BY roll_no ASC`).all() as Array<Record<string, unknown>>;
    const enrollments = db
      .prepare(
        `SELECT sb.student_id, b.id as batch_id, b.code, b.name, b.courses_json
         FROM student_batches sb
         JOIN batches b ON b.id = sb.batch_id`
      )
      .all() as Array<{ student_id: string; batch_id: string; code: string; name: string; courses_json: string }>;

    const batches = db.prepare(`SELECT id, code, name, monthly_fee FROM batches WHERE status = 'Active' ORDER BY start_time ASC`).all();

    res.json({
      students: students.map((s) => {
        const myBatches = enrollments.filter((e) => e.student_id === s.id);
        const att = db
          .prepare(`SELECT status FROM attendance_records WHERE student_id = ?`)
          .all(s.id as string) as Array<{ status: string }>;
        const present = att.filter((a) => a.status === 'present' || a.status === 'late').length;
        const attPct = att.length > 0 ? Math.round((present / att.length) * 100) : 100;
        const dueAmount = (
          db
            .prepare(`SELECT COALESCE(SUM(amount), 0) as total FROM fee_invoices WHERE student_id = ? AND status IN ('due', 'rejected')`)
            .get(s.id as string) as { total: number }
        ).total;

        const userRow = db
          .prepare(`SELECT id, login_id, must_change_password FROM users WHERE linked_student_id = ? AND role = 'student'`)
          .get(s.id as string) as { id: string; login_id: string; must_change_password: number } | undefined;
        const parentRow = db
          .prepare(`SELECT login_id, must_change_password FROM users WHERE linked_student_id = ? AND role = 'parent'`)
          .get(s.id as string) as { login_id: string; must_change_password: number } | undefined;

        const activeOtp = userRow
          ? (db
              .prepare(
                `SELECT otp_code as otpCode, delivered_to as deliveredTo, expires_at as expiresAt, created_at as createdAt
                 FROM password_reset_otps
                 WHERE user_id = ? AND used = 0 AND expires_at > ?
                 ORDER BY created_at DESC LIMIT 1`
              )
              .get(userRow.id, nowIso) as
              | { otpCode: string; deliveredTo: string; expiresAt: string; createdAt: string }
              | undefined)
          : undefined;

        const stuLoginId = userRow?.login_id || normalizeLoginId(String(s.phone || ''));
        return {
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
        };
      }),
      batches,
    });
  });

  router.post('/students', (req, res) => {
    const {
      name,
      phone,
      email,
      initialPassword,
      parentName,
      parentPhone,
      parentEmail,
      batchIds,
      generateInvoice,
    } = req.body ?? {};
    if (!name || !phone || !parentName || !parentPhone) {
      res.status(400).json({ error: 'Student name, mobile number, parent name, and parent phone are required.' });
      return;
    }

    const loginId = normalizeLoginId(String(phone));
    if (!loginId) {
      res.status(400).json({ error: 'Valid student mobile number is required as Login ID.' });
      return;
    }
    const parentLoginId = `P${loginId}`;
    const existingUser = db
      .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?) OR LOWER(login_id) = LOWER(?)`)
      .get(loginId, parentLoginId);
    if (existingUser) {
      res.status(409).json({ error: `A student/user with mobile Login ID "${loginId}" already exists.` });
      return;
    }

    const rollNo = nextRollNo(db);
    const id = uid('stu');
    const studentEmail = String(email || '').trim().toLowerCase();
    const pEmail = String(parentEmail || '').trim().toLowerCase();
    const today = todayISO();
    const digitsOnly = loginId.replace(/\D/g, '');
    const defaultLast4 = digitsOnly.length >= 4 ? digitsOnly.slice(-4) : '1234';
    const assignedPass = String(initialPassword || '').trim() || defaultLast4;

    db.prepare(
      `INSERT INTO students (id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone, parent_email)
       VALUES (?, ?, ?, ?, ?, ?, 'Active', ?, ?, ?)`
    ).run(id, rollNo, String(name).trim(), String(phone).trim(), studentEmail, today, String(parentName).trim(), String(parentPhone).trim(), pEmail);

    const selectedBatches = Array.isArray(batchIds) ? batchIds : [];
    for (const bid of selectedBatches) {
      db.prepare(`INSERT OR IGNORE INTO student_batches (student_id, batch_id) VALUES (?, ?)`).run(id, String(bid));
      if (generateInvoice) {
        const b = db.prepare(`SELECT id, name, monthly_fee FROM batches WHERE id = ?`).get(String(bid)) as
          | { id: string; name: string; monthly_fee: number }
          | undefined;
        if (b) {
          const invId = uid('inv');
          const month = currentMonthISO();
          db.prepare(
            `INSERT INTO fee_invoices (id, student_id, batch_id, title, month, amount, due_date, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'due')`
          ).run(invId, id, b.id, `Tuition Fee - ${b.name}`, month, b.monthly_fee, `${month}-20`);
        }
      }
    }

    // Create student login (ID = mobile, temp pass = last 4 digits unless specified) & parent login (ID = P + mobile, temp pass = last 4 digits)
    db.prepare(
      `INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id)
       VALUES (?, ?, ?, ?, 1, 'student', ?, ?, ?)`
    ).run(uid('u'), loginId, studentEmail, hashPassword(assignedPass), String(name).trim(), String(phone).trim(), id);

    const parentUserId = uid('u');
    db.prepare(
      `INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id)
       VALUES (?, ?, ?, ?, 1, 'parent', ?, ?, ?)`
    ).run(parentUserId, parentLoginId, pEmail, hashPassword(defaultLast4), String(parentName).trim(), String(parentPhone).trim(), id);
    db.prepare(`INSERT OR IGNORE INTO parent_children (parent_user_id, student_id) VALUES (?, ?)`).run(parentUserId, id);

    triggerB2AutoSync(db);
    res.status(201).json({
      id,
      rollNo,
      loginId,
      tempPassword: assignedPass,
      parentLoginId,
      parentTempPassword: defaultLast4,
    });
  });

  router.put('/students/:id', (req, res) => {
    const { name, phone, email, parentName, parentPhone, parentEmail, status, batchIds } = req.body ?? {};
    const stuId = String(req.params.id);
    const existingStudent = db.prepare(`SELECT id FROM students WHERE id = ?`).get(stuId);
    if (!existingStudent) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }
    const cleanName = String(name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPhone = String(phone || '').trim();
    if (!cleanName || !cleanPhone) {
      res.status(400).json({ error: 'Student name and mobile number are required.' });
      return;
    }
    const loginId = normalizeLoginId(cleanPhone);
    const parentLoginId = loginId ? `P${loginId}` : '';
    if (loginId) {
      const stuUser = db
        .prepare(`SELECT id FROM users WHERE linked_student_id = ? AND role = 'student'`)
        .get(stuId) as { id: string } | undefined;
      const parentUser = db
        .prepare(`SELECT id FROM users WHERE linked_student_id = ? AND role = 'parent'`)
        .get(stuId) as { id: string } | undefined;
      const conflict = db
        .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?)`)
        .get(loginId) as { id: string } | undefined;
      if (conflict && conflict.id !== stuUser?.id) {
        res.status(409).json({ error: `Another account already uses mobile Login ID "${loginId}".` });
        return;
      }
      const pConflict = db
        .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?)`)
        .get(parentLoginId) as { id: string } | undefined;
      if (pConflict && pConflict.id !== parentUser?.id) {
        res.status(409).json({ error: `Another account already uses parent Login ID "${parentLoginId}".` });
        return;
      }
    }

    db.prepare(
      `UPDATE students SET name = ?, phone = ?, email = ?, parent_name = ?, parent_phone = ?, parent_email = ?, status = ?
       WHERE id = ?`
    ).run(
      cleanName,
      cleanPhone,
      cleanEmail,
      String(parentName || '').trim(),
      String(parentPhone || '').trim(),
      String(parentEmail || '').trim().toLowerCase(),
      String(status || 'Active'),
      stuId
    );

    if (loginId) {
      db.prepare(
        `UPDATE users SET login_id = ?, email = ?, name = ?, phone = ? WHERE linked_student_id = ? AND role = 'student'`
      ).run(loginId, cleanEmail, cleanName, cleanPhone, stuId);
      db.prepare(
        `UPDATE users SET login_id = ?, name = ?, phone = ? WHERE linked_student_id = ? AND role = 'parent'`
      ).run(parentLoginId, String(parentName || '').trim() || cleanName, String(parentPhone || '').trim() || cleanPhone, stuId);
    }

    if (Array.isArray(batchIds)) {
      db.prepare(`DELETE FROM student_batches WHERE student_id = ?`).run(stuId);
      for (const bid of batchIds) {
        db.prepare(`INSERT OR IGNORE INTO student_batches (student_id, batch_id) VALUES (?, ?)`).run(stuId, String(bid));
      }
    }
    triggerB2AutoSync(db);
    res.json({ ok: true });
  });

  router.post('/students/:id/reset-password', (req, res) => {
    const stuId = String(req.params.id);
    const targetRole = req.body?.target === 'parent' ? 'parent' : 'student';
    const allowNewPassword = req.body?.requireChange !== false;

    const userRow = db
      .prepare(`SELECT id, login_id, name, phone FROM users WHERE linked_student_id = ? AND role = ?`)
      .get(stuId, targetRole) as { id: string; login_id: string; name: string; phone: string } | undefined;

    if (!userRow) {
      res.status(404).json({ error: `${targetRole === 'parent' ? 'Parent' : 'Student'} login account not found.` });
      return;
    }

    const digits = userRow.login_id.replace(/\D/g, '');
    const defaultLast4 = digits.length >= 4 ? digits.slice(-4) : '1234';
    const tempPassword = String(req.body?.tempPassword || '').trim() || defaultLast4;

    db.prepare(`UPDATE users SET password_hash = ?, must_change_password = ? WHERE id = ?`).run(
      hashPassword(tempPassword),
      allowNewPassword ? 1 : 0,
      userRow.id
    );
    db.prepare(`UPDATE password_reset_otps SET used = 1 WHERE user_id = ? AND used = 0`).run(userRow.id);

    triggerB2AutoSync(db);
    res.json({
      ok: true,
      target: targetRole,
      loginId: userRow.login_id,
      tempPassword,
      mustChangePassword: allowNewPassword,
    });
  });

  // 5. Fees & Verification Queue + Audit Log
  router.get('/fees', (_req, res) => {
    const invoices = db
      .prepare(
        `SELECT fi.*, s.name as student_name, s.roll_no, s.parent_name, s.parent_phone, b.name as batch_name
         FROM fee_invoices fi
         JOIN students s ON s.id = fi.student_id
         JOIN batches b ON b.id = fi.batch_id
         ORDER BY
           CASE fi.status WHEN 'pending_verification' THEN 0 WHEN 'due' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,
           fi.due_date DESC`
      )
      .all();

    const auditLogs = db
      .prepare(
        `SELECT fal.*, fi.title as invoice_title, s.name as student_name, fi.amount
         FROM fee_audit_logs fal
         JOIN fee_invoices fi ON fi.id = fal.invoice_id
         JOIN students s ON s.id = fi.student_id
         ORDER BY fal.created_at DESC
         LIMIT 50`
      )
      .all();

    const students = db.prepare(`SELECT id, roll_no, name FROM students ORDER BY roll_no ASC`).all();
    const batches = db.prepare(`SELECT id, name, monthly_fee FROM batches ORDER BY start_time ASC`).all();

    res.json({ invoices, auditLogs, students, batches });
  });

  router.post('/fees', (req: AuthedRequest, res) => {
    const { studentId, batchId, title, amount, dueDate, month } = req.body ?? {};
    const parsedAmount = Number(amount);
    if (!studentId || !batchId || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      res.status(400).json({ error: 'studentId, batchId, and a positive amount are required' });
      return;
    }
    if (!db.prepare(`SELECT id FROM students WHERE id = ?`).get(String(studentId))) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    if (!db.prepare(`SELECT id FROM batches WHERE id = ?`).get(String(batchId))) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    const id = uid('inv');
    const m = month || currentMonthISO();
    const dDate = dueDate || `${m}-20`;
    db.prepare(
      `INSERT INTO fee_invoices (id, student_id, batch_id, title, month, amount, due_date, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'due')`
    ).run(id, String(studentId), String(batchId), String(title || 'Monthly Tuition Fee'), String(m), Math.round(parsedAmount), String(dDate));

    db.prepare(
      `INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at)
       VALUES (?, ?, 'created_invoice', NULL, 'due', ?, 'owner', NULL, ?, ?)`
    ).run(uid('aud'), id, req.user?.name || 'Owner', `Created invoice Rs. ${Math.round(parsedAmount)}`, new Date().toISOString());

    res.status(201).json({ id });
  });

  router.post('/fees/:id/verify', (req: AuthedRequest, res) => {
    const inv = db
      .prepare(
        `SELECT fi.*, s.name as student_name, s.parent_name, s.parent_phone
         FROM fee_invoices fi JOIN students s ON s.id = fi.student_id WHERE fi.id = ?`
      )
      .get(String(req.params.id)) as
      | {
          id: string;
          student_id: string;
          student_name: string;
          parent_name: string;
          parent_phone: string;
          amount: number;
          status: string;
          utr: string | null;
          receipt_no: string | null;
          payment_method: string | null;
        }
      | undefined;
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    if (inv.status === 'paid') {
      res.status(409).json({ error: 'Invoice is already verified and marked paid.' });
      return;
    }
    const now = new Date().toISOString();
    const receiptNo = inv.receipt_no || generateReceiptNo();
    const actorName = req.user?.name || 'Owner';

    db.prepare(
      `UPDATE fee_invoices
       SET status = 'paid', verified_at = ?, verified_by = ?, receipt_no = ?, rejection_reason = NULL,
           payment_method = COALESCE(payment_method, 'UPI')
       WHERE id = ?`
    ).run(now, actorName, receiptNo, inv.id);

    db.prepare(
      `INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at)
       VALUES (?, ?, 'verified_received', ?, 'paid', ?, 'owner', ?, ?, ?)`
    ).run(uid('aud'), inv.id, inv.status, actorName, inv.utr, `Payment verified. Receipt ${receiptNo} issued.`, now);

    createAlert(
      db,
      inv.student_id,
      'fee',
      `Fee Receipt Issued: ${receiptNo}`,
      `Payment of Rs. ${inv.amount} verified (${inv.utr || 'Direct'}). PDF receipt ${receiptNo} is ready.`
    );
    recordWhatsApp(
      db,
      `${inv.parent_name} (Parent of ${inv.student_name})`,
      inv.parent_phone,
      'fee_receipt',
      `Laasya Innovations: Payment of Rs. ${inv.amount} received & verified${inv.utr ? ` (UTR: ${inv.utr})` : ''}. Receipt ${receiptNo} is available in your Parent Portal.`
    );

    res.json({ ok: true, receiptNo });
  });

  router.post('/fees/:id/reject', (req: AuthedRequest, res) => {
    const { reason } = req.body ?? {};
    const inv = db
      .prepare(
        `SELECT fi.*, s.name as student_name, s.parent_name, s.parent_phone
         FROM fee_invoices fi JOIN students s ON s.id = fi.student_id WHERE fi.id = ?`
      )
      .get(String(req.params.id)) as
      | { id: string; student_id: string; student_name: string; parent_name: string; parent_phone: string; status: string; utr: string | null; amount: number }
      | undefined;
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    if (inv.status === 'paid') {
      res.status(409).json({ error: 'Cannot reject an invoice that is already paid.' });
      return;
    }
    const now = new Date().toISOString();
    const actorName = req.user?.name || 'Owner';
    const rejectionReason = String(reason || 'UTR could not be matched in bank statement');

    db.prepare(`UPDATE fee_invoices SET status = 'rejected', rejection_reason = ? WHERE id = ?`).run(
      rejectionReason,
      inv.id
    );

    db.prepare(
      `INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at)
       VALUES (?, ?, 'marked_rejected', ?, 'rejected', ?, 'owner', ?, ?, ?)`
    ).run(uid('aud'), inv.id, inv.status, actorName, inv.utr, rejectionReason, now);

    createAlert(
      db,
      inv.student_id,
      'fee',
      `Payment Clarification Needed`,
      `Payment of Rs. ${inv.amount} (${inv.utr || 'N/A'}) was marked rejected: ${rejectionReason}. Please re-submit.`
    );

    res.json({ ok: true });
  });

  router.post('/fees/:id/status', (req: AuthedRequest, res) => {
    const { status, note } = req.body ?? {};
    if (!['due', 'pending_verification', 'paid', 'rejected'].includes(status)) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    const inv = db.prepare(`SELECT * FROM fee_invoices WHERE id = ?`).get(String(req.params.id)) as
      | { id: string; status: string; utr: string | null; receipt_no: string | null }
      | undefined;
    if (!inv) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    const now = new Date().toISOString();
    const actorName = req.user?.name || 'Owner';
    const receiptNo =
      status === 'paid' ? inv.receipt_no || generateReceiptNo() : inv.receipt_no;

    db.prepare(
      `UPDATE fee_invoices SET status = ?, receipt_no = ?, verified_at = ?, verified_by = ? WHERE id = ?`
    ).run(
      status,
      receiptNo,
      status === 'paid' ? now : null,
      status === 'paid' ? actorName : null,
      inv.id
    );

    db.prepare(
      `INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at)
       VALUES (?, ?, 'status_changed', ?, ?, ?, 'owner', ?, ?, ?)`
    ).run(uid('aud'), inv.id, inv.status, status, actorName, inv.utr, note || `Status updated from ${inv.status} to ${status}`, now);

    res.json({ ok: true, receiptNo });
  });

  // 6. Tests & Marks
  router.get('/tests', (_req, res) => {
    const tests = db
      .prepare(
        `SELECT t.*, b.name as batch_name, b.code as batch_code
         FROM tests t JOIN batches b ON b.id = t.batch_id
         ORDER BY CASE t.status WHEN 'draft' THEN 0 ELSE 1 END, t.test_date DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const batches = db.prepare(`SELECT id, code, name, courses_json FROM batches WHERE status = 'Active'`).all();

    const enriched = tests.map((t) => {
      const roster = db
        .prepare(
          `SELECT s.id as student_id, s.roll_no, s.name as student_name, tm.marks, tm.absent, tm.remarks
           FROM student_batches sb
           JOIN students s ON s.id = sb.student_id
           LEFT JOIN test_marks tm ON tm.test_id = ? AND tm.student_id = s.id
           WHERE sb.batch_id = ?
           ORDER BY s.roll_no ASC`
        )
        .all(t.id as string, t.batch_id as string) as Array<{
        student_id: string;
        roll_no: string;
        student_name: string;
        marks: number | null;
        absent: number | null;
        remarks: string | null;
      }>;

      return {
        ...t,
        marksEntries: roster.map((r) => ({
          studentId: r.student_id,
          rollNo: r.roll_no,
          studentName: r.student_name,
          marks: r.marks,
          absent: Boolean(r.absent),
          remarks: r.remarks || '',
        })),
      };
    });

    res.json({
      tests: enriched,
      batches: batches.map((b: Record<string, unknown>) => ({
        ...b,
        courses: JSON.parse(b.courses_json as string),
      })),
    });
  });

  router.post('/tests', (req, res) => {
    const { title, batchId, subject, testDate, maxMarks } = req.body ?? {};
    if (!title || !batchId || !subject) {
      res.status(400).json({ error: 'title, batchId, and subject are required' });
      return;
    }
    if (!db.prepare(`SELECT id FROM batches WHERE id = ?`).get(String(batchId))) {
      res.status(404).json({ error: 'Batch not found' });
      return;
    }
    const parsedMax = maxMarks === undefined || maxMarks === '' ? 50 : Number(maxMarks);
    if (!Number.isFinite(parsedMax) || parsedMax <= 0) {
      res.status(400).json({ error: 'maxMarks must be a positive number' });
      return;
    }
    const id = uid('tst');
    db.prepare(
      `INSERT INTO tests (id, title, batch_id, subject, test_date, max_marks, status, published_at)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', NULL)`
    ).run(id, String(title).trim(), String(batchId), String(subject).trim(), testDate || todayISO(), parsedMax);

    res.status(201).json({ id });
  });

  router.put('/tests/:id/marks', (req, res) => {
    const test = db
      .prepare(`SELECT id, max_marks FROM tests WHERE id = ?`)
      .get(String(req.params.id)) as { id: string; max_marks: number } | undefined;
    if (!test) {
      res.status(404).json({ error: 'Test not found' });
      return;
    }
    const { entries } = req.body ?? {};
    if (!Array.isArray(entries)) {
      res.status(400).json({ error: 'entries array required' });
      return;
    }
    for (const entry of entries) {
      const marksVal = entry.absent ? null : entry.marks === '' || entry.marks === null || entry.marks === undefined ? null : Number(entry.marks);
      if (marksVal !== null && (!Number.isFinite(marksVal) || marksVal < 0 || marksVal > test.max_marks)) {
        res.status(400).json({ error: `Marks must be between 0 and ${test.max_marks}.` });
        return;
      }
      const existing = db
        .prepare(`SELECT id FROM test_marks WHERE test_id = ? AND student_id = ?`)
        .get(test.id, entry.studentId) as { id: string } | undefined;
      if (existing) {
        db.prepare(`UPDATE test_marks SET marks = ?, absent = ?, remarks = ? WHERE id = ?`).run(
          marksVal,
          entry.absent ? 1 : 0,
          String(entry.remarks || ''),
          existing.id
        );
      } else {
        db.prepare(
          `INSERT INTO test_marks (id, test_id, student_id, marks, absent, remarks) VALUES (?, ?, ?, ?, ?, ?)`
        ).run(uid('tm'), test.id, entry.studentId, marksVal, entry.absent ? 1 : 0, String(entry.remarks || ''));
      }
    }
    res.json({ ok: true });
  });

  router.post('/tests/:id/publish', (req, res) => {
    const test = db
      .prepare(`SELECT t.*, b.name as batch_name FROM tests t JOIN batches b ON b.id = t.batch_id WHERE t.id = ?`)
      .get(String(req.params.id)) as
      | { id: string; title: string; batch_id: string; batch_name: string; subject: string; max_marks: number; status: string }
      | undefined;
    if (!test) {
      res.status(404).json({ error: 'Test not found' });
      return;
    }
    if (test.status === 'published') {
      res.status(409).json({ error: 'Test is already published.' });
      return;
    }
    if (!Number.isFinite(test.max_marks) || test.max_marks <= 0) {
      res.status(400).json({ error: 'Cannot publish test with invalid max marks.' });
      return;
    }

    // Save marks if sent alongside publish
    if (Array.isArray(req.body?.entries)) {
      for (const entry of req.body.entries) {
        const marksVal = entry.absent ? null : entry.marks === '' || entry.marks === null || entry.marks === undefined ? null : Number(entry.marks);
        if (marksVal !== null && (!Number.isFinite(marksVal) || marksVal < 0 || marksVal > test.max_marks)) {
          res.status(400).json({ error: `Marks must be between 0 and ${test.max_marks}.` });
          return;
        }
        const existing = db
          .prepare(`SELECT id FROM test_marks WHERE test_id = ? AND student_id = ?`)
          .get(test.id, entry.studentId) as { id: string } | undefined;
        if (existing) {
          db.prepare(`UPDATE test_marks SET marks = ?, absent = ?, remarks = ? WHERE id = ?`).run(
            marksVal,
            entry.absent ? 1 : 0,
            String(entry.remarks || ''),
            existing.id
          );
        } else {
          db.prepare(
            `INSERT INTO test_marks (id, test_id, student_id, marks, absent, remarks) VALUES (?, ?, ?, ?, ?, ?)`
          ).run(uid('tm'), test.id, entry.studentId, marksVal, entry.absent ? 1 : 0, String(entry.remarks || ''));
        }
      }
    }

    const now = new Date().toISOString();
    db.prepare(`UPDATE tests SET status = 'published', published_at = ? WHERE id = ?`).run(now, test.id);

    const marksRows = db
      .prepare(
        `SELECT tm.*, s.name as student_name, s.parent_name, s.parent_phone
         FROM test_marks tm JOIN students s ON s.id = tm.student_id
         WHERE tm.test_id = ?`
      )
      .all(test.id) as Array<{
      student_id: string;
      student_name: string;
      parent_name: string;
      parent_phone: string;
      marks: number | null;
      absent: number;
    }>;

    const sorted = marksRows
      .filter((m) => !m.absent && m.marks !== null)
      .sort((a, b) => (b.marks ?? 0) - (a.marks ?? 0));

    let currentRank = 1;
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && sorted[i].marks !== sorted[i - 1].marks) {
        currentRank = i + 1;
      }
      const m = sorted[i];
      const pct = Math.round(((m.marks ?? 0) / test.max_marks) * 1000) / 10;
      const grade = computeGrade(pct);
      createAlert(
        db,
        m.student_id,
        'result',
        `Test Published: ${test.title}`,
        `${m.student_name} scored ${m.marks}/${test.max_marks} (${pct}%, Grade ${grade}, Rank ${currentRank}/${sorted.length}).`
      );
      recordWhatsApp(
        db,
        `${m.parent_name} (Parent of ${m.student_name})`,
        m.parent_phone,
        'test_result',
        `Laasya Innovations: ${test.title} (${test.subject}) published. ${m.student_name} scored ${m.marks}/${test.max_marks} (${pct}%, Grade ${grade}, Rank ${currentRank}).`
      );
    }

    res.json({ ok: true, rankedCount: sorted.length });
  });

  // 7. Homework
  router.get('/homework', (_req, res) => {
    const items = db
      .prepare(
        `SELECT h.*, b.name as batch_name
         FROM homework h JOIN batches b ON b.id = h.batch_id
         ORDER BY h.due_date DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const enriched = items.map((h) => {
      const submissions = db
        .prepare(
          `SELECT s.id as student_id, s.roll_no, s.name as student_name,
                  COALESCE(hs.status, 'pending') as status, hs.note, hs.submitted_at
           FROM student_batches sb
           JOIN students s ON s.id = sb.student_id
           LEFT JOIN homework_submissions hs ON hs.homework_id = ? AND hs.student_id = s.id
           WHERE sb.batch_id = ?
           ORDER BY s.roll_no ASC`
        )
        .all(h.id as string, h.batch_id as string);
      return { ...h, submissions };
    });

    const batches = db.prepare(`SELECT id, name, courses_json FROM batches WHERE status = 'Active'`).all();
    res.json({ homework: enriched, batches });
  });

  router.post('/homework', (req, res) => {
    const { batchId, subject, title, description, dueDate } = req.body ?? {};
    if (!batchId || !subject || !title) {
      res.status(400).json({ error: 'batchId, subject, and title are required' });
      return;
    }
    const id = uid('hw');
    db.prepare(
      `INSERT INTO homework (id, batch_id, subject, title, description, due_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(id, batchId, subject, title, description || '', dueDate || todayISO(), new Date().toISOString());
    res.status(201).json({ id });
  });

  router.post('/homework/:id/status', (req, res) => {
    const { studentId, status } = req.body ?? {};
    if (!studentId || !['pending', 'submitted', 'reviewed'].includes(status)) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    db.prepare(
      `INSERT INTO homework_submissions (homework_id, student_id, status, submitted_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(homework_id, student_id) DO UPDATE SET status = excluded.status`
    ).run(req.params.id, studentId, status, new Date().toISOString());
    res.json({ ok: true });
  });

  router.delete('/homework/:id', (req, res) => {
    db.prepare(`DELETE FROM homework WHERE id = ?`).run(req.params.id);
    res.json({ ok: true });
  });

  // 8. Notes / Study Materials
  router.get('/materials', (_req, res) => {
    const notes = db
      .prepare(
        `SELECT sn.*, b.name as batch_name
         FROM study_notes sn LEFT JOIN batches b ON b.id = sn.batch_id
         ORDER BY sn.created_at DESC`
      )
      .all();
    const batches = db.prepare(`SELECT id, name FROM batches WHERE status = 'Active'`).all();
    res.json({ notes, batches });
  });

  router.post('/materials', (req, res) => {
    const { batchId, course, title, summary, content, resourceType } = req.body ?? {};
    if (!course || !title || !content) {
      res.status(400).json({ error: 'course, title, and content are required' });
      return;
    }
    const id = uid('nt');
    db.prepare(
      `INSERT INTO study_notes (id, batch_id, course, title, summary, content, resource_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, batchId || null, course, title, summary || '', content, resourceType || 'Guide', new Date().toISOString());
    res.status(201).json({ id });
  });

  router.delete('/materials/:id', (req, res) => {
    db.prepare(`DELETE FROM study_notes WHERE id = ?`).run(req.params.id);
    res.json({ ok: true });
  });

  // 9. Notices
  router.get('/notices', (_req, res) => {
    const notices = db
      .prepare(
        `SELECT n.*, b.name as batch_name
         FROM notices n LEFT JOIN batches b ON b.id = n.batch_id
         ORDER BY n.created_at DESC`
      )
      .all();
    const batches = db.prepare(`SELECT id, name FROM batches WHERE status = 'Active'`).all();
    res.json({ notices, batches });
  });

  router.post('/notices', (req, res) => {
    const { batchId, title, body, priority } = req.body ?? {};
    if (!title || !body) {
      res.status(400).json({ error: 'title and body are required' });
      return;
    }
    const id = uid('no');
    db.prepare(
      `INSERT INTO notices (id, batch_id, title, body, priority, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, batchId || null, title, body, priority || 'Normal', new Date().toISOString());
    res.status(201).json({ id });
  });

  router.delete('/notices/:id', (req, res) => {
    db.prepare(`DELETE FROM notices WHERE id = ?`).run(req.params.id);
    res.json({ ok: true });
  });

  // 10. Timetable
  router.get('/timetable', (_req, res) => {
    const slots = db
      .prepare(
        `SELECT ts.*, b.name as batch_name, b.code as batch_code
         FROM timetable_slots ts JOIN batches b ON b.id = ts.batch_id
         ORDER BY ts.start_time ASC`
      )
      .all();
    const batches = db.prepare(`SELECT id, code, name, room FROM batches WHERE status = 'Active'`).all();
    const teachers = db.prepare(`SELECT id, name FROM teachers`).all();
    res.json({ slots, batches, teachers });
  });

  router.post('/timetable', (req, res) => {
    const { batchId, dayOfWeek, startTime, endTime, subject, room, teacherName } = req.body ?? {};
    if (!batchId || !dayOfWeek || !startTime || !endTime || !subject) {
      res.status(400).json({ error: 'All slot fields are required' });
      return;
    }
    const id = uid('tt');
    db.prepare(
      `INSERT INTO timetable_slots (id, batch_id, day_of_week, start_time, end_time, subject, room, teacher_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, batchId, dayOfWeek, startTime, endTime, subject, room || 'Lab 1', teacherName || 'Faculty');
    res.status(201).json({ id });
  });

  router.delete('/timetable/:id', (req, res) => {
    db.prepare(`DELETE FROM timetable_slots WHERE id = ?`).run(req.params.id);
    res.json({ ok: true });
  });

  // 11. Enquiries & Admissions
  router.get('/enquiries', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM enquiries ORDER BY created_at DESC`).all() as Array<Record<string, unknown>>;
    const batches = db.prepare(`SELECT id, code, name, start_time, end_time, monthly_fee, courses_json FROM batches WHERE status = 'Active'`).all();
    res.json({
      enquiries: rows.map((r) => ({ ...r, courses: JSON.parse(r.courses_json as string) })),
      batches: batches.map((b: Record<string, unknown>) => ({ ...b, courses: JSON.parse(b.courses_json as string) })),
    });
  });

  router.post('/enquiries', (req, res) => {
    const { name, phone, email, courses, preferredTiming, source, demoDate, notes } = req.body ?? {};
    if (!name || !phone) {
      res.status(400).json({ error: 'name and phone required' });
      return;
    }
    const id = uid('enq');
    const status = demoDate ? 'Demo Booked' : 'New';
    db.prepare(
      `INSERT INTO enquiries (id, name, phone, email, courses_json, preferred_timing, source, status, demo_date, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      name,
      phone,
      email || '',
      JSON.stringify(Array.isArray(courses) && courses.length ? courses : ['MS Office']),
      preferredTiming || 'Morning (9:00 AM - 10:30 AM)',
      source || 'Walk-in',
      status,
      demoDate || null,
      notes || '',
      new Date().toISOString()
    );
    res.status(201).json({ id });
  });

  router.put('/enquiries/:id', (req, res) => {
    const { status, demoDate, notes } = req.body ?? {};
    if (!status || !(ENQUIRY_STATUSES as readonly string[]).includes(String(status))) {
      res.status(400).json({ error: 'Invalid enquiry status' });
      return;
    }
    const existing = db.prepare(`SELECT id FROM enquiries WHERE id = ?`).get(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Enquiry not found' });
      return;
    }
    db.prepare(`UPDATE enquiries SET status = ?, demo_date = ?, notes = ? WHERE id = ?`).run(
      String(status),
      demoDate || null,
      notes || '',
      req.params.id
    );
    res.json({ ok: true });
  });

  router.post('/enquiries/:id/whatsapp-reply', (req, res) => {
    const enq = db.prepare(`SELECT * FROM enquiries WHERE id = ?`).get(req.params.id) as
      | { id: string; name: string; phone: string; courses_json: string; preferred_timing: string; status: string }
      | undefined;
    if (!enq) {
      res.status(404).json({ error: 'Enquiry not found' });
      return;
    }
    const courses = JSON.parse(enq.courses_json) as string[];
    const settings = db
      .prepare(`SELECT name, address, phone, hours FROM institute_settings WHERE id = 1`)
      .get() as { name: string; address: string; phone: string; hours: string };

    const customMsg =
      req.body?.message ||
      `Hello ${enq.name}, thank you for contacting ${settings.name}. For ${courses.join(', ')}, our ${enq.preferred_timing} batch has seats open. Visit us at ${settings.address} (${settings.hours}) or call ${settings.phone} for your demo session.`;

    recordWhatsApp(db, enq.name, enq.phone, 'enquiry_reply', customMsg);
    if (enq.status === 'New') {
      db.prepare(`UPDATE enquiries SET status = 'Contacted' WHERE id = ?`).run(enq.id);
    }
    const cleanDigits = enq.phone.replace(/\D/g, '');
    const waUrl = `https://wa.me/${cleanDigits}?text=${encodeURIComponent(customMsg)}`;
    res.json({ ok: true, message: customMsg, waUrl });
  });

  router.post('/enquiries/:id/convert', (req, res) => {
    const enq = db.prepare(`SELECT * FROM enquiries WHERE id = ?`).get(req.params.id) as
      | { id: string; name: string; phone: string; email: string }
      | undefined;
    if (!enq) {
      res.status(404).json({ error: 'Enquiry not found' });
      return;
    }
    const batchId = String(req.body?.batchId || '');
    const batch = batchId
      ? (db.prepare(`SELECT id FROM batches WHERE id = ?`).get(batchId) as { id: string } | undefined)
      : (db.prepare(`SELECT id FROM batches WHERE status = 'Active' ORDER BY start_time ASC LIMIT 1`).get() as { id: string } | undefined);
    if (!batch) {
      res.status(400).json({ error: 'Valid batchId is required to enroll this enquiry.' });
      return;
    }
    const loginId = normalizeLoginId(enq.phone);
    const parentLoginId = loginId ? `P${loginId}` : '';
    if (loginId) {
      const existingUser = db
        .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?) OR LOWER(login_id) = LOWER(?)`)
        .get(loginId, parentLoginId);
      if (existingUser) {
        res.status(409).json({ error: `A student/user with mobile Login ID "${loginId}" already exists.` });
        return;
      }
    }
    const rollNo = nextRollNo(db);
    const stuId = uid('stu');
    const sEmail = (enq.email || '').trim().toLowerCase();
    const today = todayISO();
    const digitsOnly = loginId.replace(/\D/g, '');
    const defaultLast4 = digitsOnly.length >= 4 ? digitsOnly.slice(-4) : '1234';

    db.prepare(
      `INSERT INTO students (id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone, parent_email)
       VALUES (?, ?, ?, ?, ?, ?, 'Active', ?, ?, ?)`
    ).run(stuId, rollNo, enq.name, enq.phone, sEmail, today, `${enq.name} (Guardian)`, enq.phone, '');

    db.prepare(`INSERT OR IGNORE INTO student_batches (student_id, batch_id) VALUES (?, ?)`).run(stuId, batch.id);
    if (loginId) {
      const tempHash = hashPassword(defaultLast4);
      db.prepare(
        `INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id)
         VALUES (?, ?, ?, ?, 1, 'student', ?, ?, ?)`
      ).run(uid('u'), loginId, sEmail, tempHash, enq.name.trim(), enq.phone.trim(), stuId);

      const parentUserId = uid('u');
      db.prepare(
        `INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id)
         VALUES (?, ?, '', ?, 1, 'parent', ?, ?, ?)`
      ).run(parentUserId, parentLoginId, tempHash, `${enq.name.trim()} (Parent)`, enq.phone.trim(), stuId);
      db.prepare(`INSERT OR IGNORE INTO parent_children (parent_user_id, student_id) VALUES (?, ?)`).run(parentUserId, stuId);
    }
    db.prepare(`UPDATE enquiries SET status = 'Enrolled' WHERE id = ?`).run(enq.id);
    triggerB2AutoSync(db);

    res.json({
      ok: true,
      studentId: stuId,
      rollNo,
      loginId: loginId || undefined,
      tempPassword: defaultLast4,
      parentLoginId: parentLoginId || undefined,
    });
  });

  // 12. Progress Reports
  router.get('/reports', (req, res) => {
    const month = (req.query.month as string) || currentMonthISO();
    const students = db.prepare(`SELECT id, roll_no, name FROM students ORDER BY roll_no ASC`).all() as Array<{
      id: string;
      roll_no: string;
      name: string;
    }>;
    const selectedId = (req.query.studentId as string) || students[0]?.id;
    const report = selectedId ? buildStudentProgressReport(db, selectedId, month) : null;
    res.json({ students, month, report });
  });

  router.post('/reports/:studentId/remark', (req, res) => {
    if (!db.prepare(`SELECT id FROM students WHERE id = ?`).get(req.params.studentId)) {
      res.status(404).json({ error: 'Student not found' });
      return;
    }
    const { month, teacherRemark } = req.body ?? {};
    const m = month || currentMonthISO();
    db.prepare(
      `INSERT INTO report_remarks (id, student_id, month, teacher_remark, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(student_id, month) DO UPDATE SET teacher_remark = excluded.teacher_remark, updated_at = excluded.updated_at`
    ).run(uid('rem'), req.params.studentId, m, String(teacherRemark || ''), new Date().toISOString());
    res.json({ ok: true });
  });

  // 13. Single Instructor / Admin Profile (read-only; Admin is the sole teacher)
  router.get('/teachers', (_req, res) => {
    const teachers = db.prepare(`SELECT * FROM teachers ORDER BY name ASC`).all() as Array<Record<string, unknown>>;
    const enriched = teachers.map((t) => {
      const assignedBatches = db
        .prepare(`SELECT id, code, name, start_time, end_time FROM batches WHERE teacher_id = ?`)
        .all(t.id as string);
      return { ...t, batches: assignedBatches };
    });
    res.json({ teachers: enriched });
  });

  // 14. Holidays
  router.get('/holidays', (_req, res) => {
    const holidays = db.prepare(`SELECT * FROM holidays ORDER BY date ASC`).all();
    res.json({ holidays });
  });

  router.post('/holidays', (req, res) => {
    const { date, title, type } = req.body ?? {};
    if (!date || !title) {
      res.status(400).json({ error: 'date and title required' });
      return;
    }
    const id = uid('hol');
    db.prepare(`INSERT INTO holidays (id, date, title, type) VALUES (?, ?, ?, ?)`).run(
      id,
      date,
      title,
      type || 'Institute Holiday'
    );
    res.status(201).json({ id });
  });

  router.delete('/holidays/:id', (req, res) => {
    db.prepare(`DELETE FROM holidays WHERE id = ?`).run(req.params.id);
    res.json({ ok: true });
  });

  // 15. Settings & Resend Email Config + B2 Storage
  router.get('/settings', (_req, res) => {
    const raw = db.prepare(`SELECT * FROM institute_settings WHERE id = 1`).get() as Record<string, unknown>;
    const apiKey = String(raw.resend_api_key || '') || process.env.RESEND_API_KEY || '';
    const maskedKey = apiKey ? `${apiKey.slice(0, 6)}...${apiKey.slice(-4)}` : '';
    const emailLogs = db.prepare(`SELECT * FROM email_logs ORDER BY created_at DESC LIMIT 20`).all();
    const b2Configured = Boolean(process.env.B2_KEY_ID && process.env.B2_APPLICATION_KEY);
    res.json({
      settings: {
        ...raw,
        resend_api_key: '',
        has_resend_api_key: Boolean(apiKey),
        resend_api_key_masked: maskedKey,
        b2_configured: b2Configured,
        b2_bucket_name: process.env.B2_BUCKET_NAME || 'laasya-innovations-storage',
      },
      emailLogs,
    });
  });

  router.put('/settings', (req, res) => {
    const current = db.prepare(`SELECT * FROM institute_settings WHERE id = 1`).get() as Record<string, unknown>;
    const body = req.body ?? {};
    const incomingResendKey =
      typeof body.resend_api_key === 'string' && body.resend_api_key.trim() !== ''
        ? body.resend_api_key.trim()
        : String(current.resend_api_key || '');

    const campusLat = body.campus_lat !== undefined && body.campus_lat !== '' ? Number(body.campus_lat) : Number(current.campus_lat ?? 14.7245);
    const campusLng = body.campus_lng !== undefined && body.campus_lng !== '' ? Number(body.campus_lng) : Number(current.campus_lng ?? 78.7322);
    const geofenceRadiusM = body.geofence_radius_m !== undefined && body.geofence_radius_m !== '' ? Number(body.geofence_radius_m) : Number(current.geofence_radius_m ?? 150);
    if (!Number.isFinite(campusLat) || campusLat < -90 || campusLat > 90) {
      res.status(400).json({ error: 'campus_lat must be a number between -90 and 90.' });
      return;
    }
    if (!Number.isFinite(campusLng) || campusLng < -180 || campusLng > 180) {
      res.status(400).json({ error: 'campus_lng must be a number between -180 and 180.' });
      return;
    }
    if (!Number.isFinite(geofenceRadiusM) || geofenceRadiusM <= 0) {
      res.status(400).json({ error: 'geofence_radius_m must be a positive number.' });
      return;
    }
    const brandColor = String(body.brand_color ?? current.brand_color ?? '#1E3A5F').trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(brandColor)) {
      res.status(400).json({ error: 'brand_color must be a valid 6-digit hex color.' });
      return;
    }
    let logoDataUrl: string | null = current.logo_data_url ? String(current.logo_data_url) : null;
    if (body.logo_data_url !== undefined) {
      if (!body.logo_data_url) {
        logoDataUrl = null;
      } else {
        const rawLogo = String(body.logo_data_url).trim();
        if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(rawLogo) || rawLogo.length > 1_500_000) {
          res.status(400).json({ error: 'Logo must be a PNG, JPEG, or WebP image under 1.5 MB.' });
          return;
        }
        logoDataUrl = rawLogo;
      }
    }

    db.prepare(
      `UPDATE institute_settings
       SET name = ?, tagline = ?, address = ?, phone = ?, website = ?, hours = ?, upi_id = ?,
           brand_color = ?, logo_data_url = ?, campus_lat = ?, campus_lng = ?, geofence_radius_m = ?,
           whatsapp_connected = ?, whatsapp_number = ?, admin_email = ?, resend_api_key = ?, resend_from_email = ?
       WHERE id = 1`
    ).run(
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
    );

    const updated = db.prepare(`SELECT * FROM institute_settings WHERE id = 1`).get() as Record<string, unknown>;
    const apiKey = String(updated.resend_api_key || '') || process.env.RESEND_API_KEY || '';
    res.json({
      settings: {
        ...updated,
        resend_api_key: '',
        has_resend_api_key: Boolean(apiKey),
        resend_api_key_masked: apiKey ? `${apiKey.slice(0, 6)}...${apiKey.slice(-4)}` : '',
      },
    });
  });

  router.post('/change-password', (req: AuthedRequest, res) => {
    const oldLoginId = String(req.body?.oldLoginId ?? '').trim();
    const newLoginIdRaw = String(req.body?.newLoginId ?? '').trim();
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = String(req.body?.newPassword ?? '');
    if (!currentPassword || newPassword.length < 6) {
      res.status(400).json({ error: 'Current password and a new password (min 6 chars) are required.' });
      return;
    }
    const userRow = db
      .prepare(`SELECT id, login_id, password_hash FROM users WHERE id = ?`)
      .get(req.user!.id) as { id: string; login_id: string; password_hash: string } | undefined;
    if (!userRow) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }
    if (oldLoginId && !safeEqualString(userRow.login_id.toLowerCase(), oldLoginId.toLowerCase())) {
      res.status(401).json({ error: 'Current Login ID is incorrect.' });
      return;
    }
    if (!verifyPassword(currentPassword, userRow.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const finalLoginId = newLoginIdRaw || userRow.login_id;
    if (finalLoginId.length < 3 || finalLoginId.length > 40 || !/^[a-zA-Z0-9._@-]+$/.test(finalLoginId)) {
      res.status(400).json({ error: 'New Login ID must be 3-40 characters (letters, numbers, . _ @ -).' });
      return;
    }
    const conflict = db
      .prepare(`SELECT id FROM users WHERE LOWER(login_id) = LOWER(?)`)
      .get(finalLoginId) as { id: string } | undefined;
    if (conflict && conflict.id !== userRow.id) {
      res.status(409).json({ error: `Login ID "${finalLoginId}" is already in use.` });
      return;
    }

    db.prepare(`UPDATE users SET login_id = ?, password_hash = ?, must_change_password = 0 WHERE id = ?`).run(
      finalLoginId,
      hashPassword(newPassword),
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
    triggerB2AutoSync(db);
    res.json({
      ok: true,
      loginId: finalLoginId,
      message: `Admin credentials updated (Login ID: ${finalLoginId}).`,
    });
  });

  router.post('/settings/test-email', async (_req, res) => {
    const settings = db
      .prepare(`SELECT name, address, phone, admin_email FROM institute_settings WHERE id = 1`)
      .get() as { name: string; address: string; phone: string; admin_email: string };

    const result = await sendResendEmail(db, {
      to: settings.admin_email,
      subject: `${settings.name} - Test Email Verification`,
      text: `${settings.name}\n${settings.address}\nPhone: ${settings.phone}\n\nYour Resend email configuration is working.`,
      html: `<p><strong>${escapeHtml(settings.name)}</strong><br/>${escapeHtml(settings.address)}<br/>Phone: ${escapeHtml(settings.phone)}</p><p>Your Resend email configuration is working.</p>`,
      purpose: 'test_email',
    });
    res.json(result);
  });

  router.post('/storage/test', async (_req, res) => {
    const cfg = getEnvB2Config();
    if (!cfg) {
      res.status(400).json({ ok: false, error: 'Backblaze B2 credentials not configured' });
      return;
    }
    try {
      const auth = await authorizeB2(cfg);
      res.json({ ok: true, bucketName: cfg.bucketName, apiUrl: auth.apiUrl });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'B2 error' });
    }
  });

  router.post('/storage/backup', async (_req, res) => {
    const cfg = getEnvB2Config();
    if (!cfg) {
      res.status(400).json({ ok: false, error: 'Backblaze B2 credentials not configured' });
      return;
    }
    const fileName = `backups/snapshot_${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    try {
      const uploaded = await uploadSnapshotToB2(db, cfg, fileName);
      await uploadSnapshotToB2(db, cfg, 'backups/latest_snapshot.json');
      res.json({ ok: true, ...uploaded });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'B2 backup error' });
    }
  });

  router.get('/whatsapp', (_req, res) => {
    const settings = db
      .prepare(`SELECT whatsapp_connected, whatsapp_number, name FROM institute_settings WHERE id = 1`)
      .get();
    const logs = db.prepare(`SELECT * FROM whatsapp_logs ORDER BY created_at DESC LIMIT 100`).all();
    res.json({ settings, logs });
  });

  router.post('/whatsapp/toggle', (req, res) => {
    const { connected, number } = req.body ?? {};
    db.prepare(`UPDATE institute_settings SET whatsapp_connected = ?, whatsapp_number = COALESCE(?, whatsapp_number) WHERE id = 1`).run(
      connected ? 1 : 0,
      number || null
    );
    res.json({ ok: true });
  });

  return router;
}
