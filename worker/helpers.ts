import { computeGrade, uid } from './db';
import { uploadToB2, type B2Config } from '../shared/b2';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  RESEND_API_KEY?: string;
  B2_KEY_ID?: string;
  B2_APPLICATION_KEY?: string;
  B2_BUCKET_NAME?: string;
  B2_BUCKET_ID?: string;
  ALLOW_DEMO_SWITCH?: string;
}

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

export function getB2Config(env: Env): B2Config | null {
  if (!env.B2_KEY_ID || !env.B2_APPLICATION_KEY) return null;
  return {
    keyId: env.B2_KEY_ID,
    applicationKey: env.B2_APPLICATION_KEY,
    bucketName: env.B2_BUCKET_NAME || 'laasya-innovations-storage',
    bucketId: env.B2_BUCKET_ID,
  };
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
  const enc = new TextEncoder();
  const ab = enc.encode(String(a));
  const bb = enc.encode(String(b));
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

function randomInt(max: number): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % max;
}

export function generateOtpCode(): string {
  return String(100000 + randomInt(900000));
}

export function generateSessionCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += alphabet[randomInt(alphabet.length)];
  }
  return out;
}

export function generateReceiptNo(): string {
  const year = new Date().getUTCFullYear();
  return `RCPT-${year}-${100000 + randomInt(900000)}`;
}

export function generateUtrCode(): string {
  return `UTR${Date.now().toString().slice(-9)}${100 + randomInt(900)}`;
}

export function isDemoModeEnabled(env: Env): boolean {
  return env.ALLOW_DEMO_SWITCH === 'true';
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
  const cfIp = req.headers.get('cf-connecting-ip');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const xff = req.headers.get('x-forwarded-for');
  if (xff && xff.trim()) return xff.split(',')[0].trim();
  return 'unknown';
}

export async function checkRateLimit(
  db: D1Database,
  key: string,
  limit: number,
  windowMs: number
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const now = Date.now();
  const row = await db
    .prepare(`SELECT count, reset_at FROM rate_limits WHERE key = ?`)
    .bind(key)
    .first<{ count: number; reset_at: string }>();
  if (!row || new Date(row.reset_at).getTime() <= now) {
    const resetAt = new Date(now + windowMs).toISOString();
    await db
      .prepare(
        `INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at`
      )
      .bind(key, resetAt)
      .run();
    return { allowed: true, retryAfterSec: 0 };
  }
  if (row.count >= limit) {
    const retryAfterSec = Math.max(1, Math.ceil((new Date(row.reset_at).getTime() - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  await db.prepare(`UPDATE rate_limits SET count = count + 1 WHERE key = ?`).bind(key).run();
  return { allowed: true, retryAfterSec: 0 };
}

export async function resetRateLimit(db: D1Database, key: string): Promise<void> {
  await db.prepare(`DELETE FROM rate_limits WHERE key = ?`).bind(key).run();
}

export function safeParseJsonArray(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

export async function getSessionUser(db: D1Database, req: Request): Promise<SessionUser | null> {
  const authHeader = req.headers.get('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const cookies = parseCookies(req.headers.get('Cookie') || undefined);
  const token = bearer || cookies.laasya_session;
  if (!token) return null;

  const row = await db
    .prepare(
      `SELECT u.id, u.login_id, u.email, u.role, u.name, u.phone, u.linked_student_id,
              u.must_change_password, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`
    )
    .bind(token)
    .first<{
      id: string;
      login_id: string;
      email: string;
      role: 'owner' | 'teacher' | 'student' | 'parent';
      name: string;
      phone: string;
      linked_student_id: string | null;
      must_change_password: number;
      expires_at: string;
    }>();

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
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

export async function createSession(db: D1Database, userId: string): Promise<string> {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  await db
    .prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(token, userId, now.toISOString(), expires.toISOString())
    .run();
  return token;
}

export function sessionCookieHeader(token: string, maxAge = 7 * 24 * 60 * 60, isHttps = true): string {
  const securePart = isHttps ? '; Secure' : '';
  return `laasya_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${securePart}; Max-Age=${maxAge}`;
}

export async function sendResendEmail(
  db: D1Database,
  env: Env,
  opts: { to: string; subject: string; text: string; html: string; purpose: string }
): Promise<{ sent: boolean; status: string; providerId?: string; error?: string }> {
  const settings = await db
    .prepare('SELECT resend_api_key, resend_from_email FROM institute_settings WHERE id = 1')
    .first<{ resend_api_key: string; resend_from_email: string }>();

  const apiKey = (settings?.resend_api_key || env.RESEND_API_KEY || '').trim();
  const fromEmail = (settings?.resend_from_email || 'Laasya Innovations <onboarding@resend.dev>').trim();
  const now = new Date().toISOString();

  if (!apiKey) {
    await db
      .prepare(
        `INSERT INTO email_logs (id, recipient_email, subject, purpose, status, provider_id, error_message, created_at)
         VALUES (?, ?, ?, ?, 'Pending API Key', NULL, 'Resend API key not configured yet', ?)`
      )
      .bind(uid('eml'), opts.to, opts.subject, opts.purpose, now)
      .run();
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
      await db
        .prepare(
          `INSERT INTO email_logs (id, recipient_email, subject, purpose, status, provider_id, error_message, created_at)
           VALUES (?, ?, ?, ?, 'Failed', NULL, ?, ?)`
        )
        .bind(uid('eml'), opts.to, opts.subject, opts.purpose, errMsg, now)
        .run();
      return { sent: false, status: 'Failed', error: errMsg };
    }

    await db
      .prepare(
        `INSERT INTO email_logs (id, recipient_email, subject, purpose, status, provider_id, error_message, created_at)
         VALUES (?, ?, ?, ?, 'Sent', ?, NULL, ?)`
      )
      .bind(uid('eml'), opts.to, opts.subject, opts.purpose, payload.id || null, now)
      .run();
    return { sent: true, status: 'Sent', providerId: payload.id };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Network error';
    await db
      .prepare(
        `INSERT INTO email_logs (id, recipient_email, subject, purpose, status, provider_id, error_message, created_at)
         VALUES (?, ?, ?, ?, 'Failed', NULL, ?, ?)`
      )
      .bind(uid('eml'), opts.to, opts.subject, opts.purpose, errMsg, now)
      .run();
    return { sent: false, status: 'Failed', error: errMsg };
  }
}

export async function recordWhatsApp(
  db: D1Database,
  recipientName: string,
  recipientPhone: string,
  templateType: string,
  messageBody: string
): Promise<void> {
  const settings = await db
    .prepare('SELECT whatsapp_connected FROM institute_settings WHERE id = 1')
    .first<{ whatsapp_connected: number }>();
  const status = settings?.whatsapp_connected ? 'Sent via Sandbox' : 'Preview Queued';
  await db
    .prepare(
      `INSERT INTO whatsapp_logs (id, recipient_name, recipient_phone, template_type, message_body, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(uid('wa'), recipientName, recipientPhone, templateType, messageBody, status, new Date().toISOString())
    .run();
}

export async function createAlert(
  db: D1Database,
  studentId: string,
  category: 'attendance' | 'fee' | 'result' | 'notice',
  title: string,
  message: string
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO alerts (id, student_id, category, title, message, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`
    )
    .bind(uid('al'), studentId, category, title, message, new Date().toISOString())
    .run();
}

export async function buildStudentTestRows(db: D1Database, studentId: string) {
  const rows = (
    await db
      .prepare(
        `SELECT t.id as test_id, t.title, t.batch_id, b.name as batch_name, t.subject, t.test_date, t.max_marks,
                t.published_at, tm.marks, tm.absent, tm.remarks
         FROM test_marks tm
         JOIN tests t ON t.id = tm.test_id
         JOIN batches b ON b.id = t.batch_id
         WHERE tm.student_id = ? AND t.status = 'published'
         ORDER BY t.test_date ASC, t.published_at ASC`
      )
      .bind(studentId)
      .all<{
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
      }>()
  ).results;

  const out = [];
  for (const r of rows) {
    const allMarks = (
      await db
        .prepare(`SELECT student_id, marks, absent FROM test_marks WHERE test_id = ?`)
        .bind(r.test_id)
        .all<{ student_id: string; marks: number | null; absent: number }>()
    ).results;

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

    out.push({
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
    });
  }
  return out;
}

export async function buildStudentProgressReport(db: D1Database, studentId: string, month: string) {
  const student = await db
    .prepare(
      `SELECT id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone
       FROM students WHERE id = ?`
    )
    .bind(studentId)
    .first<{
      id: string;
      roll_no: string;
      name: string;
      phone: string;
      email: string;
      join_date: string;
      status: string;
      parent_name: string;
      parent_phone: string;
    }>();

  if (!student) return null;

  const batches = (
    await db
      .prepare(
        `SELECT b.id, b.code, b.name, b.courses_json, b.start_time, b.end_time
         FROM student_batches sb
         JOIN batches b ON b.id = sb.batch_id
         WHERE sb.student_id = ?`
      )
      .bind(studentId)
      .all<{
        id: string;
        code: string;
        name: string;
        courses_json: string;
        start_time: string;
        end_time: string;
      }>()
  ).results;

  const attRows = (
    await db
      .prepare(
        `SELECT date, status, batch_id
         FROM attendance_records
         WHERE student_id = ? AND date LIKE ?
         ORDER BY date DESC`
      )
      .bind(studentId, `${month}%`)
      .all<{ date: string; status: string; batch_id: string }>()
  ).results;

  const allAttRows =
    attRows.length > 0
      ? attRows
      : (
          await db
            .prepare(
              `SELECT date, status, batch_id
               FROM attendance_records
               WHERE student_id = ?
               ORDER BY date DESC`
            )
            .bind(studentId)
            .all<{ date: string; status: string; batch_id: string }>()
        ).results;

  const totalSessions = allAttRows.length;
  const presentCount = allAttRows.filter((a) => a.status === 'present').length;
  const lateCount = allAttRows.filter((a) => a.status === 'late').length;
  const absentCount = allAttRows.filter((a) => a.status === 'absent').length;
  const attendancePct =
    totalSessions > 0 ? Math.round(((presentCount + lateCount) / totalSessions) * 1000) / 10 : 100;

  const testResults = await buildStudentTestRows(db, studentId);
  const scoredTests = testResults.filter((t) => !t.absent && t.marks !== null);
  const averagePct =
    scoredTests.length > 0
      ? Math.round(
          (scoredTests.reduce((acc, t) => acc + t.percentage, 0) / scoredTests.length) * 10
        ) / 10
      : 0;

  const remarkRow = await db
    .prepare(`SELECT teacher_remark, updated_at FROM report_remarks WHERE student_id = ? AND month = ?`)
    .bind(studentId, month)
    .first<{ teacher_remark: string; updated_at: string }>();

  const institute = await db
    .prepare(`SELECT name, tagline, address, phone, website, brand_color, logo_data_url FROM institute_settings WHERE id = 1`)
    .first();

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

export async function buildSafeSnapshot(db: D1Database): Promise<Record<string, unknown>> {
  const settingsRaw = await db.prepare(`SELECT * FROM institute_settings WHERE id = 1`).first<Record<string, unknown>>();
  const safeSettings = settingsRaw ? { ...settingsRaw, resend_api_key: '' } : null;
  const usersSafe = (
    await db
      .prepare(`SELECT id, login_id, email, must_change_password, role, name, phone, linked_student_id FROM users`)
      .all()
  ).results;
  return {
    exportedAt: new Date().toISOString(),
    institute_settings: safeSettings,
    users_directory: usersSafe,
    batches: (await db.prepare(`SELECT * FROM batches`).all()).results,
    students: (await db.prepare(`SELECT * FROM students`).all()).results,
    student_batches: (await db.prepare(`SELECT * FROM student_batches`).all()).results,
    parent_children: (await db.prepare(`SELECT * FROM parent_children`).all()).results,
    live_registrations: (await db.prepare(`SELECT * FROM live_registrations`).all()).results,
    attendance_records: (await db.prepare(`SELECT * FROM attendance_records`).all()).results,
    fee_invoices: (await db.prepare(`SELECT * FROM fee_invoices`).all()).results,
    fee_audit_logs: (await db.prepare(`SELECT * FROM fee_audit_logs`).all()).results,
    tests: (await db.prepare(`SELECT * FROM tests`).all()).results,
    test_marks: (await db.prepare(`SELECT * FROM test_marks`).all()).results,
    homework: (await db.prepare(`SELECT * FROM homework`).all()).results,
    homework_submissions: (await db.prepare(`SELECT * FROM homework_submissions`).all()).results,
    study_notes: (await db.prepare(`SELECT * FROM study_notes`).all()).results,
    notices: (await db.prepare(`SELECT * FROM notices`).all()).results,
    timetable_slots: (await db.prepare(`SELECT * FROM timetable_slots`).all()).results,
    enquiries: (await db.prepare(`SELECT * FROM enquiries`).all()).results,
    holidays: (await db.prepare(`SELECT * FROM holidays`).all()).results,
    report_remarks: (await db.prepare(`SELECT * FROM report_remarks`).all()).results,
  };
}

export async function uploadSnapshotToB2(
  db: D1Database,
  cfg: B2Config,
  fileName = 'backups/latest_snapshot.json'
): Promise<{ fileId: string; fileName: string; contentLength: number }> {
  const snapshot = await buildSafeSnapshot(db);
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot, null, 2));
  return uploadToB2(cfg, { fileName, contentType: 'application/json', bytes });
}

export function triggerB2AutoSync(
  db: D1Database,
  env: Env,
  waitUntil?: (promise: Promise<unknown>) => void
): void {
  const cfg = getB2Config(env);
  if (!cfg) return;
  const task = uploadSnapshotToB2(db, cfg, 'backups/latest_snapshot.json').catch(() => {});
  if (waitUntil) {
    try {
      waitUntil(task);
    } catch {
      // ignore outside worker request context
    }
  }
}
