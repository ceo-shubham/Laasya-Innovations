import crypto from 'node:crypto';

export const COURSES = [
  'MS Office',
  'C-Language',
  'Python',
  'Power BI',
  'MySQL',
  'NumPy',
  'Pandas',
  'Matplotlib',
] as const;

export function normalizeLoginId(raw: string): string {
  const trimmed = String(raw || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 10 && !trimmed.includes('@') && !/[a-zA-Z]/.test(trimmed)) {
    return digits;
  }
  return trimmed;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || typeof storedHash !== 'string') return false;
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3 || !parts[1] || !parts[2]) return false;
    const derived = crypto.scryptSync(password, parts[1], 32);
    const expected = Buffer.from(parts[2], 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  // Legacy static-salt hash support so existing D1 passwords continue to work
  const derived = crypto.scryptSync(password, 'laasya-innovations-v1', 32);
  const expected = Buffer.from(storedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function uid(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function todayISO(): string {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function currentMonthISO(): string {
  return todayISO().slice(0, 7);
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function computeGrade(pct: number): string {
  if (pct >= 90) return 'A+';
  if (pct >= 80) return 'A';
  if (pct >= 70) return 'B+';
  if (pct >= 60) return 'B';
  if (pct >= 50) return 'C';
  return 'Needs Attention';
}

function offsetDate(iso: string, days: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function offsetMonth(ym: string, months: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

let schemaUpgraded = false;

async function ensureSchemaUpgrades(db: D1Database): Promise<void> {
  if (schemaUpgraded) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS live_registrations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        parent_name TEXT NOT NULL DEFAULT '',
        parent_phone TEXT NOT NULL DEFAULT '',
        batch_ids_json TEXT NOT NULL DEFAULT '[]',
        courses_json TEXT NOT NULL DEFAULT '[]',
        address TEXT NOT NULL DEFAULT '',
        qualification_or_school TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved')) DEFAULT 'pending',
        approved_student_id TEXT,
        created_at TEXT NOT NULL,
        reviewed_at TEXT
      )`
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS rate_limits (
        key TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        reset_at TEXT NOT NULL
      )`
    )
    .run();

  const instCols = (
    await db.prepare(`PRAGMA table_info(institute_settings)`).all<{ name: string }>()
  ).results.map((c) => c.name);
  if (!instCols.includes('live_registration_enabled')) {
    await db
      .prepare(`ALTER TABLE institute_settings ADD COLUMN live_registration_enabled INTEGER NOT NULL DEFAULT 1`)
      .run();
  }
  if (!instCols.includes('live_registration_expires_at')) {
    await db.prepare(`ALTER TABLE institute_settings ADD COLUMN live_registration_expires_at TEXT`).run();
    const thirtyDaysOut = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await db
      .prepare(`UPDATE institute_settings SET live_registration_expires_at = ? WHERE live_registration_expires_at IS NULL`)
      .bind(thirtyDaysOut)
      .run();
  }
  const otpCols = (
    await db.prepare(`PRAGMA table_info(password_reset_otps)`).all<{ name: string }>()
  ).results.map((c) => c.name);
  if (!otpCols.includes('attempts')) {
    await db.prepare(`ALTER TABLE password_reset_otps ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0`).run();
  }
  schemaUpgraded = true;
}

export async function ensureSeeded(db: D1Database): Promise<void> {
  await ensureSchemaUpgrades(db);
  const existing = await db
    .prepare('SELECT COUNT(*) as cnt FROM institute_settings')
    .first<{ cnt: number }>();
  if (existing && existing.cnt > 0) return;

  const today = todayISO();
  const month = currentMonthISO();
  const thirtyDaysOut = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const adminPassHash = hashPassword('admin123');
  const studentPassHash = hashPassword('laasya123');

  const stmts: D1PreparedStatement[] = [];

  stmts.push(
    db
      .prepare(
        `INSERT INTO institute_settings (
          id, name, tagline, address, phone, website, hours, upi_id,
          brand_color, logo_data_url, campus_lat, campus_lng, geofence_radius_m,
          whatsapp_connected, whatsapp_number, active_plan, billing_cycle,
          admin_email, resend_api_key, resend_from_email,
          live_registration_enabled, live_registration_expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        1,
        'Laasya Innovations',
        'Software Training Institute',
        'Beside APSRTC Bus Stand Road, Kadapa, S.Mydukur, Andhra Pradesh 516172',
        '+91 98856 46700',
        'laasyaeduinnovations.co.in',
        'Mon - Sat: 9:00 AM - 7:00 PM | Sun: Closed',
        'laasyainnovations@upi',
        '#1E3A5F',
        null,
        14.7245,
        78.7322,
        150,
        0,
        '+91 98856 46700',
        'Growth',
        'monthly',
        'official@zenstro.in',
        '',
        'Laasya Innovations <onboarding@resend.dev>',
        1,
        thirtyDaysOut
      )
  );

  stmts.push(
    db
      .prepare('INSERT INTO teachers (id, name, qualification, specialization, phone, email, status) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind('t1', 'Madhu Sir', 'MCA, Senior Instructor', 'MS Office, C-Language, Python, MySQL, NumPy, Pandas, Matplotlib, Power BI', '+91 98856 46700', 'official@zenstro.in', 'Active')
  );

  const batches = [
    ['b1', 'LI-MSO', 'MS Office & Computer Fundamentals', JSON.stringify(['MS Office']), 't1', 'Mon - Sat', '09:00', '10:30', 'Lab 1', 2500, 24, 'Active'],
    ['b2', 'LI-CLG', 'C-Language Programming', JSON.stringify(['C-Language']), 't1', 'Mon - Sat', '10:45', '12:15', 'Lab 1', 3000, 24, 'Active'],
    ['b3', 'LI-PYD', 'Python & MySQL Track', JSON.stringify(['Python', 'MySQL']), 't1', 'Mon - Sat', '14:00', '15:30', 'Lab 2', 4000, 22, 'Active'],
    ['b4', 'LI-DTA', 'Data Analytics (NumPy, Pandas, Matplotlib)', JSON.stringify(['NumPy', 'Pandas', 'Matplotlib']), 't1', 'Mon - Sat', '16:00', '17:30', 'Lab 2', 4500, 20, 'Active'],
    ['b5', 'LI-PBI', 'Power BI & Reporting', JSON.stringify(['Power BI', 'MySQL']), 't1', 'Mon - Sat', '17:45', '19:00', 'Lab 1', 4000, 20, 'Active'],
  ];
  for (const b of batches) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO batches (id, code, name, courses_json, teacher_id, days, start_time, end_time, room, monthly_fee, capacity, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(...b)
    );
  }

  const students = [
    ['s1', 'LI-2026-001', 'Aarav Reddy', '+91 90001 11201', 'aarav.reddy@example.com', '2026-08-05', 'Active', 'Srinivas Reddy', '+91 98480 41101', 'parent1@laasyainnovations.in'],
    ['s2', 'LI-2026-002', 'Ananya Sharma', '+91 90001 11203', '', '2026-08-14', 'Active', 'Lakshmi Sharma', '+91 98480 41102', ''],
  ];
  for (const s of students) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO students (id, roll_no, name, phone, email, join_date, status, parent_name, parent_phone, parent_email)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(...s)
    );
  }

  const enrollments: Array<[string, string]> = [
    ['s1', 'b3'],
    ['s1', 'b4'],
    ['s2', 'b1'],
    ['s2', 'b2'],
  ];
  for (const [sid, bid] of enrollments) {
    stmts.push(db.prepare('INSERT INTO student_batches (student_id, batch_id) VALUES (?, ?)').bind(sid, bid));
  }

  const users = [
    ['u_owner', 'Admin', 'official@zenstro.in', adminPassHash, 0, 'owner', 'Admin (Madhu Sir)', '+91 98856 46700', null],
    ['u_student1', '9000111201', 'aarav.reddy@example.com', studentPassHash, 0, 'student', 'Aarav Reddy', '+91 90001 11201', 's1'],
    ['u_student2', '9000111203', '', studentPassHash, 0, 'student', 'Ananya Sharma', '+91 90001 11203', 's2'],
    ['u_parent1', '9848041101', 'parent1@laasyainnovations.in', studentPassHash, 0, 'parent', 'Srinivas Reddy', '+91 98480 41101', 's1'],
  ];
  for (const u of users) {
    stmts.push(
      db
        .prepare(
          'INSERT INTO users (id, login_id, email, password_hash, must_change_password, role, name, phone, linked_student_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(...u)
    );
  }

  stmts.push(db.prepare('INSERT INTO parent_children (parent_user_id, student_id) VALUES (?, ?)').bind('u_parent1', 's1'));

  const pastDates = [offsetDate(today, -6), offsetDate(today, -4), offsetDate(today, -2), offsetDate(today, -1)];
  let attCounter = 1;
  for (const d of pastDates) {
    for (const [sid, bid] of enrollments) {
      const status = sid === 's2' && d === pastDates[1] ? 'absent' : 'present';
      stmts.push(
        db
          .prepare(
            `INSERT INTO attendance_records (id, batch_id, student_id, date, status, source, qr_session_id, distance_m, marked_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(`att_${attCounter++}`, bid, sid, d, status, 'qr', null, status === 'present' ? 24 : null, `${d}T09:10:00.000Z`)
      );
    }
  }

  const invoices = [
    ['inv1', 's2', 'b1', 'December Tuition Fee - MS Office', month, 2500, `${month}-10`, 'pending_verification', 'UPI', 'UTR635291048112', `${today}T08:15:00Z`, null, null, null, null],
    ['inv2', 's1', 'b3', 'December Tuition Fee - Python & MySQL', month, 4000, `${month}-20`, 'due', null, null, null, null, null, null, null],
    ['inv3', 's1', 'b4', 'November Tuition Fee - Data Analytics', offsetMonth(month, -1), 4500, `${offsetMonth(month, -1)}-10`, 'paid', 'UPI', 'UTR631094827110', `${offsetMonth(month, -1)}-08T11:20:00Z`, `${offsetMonth(month, -1)}-08T14:10:00Z`, 'Admin', 'RCPT-2026-1041', null],
  ];
  for (const inv of invoices) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO fee_invoices (
            id, student_id, batch_id, title, month, amount, due_date, status,
            payment_method, utr, paid_at, verified_at, verified_by, receipt_no, rejection_reason
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(...inv)
    );
  }

  stmts.push(
    db
      .prepare(
        `INSERT INTO fee_audit_logs (id, invoice_id, action, previous_status, new_status, actor_name, actor_role, utr, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind('aud1', 'inv1', 'submitted_upi', 'due', 'pending_verification', 'Lakshmi Sharma', 'parent', 'UTR635291048112', 'Submitted via UPI app', `${today}T08:15:00Z`)
  );

  const tests = [
    ['tst6', 'Weekly Test #6 - Python Control Flow', 'b3', 'Python', offsetDate(today, -21), 50, 'published', offsetDate(today, -20) + 'T17:00:00Z'],
    ['tst7', 'Weekly Test #7 - MySQL Queries & Joins', 'b3', 'MySQL', offsetDate(today, -14), 50, 'published', offsetDate(today, -13) + 'T17:00:00Z'],
    ['tst8', 'Weekly Test #8 - C-Language Pointers', 'b2', 'C-Language', offsetDate(today, -7), 50, 'published', offsetDate(today, -6) + 'T17:00:00Z'],
    ['tst9', 'Weekly Test #9', 'b3', 'Python', today, 50, 'draft', null],
  ];
  for (const t of tests) {
    stmts.push(
      db
        .prepare('INSERT INTO tests (id, title, batch_id, subject, test_date, max_marks, status, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(...t)
    );
  }

  const testMarksSeeds: Array<[string, string, string, number | null, number, string]> = [
    ['tm1', 'tst6', 's1', 42, 0, 'Strong logic'],
    ['tm2', 'tst7', 's1', 46, 0, 'Excellent SQL join syntax'],
    ['tm3', 'tst8', 's2', 45, 0, 'Clean code structure'],
    ['tm4', 'tst9', 's1', 48, 0, 'Consistent excellence'],
  ];
  for (const tm of testMarksSeeds) {
    stmts.push(
      db
        .prepare('INSERT INTO test_marks (id, test_id, student_id, marks, absent, remarks) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(...tm)
    );
  }

  stmts.push(
    db
      .prepare('INSERT INTO homework (id, batch_id, subject, title, description, due_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind('hw1', 'b3', 'Python', 'CSV Marks Parser Script', 'Write a Python script that reads student marks from a CSV file and computes averages.', offsetDate(today, 2), `${today}T09:00:00Z`)
  );
  stmts.push(
    db
      .prepare('INSERT INTO homework (id, batch_id, subject, title, description, due_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind('hw2', 'b1', 'MS Office', 'Excel VLOOKUP & Pivot Table Worksheet', 'Create a monthly sales workbook using VLOOKUP and Pivot Tables.', offsetDate(today, 3), `${today}T09:30:00Z`)
  );

  const notes = [
    ['nt1', 'b1', 'MS Office', 'MS Excel Formulas & Shortcuts', 'Essential VLOOKUP, SUMIFS, and Pivot Table workflows.', '=VLOOKUP(lookup_value, table_array, col_index, FALSE)', 'Cheat Sheet'],
    ['nt2', 'b2', 'C-Language', 'Pointers & Dynamic Memory in C', 'Pointer arithmetic and malloc/free patterns.', 'int *ptr = (int*) malloc(n * sizeof(int));', 'Guide'],
    ['nt3', 'b3', 'Python', 'Python Data Structures & Comprehensions', 'Lists, dicts, sets, and comprehensions.', 'squares = [x * x for x in range(1, 11)]', 'Guide'],
    ['nt4', 'b3', 'MySQL', 'MySQL Joins & GroupBy', 'INNER/LEFT JOIN and aggregate query examples.', 'SELECT name, COUNT(*) FROM attendance GROUP BY name;', 'Cheat Sheet'],
  ];
  for (const n of notes) {
    stmts.push(
      db
        .prepare('INSERT INTO study_notes (id, batch_id, course, title, summary, content, resource_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(...n, `${today}T08:00:00Z`)
    );
  }

  stmts.push(
    db
      .prepare('INSERT INTO notices (id, batch_id, title, body, priority, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind('no1', null, 'Institute Timing Reminder (Mon - Sat)', 'Regular sessions run Monday to Saturday, 9:00 AM to 7:00 PM. Campus closed on Sundays.', 'Normal', `${today}T08:00:00Z`)
  );

  const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  let slotIdx = 1;
  for (const day of weekdays) {
    stmts.push(db.prepare('INSERT INTO timetable_slots (id, batch_id, day_of_week, start_time, end_time, subject, room, teacher_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(`tt_${slotIdx++}`, 'b1', day, '09:00', '10:30', 'MS Office', 'Lab 1', 'Madhu Sir'));
    stmts.push(db.prepare('INSERT INTO timetable_slots (id, batch_id, day_of_week, start_time, end_time, subject, room, teacher_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(`tt_${slotIdx++}`, 'b2', day, '10:45', '12:15', 'C-Language', 'Lab 1', 'Madhu Sir'));
    stmts.push(db.prepare('INSERT INTO timetable_slots (id, batch_id, day_of_week, start_time, end_time, subject, room, teacher_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(`tt_${slotIdx++}`, 'b3', day, '14:00', '15:30', day === 'Friday' || day === 'Saturday' ? 'MySQL' : 'Python', 'Lab 2', 'Madhu Sir'));
    stmts.push(db.prepare('INSERT INTO timetable_slots (id, batch_id, day_of_week, start_time, end_time, subject, room, teacher_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(`tt_${slotIdx++}`, 'b4', day, '16:00', '17:30', 'NumPy / Pandas / Matplotlib', 'Lab 2', 'Madhu Sir'));
    stmts.push(db.prepare('INSERT INTO timetable_slots (id, batch_id, day_of_week, start_time, end_time, subject, room, teacher_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(`tt_${slotIdx++}`, 'b5', day, '17:45', '19:00', 'Power BI', 'Lab 1', 'Madhu Sir'));
  }

  stmts.push(db.prepare('INSERT INTO holidays (id, date, title, type) VALUES (?, ?, ?, ?)').bind('hol1', '2026-12-25', 'Christmas Day', 'Public Holiday'));
  stmts.push(db.prepare('INSERT INTO holidays (id, date, title, type) VALUES (?, ?, ?, ?)').bind('hol2', '2027-01-26', 'Republic Day', 'Public Holiday'));

  stmts.push(
    db
      .prepare('INSERT INTO alerts (id, student_id, category, title, message, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind('al1', 's1', 'fee', 'December Fee Due: Python & MySQL', `Invoice of Rs. 4,000 for December Tuition Fee - Python & MySQL is due on ${month}-20.`, 0, `${today}T08:00:00Z`)
  );

  stmts.push(
    db
      .prepare('INSERT INTO billing_invoices (id, plan_name, billing_cycle, amount, payment_method, transaction_ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind('bill1', 'Growth', 'monthly', 1499, 'UPI', 'PAY-LAASYA-202611', 'Paid', `${offsetDate(today, -30)}T12:00:00Z`)
  );

  await db.batch(stmts);
}
