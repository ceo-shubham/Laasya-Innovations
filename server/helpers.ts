import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Request, Response, NextFunction } from 'express';
import { uploadToB2, type B2Config } from '../shared/b2.js';

export interface SessionUser {
  id: string;
  loginId: string;
  email: string;
  role: 'owner' | 'teacher' | 'student' | 'parent';
  name: string;
  phone: string;
  linkedStudentId: string | null;
  mustChangePassword: boolean;
}

export interface AuthedRequest extends Request {
  user?: SessionUser;
}

export function uid(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeEqualString(a: string, b: string): boolean {
  const ab = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateSessionCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return out;
}

export function generateReceiptNo(): string {
  const year = new Date().getFullYear();
  return `RCPT-${year}-${crypto.randomInt(100000, 1000000)}`;
}

export function generateUtrCode(): string {
  return `UTR${Date.now().toString().slice(-9)}${crypto.randomInt(100, 1000)}`;
}

export function isDemoModeEnabled(): boolean {
  return process.env.ALLOW_DEMO_SWITCH === 'true';
}

export function getLiveRegistrationState(settings?: {
  live_registration_enabled?: number | null;
  live_registration_expires_at?: string | null;
} | null) {
  const enabled = Boolean(settings?.live_registration_enabled ?? 1);
  const expiresAt = settings?.live_registration_expires_at || null;
  const nowMs = Date.now();
  const expiresMs = expiresAt ? new Date(expiresAt).getTime() : null;
  const notExpired = expiresMs === null || (!Number.isNaN(expiresMs) && expiresMs > nowMs);
  const isOpen = enabled && notExpired;
  const daysRemaining =
    isOpen && expiresMs !== null
      ? Math.max(0, Math.ceil((expiresMs - nowMs) / (24 * 60 * 60 * 1000)))
      : 0;
  return { enabled, isOpen, expiresAt, daysRemaining };
}

export function getClientIp(req: Request): string {
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) return cfIp.trim();
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
  return req.ip || 'unknown';
}

export function checkRateLimit(
  db: DatabaseSync,
  key: string,
  limit: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const row = db
    .prepare(`SELECT count, reset_at FROM rate_limits WHERE key = ?`)
    .get(key) as { count: number; reset_at: string } | undefined;
  if (!row || new Date(row.reset_at).getTime() <= now) {
    const resetAt = new Date(now + windowMs).toISOString();
    db.prepare(
      `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at`
    ).run(key, resetAt);
    return { allowed: true, retryAfterSec: 0 };
  }
  if (row.count >= limit) {
    const retryAfterSec = Math.max(1, Math.ceil((new Date(row.reset_at).getTime() - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  db.prepare(`UPDATE rate_limits SET count = count + 1 WHERE key = ?`).run(key);
  return { allowed: true, retryAfterSec: 0 };
}

export function resetRateLimit(db: DatabaseSync, key: string): void {
  db.prepare(`DELETE FROM rate_limits WHERE key = ?`).run(key);
}

export function safeParseJsonArray(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function computeGrade(pct: number): string {
  if (pct >= 90) return 'A+';
  if (pct >= 80) return 'A';
  if (pct >= 70) return 'B+';
  if (pct >= 60) return 'B';
  if (pct >= 50) return 'C';
  return 'Needs Attention';
}

export function getSessionUser(db: DatabaseSync, req: Request): SessionUser | null {
  const bearer = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7).trim()
    : null;
  const cookieToken = req.cookies?.laasya_session as string | undefined;
  const token = bearer || cookieToken;
  if (!token) return null;

  const row = db
    .prepare(
      `SELECT u.id, u.login_id, u.email, u.role, u.name, u.phone, u.linked_student_id,
              u.must_change_password, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .get(token) as
    | {
        id: string;
        login_id: string;
        email: string;
        role: 'owner' | 'teacher' | 'student' | 'parent';
        name: string;
        phone: string;
        linked_student_id: string | null;
        must_change_password: number;
        expires_at: string;
      }
    | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }

  return {
    id: row.id,
    loginId: row.login_id,
    email: row.email,
    role: row.role,
    name: row.name,
    phone: row.phone,
    linkedStudentId: row.linked_student_id,
    mustChangePassword: Boolean(row.must_change_password),
  };
}

export function attachAuth(db: DatabaseSync) {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    const user = getSessionUser(db, req);
    if (user) {
      req.user = user;
    }
    next();
  };
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

export function requireRole(roles: Array<'owner' | 'teacher' | 'student' | 'parent'> | 'owner' | 'teacher' | 'student' | 'parent') {
  const allowed = Array.isArray(roles) ? roles : [roles];
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowed.includes(req.user.role)) {
      res.status(403).json({ error: `Access denied: ${allowed.join(' or ')} role required` });
      return;
    }
    next();
  };
}

export function createSession(db: DatabaseSync, userId: string): string {
  const token = crypto.randomBytes(24).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token,
    userId,
    now.toISOString(),
    expires.toISOString()
  );
  return token;
}

export async function sendResendEmail(
  db: DatabaseSync,
  opts: { to: string; subject: string; text: string; html: string; purpose: string }
): Promise<{ sent: boolean; status: string; providerId?: string; error?: string }> {
  const settings = db
    .prepare('SELECT resend_api_key, resend_from_email FROM institute_settings WHERE id = 1')
    .get() as { resend_api_key: string; resend_from_email: string } | undefined;

  const apiKey = (settings?.resend_api_key || process.env.RESEND_API_KEY || '').trim();
  const fromEmail = (settings?.resend_from_email || 'Laasya Innovations <onboarding@resend.dev>').trim();
  const now = new Date().toISOString();

  if (!apiKey) {
    db.prepare(
      `INSERT INTO email_logs (id, recipient_email, subject, purpose, status, provider_id, error_message, created_at)
       VALUES (?, ?, ?, ?, 'Pending API Key', NULL, 'Resend API key not configured yet', ?)`
    ).run(uid('eml'), opts.to, opts.subject, opts.purpose, now);
    return { sent: false, status: 'Pending API Key', error: 'Resend API key not configured yet' };
  }

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [opts.to],
        subject: opts.subject,
        html: opts.html,
        text: opts.text,
      }),
    });
    const payload = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!resp.ok) {
      const errMsg = payload.message || `HTTP ${resp.status}`;
      db.prepare(
        `INSERT INTO email_logs (id, recipient_email, subject, purpose, status, provider_id, error_message, created_at)
         VALUES (?, ?, ?, ?, 'Failed', NULL, ?, ?)`
      ).run(uid('eml'), opts.to, opts.subject, opts.purpose, errMsg, now);
      return { sent: false, status: 'Failed', error: errMsg };
    }

    db.prepare(
      `INSERT INTO email_logs (id, recipient_email, subject, purpose, status, provider_id, error_message, created_at)
       VALUES (?, ?, ?, ?, 'Sent', ?, NULL, ?)`
    ).run(uid('eml'), opts.to, opts.subject, opts.purpose, payload.id || null, now);
    return { sent: true, status: 'Sent', providerId: payload.id };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Network error';
    db.prepare(
      `INSERT INTO email_logs (id, recipient_email, subject, purpose, status, provider_id, error_message, created_at)
       VALUES (?, ?, ?, ?, 'Failed', NULL, ?, ?)`
    ).run(uid('eml'), opts.to, opts.subject, opts.purpose, errMsg, now);
    return { sent: false, status: 'Failed', error: errMsg };
  }
}

export function recordWhatsApp(
  db: DatabaseSync,
  recipientName: string,
  recipientPhone: string,
  templateType: string,
  messageBody: string
): void {
  const settings = db
    .prepare('SELECT whatsapp_connected FROM institute_settings WHERE id = 1')
    .get() as { whatsapp_connected: number } | undefined;
  const status = settings?.whatsapp_connected ? 'Sent via Sandbox' : 'Preview Queued';
  db.prepare(
    `INSERT INTO whatsapp_logs (id, recipient_name, recipient_phone, template_type, message_body, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(uid('wa'), recipientName, recipientPhone, templateType, messageBody, status, new Date().toISOString());
}

export function createAlert(
  db: DatabaseSync,
  studentId: string,
  category: 'attendance' | 'fee' | 'result' | 'notice',
  title: string,
  message: string
): void {
  db.prepare(
    `INSERT INTO alerts (id, student_id, category, title, message, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`
  ).run(uid('al'), studentId, category, title, message, new Date().toISOString());
}

export function buildStudentTestRows(db: DatabaseSync, studentId: string) {
  const rows = db
    .prepare(
      `SELECT t.id as test_id, t.title, t.batch_id, b.name as batch_name, t.subject, t.test_date, t.max_marks,
              t.published_at, tm.marks, tm.absent, tm.remarks
       FROM test_marks tm
       JOIN tests t ON t.id = tm.test_id
       JOIN batches b ON b.id = t.batch_id
       WHERE tm.student_id = ? AND t.status = 'published'
       ORDER BY t.test_date ASC, t.published_at ASC`
    )
    .all(studentId) as Array<{
    test_id: string;
    title: string;
    batch_id: string;
    batch_name: string;
    subject: string;
    test_date: string;
    max_marks: number;
    published_at: string;
    marks: number | null;
    absent: number;
    remarks: string;
  }>;

  const rankStmt = db.prepare(`SELECT student_id, marks, absent FROM test_marks WHERE test_id = ?`);

  return rows.map((r) => {
    const allMarks = rankStmt.all(r.test_id) as Array<{
      student_id: string;
      marks: number | null;
      absent: number;
    }>;
    const valid = allMarks
      .filter((m) => !m.absent && m.marks !== null)
      .sort((a, b) => (b.marks ?? 0) - (a.marks ?? 0));

    let rank: number | null = null;
    if (!r.absent && r.marks !== null) {
      let currentRank = 1;
      for (let i = 0; i < valid.length; i++) {
        if (i > 0 && valid[i].marks !== valid[i - 1].marks) {
          currentRank = i + 1;
        }
        if (valid[i].student_id === studentId) {
          rank = currentRank;
          break;
        }
      }
    }

    const pct =
      !r.absent && r.marks !== null && r.max_marks > 0
        ? Math.round((r.marks / r.max_marks) * 1000) / 10
        : 0;

    return {
      testId: r.test_id,
      title: r.title,
      batchId: r.batch_id,
      batchName: r.batch_name,
      subject: r.subject,
      testDate: r.test_date,
      maxMarks: r.max_marks,
      marks: r.marks,
      absent: Boolean(r.absent),
      percentage: pct,
      grade: r.absent ? 'Absent' : computeGrade(pct),
      rank,
      totalParticipants: valid.length,
      remarks: r.remarks || '',
    };
  });
}

export function buildStudentProgressReport(db: DatabaseSync, studentId: string, month: string) {
  const student = db
    .prepare(
      `SELECT id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone
       FROM students WHERE id = ?`
    )
    .get(studentId) as
    | {
        id: string;
        roll_no: string;
        name: string;
        phone: string;
        email: string;
        join_date: string;
        status: string;
        parent_name: string;
        parent_phone: string;
      }
    | undefined;

  if (!student) return null;

  const batches = db
    .prepare(
      `SELECT b.id, b.code, b.name, b.courses_json, b.start_time, b.end_time
       FROM student_batches sb
       JOIN batches b ON b.id = sb.batch_id
       WHERE sb.student_id = ?`
    )
    .all(studentId) as Array<{
    id: string;
    code: string;
    name: string;
    courses_json: string;
    start_time: string;
    end_time: string;
  }>;

  const attRows = db
    .prepare(
      `SELECT date, status, batch_id
       FROM attendance_records
       WHERE student_id = ? AND date LIKE ?
       ORDER BY date DESC`
    )
    .all(studentId, `${month}%`) as Array<{ date: string; status: string; batch_id: string }>;

  const allAttRows =
    attRows.length > 0
      ? attRows
      : (db
          .prepare(
            `SELECT date, status, batch_id
             FROM attendance_records
             WHERE student_id = ?
             ORDER BY date DESC`
          )
          .all(studentId) as Array<{ date: string; status: string; batch_id: string }>);

  const totalSessions = allAttRows.length;
  const presentCount = allAttRows.filter((a) => a.status === 'present').length;
  const lateCount = allAttRows.filter((a) => a.status === 'late').length;
  const absentCount = allAttRows.filter((a) => a.status === 'absent').length;
  const attendancePct =
    totalSessions > 0 ? Math.round(((presentCount + lateCount) / totalSessions) * 1000) / 10 : 100;

  const testResults = buildStudentTestRows(db, studentId);
  const scoredTests = testResults.filter((t) => !t.absent && t.marks !== null);
  const averagePct =
    scoredTests.length > 0
      ? Math.round(
          (scoredTests.reduce((acc, t) => acc + t.percentage, 0) / scoredTests.length) * 10
        ) / 10
      : 0;

  const remarkRow = db
    .prepare(`SELECT teacher_remark, updated_at FROM report_remarks WHERE student_id = ? AND month = ?`)
    .get(studentId, month) as { teacher_remark: string; updated_at: string } | undefined;

  const institute = db
    .prepare(`SELECT name, tagline, address, phone, website, brand_color, logo_data_url FROM institute_settings WHERE id = 1`)
    .get();

  return {
    month,
    institute,
    student: {
      id: student.id,
      rollNo: student.roll_no,
      name: student.name,
      phone: student.phone,
      email: student.email,
      joinDate: student.join_date,
      parentName: student.parent_name,
      parentPhone: student.parent_phone,
      batches: batches.map((b) => ({
        id: b.id,
        code: b.code,
        name: b.name,
        courses: JSON.parse(b.courses_json) as string[],
        timing: `${b.start_time} - ${b.end_time}`,
      })),
    },
    attendance: {
      totalSessions,
      present: presentCount,
      late: lateCount,
      absent: absentCount,
      percentage: attendancePct,
      periodUsed: attRows.length > 0 ? month : 'Overall',
    },
    academics: {
      averagePercentage: averagePct,
      overallGrade: scoredTests.length > 0 ? computeGrade(averagePct) : 'Pending',
      tests: testResults,
    },
    teacherRemark:
      remarkRow?.teacher_remark ||
      `${student.name} maintains steady academic engagement across enrolled modules at Laasya Innovations.`,
    remarkUpdatedAt: remarkRow?.updated_at ?? null,
  };
}

export function buildSafeSnapshot(db: DatabaseSync): Record<string, unknown> {
  const settingsRaw = db.prepare(`SELECT * FROM institute_settings WHERE id = 1`).get() as
    | Record<string, unknown>
    | undefined;
  const safeSettings = settingsRaw ? { ...settingsRaw, resend_api_key: '' } : null;
  const usersSafe = db
    .prepare(
      `SELECT id, login_id, email, must_change_password, role, name, phone, linked_student_id FROM users`
    )
    .all();
  return {
    exportedAt: new Date().toISOString(),
    institute_settings: safeSettings,
    users_directory: usersSafe,
    batches: db.prepare(`SELECT * FROM batches`).all(),
    students: db.prepare(`SELECT * FROM students`).all(),
    student_batches: db.prepare(`SELECT * FROM student_batches`).all(),
    parent_children: db.prepare(`SELECT * FROM parent_children`).all(),
    live_registrations: db.prepare(`SELECT * FROM live_registrations`).all(),
    attendance_records: db.prepare(`SELECT * FROM attendance_records`).all(),
    fee_invoices: db.prepare(`SELECT * FROM fee_invoices`).all(),
    fee_audit_logs: db.prepare(`SELECT * FROM fee_audit_logs`).all(),
    tests: db.prepare(`SELECT * FROM tests`).all(),
    test_marks: db.prepare(`SELECT * FROM test_marks`).all(),
    homework: db.prepare(`SELECT * FROM homework`).all(),
    homework_submissions: db.prepare(`SELECT * FROM homework_submissions`).all(),
    study_notes: db.prepare(`SELECT * FROM study_notes`).all(),
    notices: db.prepare(`SELECT * FROM notices`).all(),
    timetable_slots: db.prepare(`SELECT * FROM timetable_slots`).all(),
    enquiries: db.prepare(`SELECT * FROM enquiries`).all(),
    holidays: db.prepare(`SELECT * FROM holidays`).all(),
    report_remarks: db.prepare(`SELECT * FROM report_remarks`).all(),
  };
}

export function getEnvB2Config(): B2Config | null {
  const keyId = process.env.B2_KEY_ID || '';
  const applicationKey = process.env.B2_APPLICATION_KEY || '';
  if (!keyId || !applicationKey) return null;
  return {
    keyId,
    applicationKey,
    bucketName: process.env.B2_BUCKET_NAME || 'laasya-innovations-storage',
    bucketId: process.env.B2_BUCKET_ID,
  };
}

export async function uploadSnapshotToB2(
  db: DatabaseSync,
  cfg: B2Config,
  fileName = 'backups/latest_snapshot.json'
): Promise<{ fileId: string; fileName: string; contentLength: number }> {
  const snapshot = buildSafeSnapshot(db);
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot, null, 2));
  return uploadToB2(cfg, { fileName, contentType: 'application/json', bytes });
}

export function triggerB2AutoSync(db: DatabaseSync): void {
  const cfg = getEnvB2Config();
  if (!cfg) return;
  void uploadSnapshotToB2(db, cfg, 'backups/latest_snapshot.json').catch(() => {});
}
