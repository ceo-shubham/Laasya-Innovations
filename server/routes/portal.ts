import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { currentMonthISO, haversineMeters, todayISO } from '../db.js';
import {
  buildStudentProgressReport,
  buildStudentTestRows,
  createAlert,
  generateUtrCode,
  isDemoModeEnabled,
  recordWhatsApp,
  requireRole,
  safeEqualString,
  uid,
  type AuthedRequest,
} from '../helpers.js';

export function createStudentRouter(db: DatabaseSync): Router {
  const router = Router();
  router.use(requireRole('student'));
  router.use((req: AuthedRequest, res, next) => {
    if (req.user?.mustChangePassword) {
      res.status(403).json({
        error: 'Password change required before accessing portal.',
        mustChangePassword: true,
      });
      return;
    }
    next();
  });

  function getMyStudentId(req: AuthedRequest): string | null {
    return req.user?.linkedStudentId || null;
  }

  // Strictly block any attempt to request another student's profile
  router.get('/profile/:targetId', (req: AuthedRequest, res) => {
    const myId = getMyStudentId(req);
    if (!myId || req.params.targetId !== myId) {
      res.status(403).json({ error: 'Access denied: students cannot view other student profiles.' });
      return;
    }
    res.redirect('/api/student/home');
  });

  // Strictly block any peer directory lookup
  router.get('/peers', (_req, res) => {
    res.status(403).json({ error: 'Access denied: peer profiles are private.' });
  });

  router.get('/home', (req: AuthedRequest, res) => {
    const studentId = getMyStudentId(req);
    if (!studentId) {
      res.status(404).json({ error: 'Student profile not linked' });
      return;
    }
    const today = todayISO();

    const profile = db
      .prepare(
        `SELECT id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone
         FROM students WHERE id = ?`
      )
      .get(studentId);

    const batches = db
      .prepare(
        `SELECT b.id, b.code, b.name, b.courses_json, b.days, b.start_time, b.end_time, b.room, t.name as teacher_name
         FROM student_batches sb
         JOIN batches b ON b.id = sb.batch_id
         LEFT JOIN teachers t ON t.id = b.teacher_id
         WHERE sb.student_id = ?
         ORDER BY b.start_time ASC`
      )
      .all(studentId) as Array<Record<string, unknown>>;

    const attendanceHistory = db
      .prepare(
        `SELECT ar.id, ar.batch_id, b.name as batch_name, ar.date, ar.status, ar.source, ar.distance_m, ar.marked_at
         FROM attendance_records ar
         JOIN batches b ON b.id = ar.batch_id
         WHERE ar.student_id = ?
         ORDER BY ar.date DESC, ar.marked_at DESC
         LIMIT 40`
      )
      .all(studentId) as Array<{ status: string }>;

    const totalAtt = attendanceHistory.length;
    const presentAtt = attendanceHistory.filter((a) => a.status === 'present' || a.status === 'late').length;
    const attendancePercentage = totalAtt > 0 ? Math.round((presentAtt / totalAtt) * 100) : 100;

    const batchIds = batches.map((b) => b.id as string);
    db.prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`).run(
      new Date().toISOString(),
      today
    );
    const activeQrSessions =
      batchIds.length > 0
        ? (db
            .prepare(
              `SELECT q.id, q.batch_id, b.name as batch_name, b.code as batch_code, q.date,
                      q.campus_lat, q.campus_lng, q.radius_m, q.started_at,
                      (SELECT ar.status FROM attendance_records ar WHERE ar.batch_id = q.batch_id AND ar.student_id = ? AND ar.date = q.date) as my_status
               FROM qr_sessions q
               JOIN batches b ON b.id = q.batch_id
               WHERE q.date = ? AND q.status = 'active' AND q.batch_id IN (${batchIds.map(() => '?').join(',')})`
            )
            .all(studentId, today, ...batchIds) as Array<Record<string, unknown>>)
        : [];

    const tests = buildStudentTestRows(db, studentId);

    const homework =
      batchIds.length > 0
        ? db
            .prepare(
              `SELECT h.*, b.name as batch_name, COALESCE(hs.status, 'pending') as my_status, hs.note as my_note, hs.submitted_at
               FROM homework h
               JOIN batches b ON b.id = h.batch_id
               LEFT JOIN homework_submissions hs ON hs.homework_id = h.id AND hs.student_id = ?
               WHERE h.batch_id IN (${batchIds.map(() => '?').join(',')})
               ORDER BY h.due_date ASC`
            )
            .all(studentId, ...batchIds)
        : [];

    const notes =
      batchIds.length > 0
        ? db
            .prepare(
              `SELECT sn.*, b.name as batch_name
               FROM study_notes sn LEFT JOIN batches b ON b.id = sn.batch_id
               WHERE sn.batch_id IS NULL OR sn.batch_id IN (${batchIds.map(() => '?').join(',')})
               ORDER BY sn.created_at DESC`
            )
            .all(...batchIds)
        : db.prepare(`SELECT sn.*, NULL as batch_name FROM study_notes sn WHERE sn.batch_id IS NULL ORDER BY sn.created_at DESC`).all();

    const notices =
      batchIds.length > 0
        ? db
            .prepare(
              `SELECT n.*, b.name as batch_name
               FROM notices n LEFT JOIN batches b ON b.id = n.batch_id
               WHERE n.batch_id IS NULL OR n.batch_id IN (${batchIds.map(() => '?').join(',')})
               ORDER BY n.created_at DESC`
            )
            .all(...batchIds)
        : db.prepare(`SELECT n.*, NULL as batch_name FROM notices n WHERE n.batch_id IS NULL ORDER BY n.created_at DESC`).all();

    const timetable =
      batchIds.length > 0
        ? db
            .prepare(
              `SELECT ts.*, b.name as batch_name, b.code as batch_code
               FROM timetable_slots ts JOIN batches b ON b.id = ts.batch_id
               WHERE ts.batch_id IN (${batchIds.map(() => '?').join(',')})
               ORDER BY ts.start_time ASC`
            )
            .all(...batchIds)
        : [];

    const holidays = db.prepare(`SELECT * FROM holidays ORDER BY date ASC`).all();

    const settings = db
      .prepare(`SELECT campus_lat, campus_lng, geofence_radius_m, name, hours, phone FROM institute_settings WHERE id = 1`)
      .get();

    res.json({
      profile,
      batches: batches.map((b) => ({ ...b, courses: JSON.parse(b.courses_json as string) })),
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

  // Step 3: Student QR Scan with Geofence Enforcement
  router.post('/scan', (req: AuthedRequest, res) => {
    const studentId = getMyStudentId(req);
    if (!studentId) {
      res.status(401).json({ error: 'Student profile not found' });
      return;
    }

    const { sessionId, sessionCode, lat, lng, mode } = req.body ?? {};
    const today = todayISO();

    db.prepare(`UPDATE qr_sessions SET status = 'closed', closed_at = ? WHERE status = 'active' AND date < ?`).run(
      new Date().toISOString(),
      today
    );

    const session = sessionId
      ? (db
          .prepare(
            `SELECT q.*, b.name as batch_name FROM qr_sessions q JOIN batches b ON b.id = q.batch_id
             WHERE q.id = ? AND q.date = ? AND q.status = 'active'`
          )
          .get(sessionId, today) as Record<string, unknown> | undefined)
      : sessionCode
        ? (db
            .prepare(
              `SELECT q.*, b.name as batch_name FROM qr_sessions q JOIN batches b ON b.id = q.batch_id
               WHERE UPPER(q.session_code) = UPPER(?) AND q.date = ? AND q.status = 'active'`
            )
            .get(String(sessionCode).trim(), today) as Record<string, unknown> | undefined)
        : undefined;

    if (!session) {
      res.status(404).json({ error: 'No active QR attendance session found for today.' });
      return;
    }
    if (!isDemoModeEnabled()) {
      const submittedCode = String(sessionCode || '').trim().toUpperCase();
      const expectedCode = String(session.session_code || '').trim().toUpperCase();
      if (!submittedCode) {
        res.status(400).json({ error: 'Enter or scan today’s live classroom QR code to mark attendance.' });
        return;
      }
      if (!safeEqualString(submittedCode, expectedCode)) {
        res.status(403).json({
          error: 'Invalid or expired classroom QR code. Please scan the latest QR shown in class.',
        });
        return;
      }
    }

    // Verify student is enrolled in this batch
    const enrolled = db
      .prepare(`SELECT 1 FROM student_batches WHERE student_id = ? AND batch_id = ?`)
      .get(studentId, session.batch_id as string);
    if (!enrolled) {
      res.status(403).json({ error: 'You are not enrolled in this batch.' });
      return;
    }

    const campusLat = Number(session.campus_lat);
    const campusLng = Number(session.campus_lng);
    const radiusM = Number(session.radius_m);

    // Determine coordinates: simulated 'inside_campus' only allowed when demo mode is enabled
    let scanLat: number;
    let scanLng: number;
    if (mode === 'outside_campus') {
      // ~1.8 km away from campus (always rejected by geofence)
      scanLat = campusLat + 0.0145;
      scanLng = campusLng + 0.0082;
    } else if (mode === 'inside_campus') {
      if (!isDemoModeEnabled()) {
        res.status(403).json({ error: 'Simulated campus scan is disabled in production. Use device GPS.' });
        return;
      }
      scanLat = campusLat + 0.00012;
      scanLng = campusLng + 0.0001;
    } else if (
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      scanLat = lat;
      scanLng = lng;
    } else {
      res.status(400).json({ error: 'Valid GPS coordinates (lat, lng) are required to scan campus QR.' });
      return;
    }

    const distanceM = haversineMeters(scanLat, scanLng, campusLat, campusLng);
    if (distanceM > radiusM) {
      res.status(403).json({
        rejected: true,
        distanceMeters: distanceM,
        maxRadiusMeters: radiusM,
        error: `Scan rejected: you are ${distanceM.toLocaleString('en-IN')}m away from campus (allowed radius: ${radiusM}m).`,
      });
      return;
    }

    const student = db
      .prepare(`SELECT id, name, parent_name, parent_phone FROM students WHERE id = ?`)
      .get(studentId) as { id: string; name: string; parent_name: string; parent_phone: string };

    const now = new Date().toISOString();
    const existing = db
      .prepare(`SELECT id FROM attendance_records WHERE batch_id = ? AND student_id = ? AND date = ?`)
      .get(session.batch_id as string, studentId, session.date as string) as { id: string } | undefined;

    if (existing) {
      db.prepare(
        `UPDATE attendance_records SET status = 'present', source = 'qr', qr_session_id = ?, distance_m = ?, marked_at = ? WHERE id = ?`
      ).run(session.id as string, distanceM, now, existing.id);
    } else {
      db.prepare(
        `INSERT INTO attendance_records (id, batch_id, student_id, date, status, source, qr_session_id, distance_m, marked_at)
         VALUES (?, ?, ?, ?, 'present', 'qr', ?, ?, ?)`
      ).run(uid('att'), session.batch_id as string, studentId, session.date as string, session.id as string, distanceM, now);
    }

    createAlert(
      db,
      studentId,
      'attendance',
      `Checked In: ${session.batch_name}`,
      `${student.name} checked in via Campus QR (${distanceM}m from campus).`
    );
    recordWhatsApp(
      db,
      `${student.parent_name} (Parent of ${student.name})`,
      student.parent_phone,
      'attendance_checkin',
      `Laasya Innovations: ${student.name} checked in for ${session.batch_name} via Campus QR.`
    );

    res.json({
      accepted: true,
      batchName: session.batch_name,
      distanceMeters: distanceM,
      markedAt: now,
    });
  });

  router.post('/homework/:homeworkId/submit', (req: AuthedRequest, res) => {
    const studentId = getMyStudentId(req);
    if (!studentId) {
      res.status(401).json({ error: 'Student not found' });
      return;
    }
    const homeworkId = String(req.params.homeworkId);
    const hw = db
      .prepare(`SELECT id, batch_id FROM homework WHERE id = ?`)
      .get(homeworkId) as { id: string; batch_id: string } | undefined;
    if (!hw) {
      res.status(404).json({ error: 'Homework assignment not found.' });
      return;
    }
    const enrolled = db
      .prepare(`SELECT 1 FROM student_batches WHERE student_id = ? AND batch_id = ?`)
      .get(studentId, hw.batch_id);
    if (!enrolled) {
      res.status(403).json({ error: 'Access denied: you are not enrolled in this batch.' });
      return;
    }
    const { note } = req.body ?? {};
    db.prepare(
      `INSERT INTO homework_submissions (homework_id, student_id, status, note, submitted_at)
       VALUES (?, ?, 'submitted', ?, ?)
       ON CONFLICT(homework_id, student_id) DO UPDATE SET status = 'submitted', note = excluded.note, submitted_at = excluded.submitted_at`
    ).run(homeworkId, studentId, String(note || 'Completed'), new Date().toISOString());
    res.json({ ok: true });
  });

  return router;
}

export function createParentRouter(db: DatabaseSync): Router {
  const router = Router();
  router.use(requireRole('parent'));
  router.use((req: AuthedRequest, res, next) => {
    if (req.user?.mustChangePassword) {
      res.status(403).json({
        error: 'Password change required before accessing portal.',
        mustChangePassword: true,
      });
      return;
    }
    next();
  });

  function verifyLinkedChild(parentUserId: string, childId: string): boolean {
    const row = db
      .prepare(`SELECT 1 FROM parent_children WHERE parent_user_id = ? AND student_id = ?`)
      .get(parentUserId, childId);
    return Boolean(row);
  }

  router.get('/home', (req: AuthedRequest, res) => {
    const parentId = req.user!.id;
    const children = db
      .prepare(
        `SELECT s.id, s.roll_no, s.name, s.phone, s.email, s.join_date
         FROM parent_children pc
         JOIN students s ON s.id = pc.student_id
         WHERE pc.parent_user_id = ?
         ORDER BY s.roll_no ASC`
      )
      .all(parentId) as Array<{ id: string; roll_no: string; name: string; phone: string; email: string; join_date: string }>;

    if (children.length === 0) {
      res.json({ children: [], selectedChild: null });
      return;
    }

    const requestedChildId = (req.query.childId as string) || children[0].id;
    if (!verifyLinkedChild(parentId, requestedChildId)) {
      res.status(403).json({ error: 'Access denied: child is not linked to your parent account.' });
      return;
    }

    const child = children.find((c) => c.id === requestedChildId)!;
    const batches = db
      .prepare(
        `SELECT b.id, b.code, b.name, b.courses_json, b.days, b.start_time, b.end_time, b.room, t.name as teacher_name
         FROM student_batches sb
         JOIN batches b ON b.id = sb.batch_id
         LEFT JOIN teachers t ON t.id = b.teacher_id
         WHERE sb.student_id = ?`
      )
      .all(child.id) as Array<Record<string, unknown>>;

    const alerts = db
      .prepare(`SELECT * FROM alerts WHERE student_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(child.id);

    const attendanceHistory = db
      .prepare(
        `SELECT ar.*, b.name as batch_name
         FROM attendance_records ar JOIN batches b ON b.id = ar.batch_id
         WHERE ar.student_id = ?
         ORDER BY ar.date DESC, ar.marked_at DESC
         LIMIT 30`
      )
      .all(child.id) as Array<{ status: string }>;

    const presentCount = attendanceHistory.filter((a) => a.status === 'present' || a.status === 'late').length;
    const attendancePercentage =
      attendanceHistory.length > 0 ? Math.round((presentCount / attendanceHistory.length) * 100) : 100;

    const invoices = db
      .prepare(
        `SELECT fi.*, b.name as batch_name
         FROM fee_invoices fi JOIN batches b ON b.id = fi.batch_id
         WHERE fi.student_id = ?
         ORDER BY CASE fi.status WHEN 'due' THEN 0 WHEN 'rejected' THEN 1 WHEN 'pending_verification' THEN 2 ELSE 3 END, fi.due_date DESC`
      )
      .all(child.id);

    const tests = buildStudentTestRows(db, child.id);
    const report = buildStudentProgressReport(db, child.id, currentMonthISO());

    const batchIds = batches.map((b) => b.id as string);
    const notices =
      batchIds.length > 0
        ? db
            .prepare(
              `SELECT n.*, b.name as batch_name
               FROM notices n LEFT JOIN batches b ON b.id = n.batch_id
               WHERE n.batch_id IS NULL OR n.batch_id IN (${batchIds.map(() => '?').join(',')})
               ORDER BY n.created_at DESC`
            )
            .all(...batchIds)
        : db.prepare(`SELECT n.*, NULL as batch_name FROM notices n WHERE n.batch_id IS NULL ORDER BY n.created_at DESC`).all();

    const homework =
      batchIds.length > 0
        ? db
            .prepare(
              `SELECT h.*, b.name as batch_name, COALESCE(hs.status, 'pending') as my_status
               FROM homework h JOIN batches b ON b.id = h.batch_id
               LEFT JOIN homework_submissions hs ON hs.homework_id = h.id AND hs.student_id = ?
               WHERE h.batch_id IN (${batchIds.map(() => '?').join(',')})
               ORDER BY h.due_date ASC`
            )
            .all(child.id, ...batchIds)
        : [];

    const timetable =
      batchIds.length > 0
        ? db
            .prepare(
              `SELECT ts.*, b.name as batch_name
               FROM timetable_slots ts JOIN batches b ON b.id = ts.batch_id
               WHERE ts.batch_id IN (${batchIds.map(() => '?').join(',')})
               ORDER BY ts.start_time ASC`
            )
            .all(...batchIds)
        : [];

    const institute = db
      .prepare(`SELECT name, upi_id, phone, address, brand_color, logo_data_url FROM institute_settings WHERE id = 1`)
      .get();

    res.json({
      children,
      selectedChild: {
        ...child,
        batches: batches.map((b) => ({ ...b, courses: JSON.parse(b.courses_json as string) })),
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

  // Step 5: Parent UPI Payment Submission
  router.post('/fees/:invoiceId/pay-upi', (req: AuthedRequest, res) => {
    const parentId = req.user!.id;
    const inv = db
      .prepare(
        `SELECT fi.*, s.name as student_name
         FROM fee_invoices fi JOIN students s ON s.id = fi.student_id
         WHERE fi.id = ?`
      )
      .get(String(req.params.invoiceId)) as
      | { id: string; student_id: string; student_name: string; amount: number; status: string }
      | undefined;

    if (!inv) {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    if (!verifyLinkedChild(parentId, inv.student_id)) {
      res.status(403).json({ error: 'Access denied: invoice does not belong to your child.' });
      return;
    }
    if (inv.status === 'paid') {
      res.status(409).json({ error: 'This invoice is already paid and verified.' });
      return;
    }

    const utr = String(req.body?.utr || '').trim() || generateUtrCode();
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE fee_invoices
       SET status = 'pending_verification', payment_method = 'UPI', utr = ?, paid_at = ?, rejection_reason = NULL
       WHERE id = ?`
    ).run(utr, now, inv.id);

    db.prepare(
      `INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at)
       VALUES (?, ?, 'submitted_upi', ?, 'pending_verification', ?, 'parent', ?, ?, ?)`
    ).run(uid('aud'), inv.id, inv.status, req.user!.name, utr, `UPI payment submitted by parent`, now);

    createAlert(
      db,
      inv.student_id,
      'fee',
      'UPI Payment Submitted',
      `UPI payment of Rs. ${inv.amount} (${utr}) submitted for ${inv.student_name}. Awaiting Owner verification.`
    );

    res.json({ ok: true, utr, status: 'pending_verification' });
  });

  router.post('/alerts/:alertId/read', (req: AuthedRequest, res) => {
    const parentId = req.user!.id;
    const alert = db.prepare(`SELECT student_id FROM alerts WHERE id = ?`).get(String(req.params.alertId)) as
      | { student_id: string }
      | undefined;
    if (!alert || !verifyLinkedChild(parentId, alert.student_id)) {
      res.status(403).json({ error: 'Access denied' });
      return;
    }
    db.prepare(`UPDATE alerts SET is_read = 1 WHERE id = ?`).run(String(req.params.alertId));
    res.json({ ok: true });
  });

  return router;
}
