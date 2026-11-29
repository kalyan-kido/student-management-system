// Additive ERP schema extensions. Safe to run repeatedly.
// Preserves all existing data/tables; only creates missing tables and adds missing columns.
module.exports = function initErpSchema(db) {
  const hasTable = (name) =>
    !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const cols = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  const addCol = (table, col, def) => {
    if (!hasTable(table)) return;
    if (!cols(table).includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  };

  db.exec(`
    CREATE TABLE IF NOT EXISTS activity_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_role TEXT,
      actor_id TEXT,
      actor_name TEXT,
      action TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      details TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS user_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipient_role TEXT NOT NULL,
      recipient_id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT,
      type TEXT DEFAULT 'info',
      link TEXT,
      is_read INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id TEXT NOT NULL,
      section_id INTEGER NOT NULL,
      subject_id INTEGER,
      teacher_id INTEGER,
      date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('present','absent')),
      marked_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT,
      FOREIGN KEY (student_id) REFERENCES students(university_id),
      FOREIGN KEY (section_id) REFERENCES sections(id),
      FOREIGN KEY (subject_id) REFERENCES subjects(id),
      FOREIGN KEY (teacher_id) REFERENCES teachers(id),
      UNIQUE(student_id, section_id, subject_id, date)
    );

    CREATE TABLE IF NOT EXISTS fee_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fee_id INTEGER,
      student_id TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT DEFAULT 'Cash',
      status TEXT DEFAULT 'Paid',
      receipt_no TEXT,
      paid_at TEXT DEFAULT CURRENT_TIMESTAMP,
      recorded_by TEXT,
      notes TEXT,
      FOREIGN KEY (fee_id) REFERENCES fees(id),
      FOREIGN KEY (student_id) REFERENCES students(university_id)
    );

    CREATE TABLE IF NOT EXISTS fee_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fee_id INTEGER,
      action TEXT NOT NULL,
      actor_id TEXT,
      actor_role TEXT,
      old_value TEXT,
      new_value TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS academic_years (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL UNIQUE,
      start_date TEXT,
      end_date TEXT,
      is_active INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS classrooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      capacity INTEGER,
      location TEXT
    );

    CREATE TABLE IF NOT EXISTS examinations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT DEFAULT 'internal',
      academic_year TEXT,
      semester INTEGER,
      branch_code TEXT,
      year INTEGER,
      status TEXT DEFAULT 'draft',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Students - additive profile/status fields
  addCol('students', 'status', "TEXT DEFAULT 'active'");
  addCol('students', 'profile_photo', 'TEXT');
  addCol('students', 'guardian_name', 'TEXT');
  addCol('students', 'guardian_phone', 'TEXT');
  addCol('students', 'admission_date', 'TEXT');
  addCol('students', 'date_of_birth', 'TEXT');
  addCol('students', 'gender', 'TEXT');

  // Teachers
  addCol('teachers', 'status', "TEXT DEFAULT 'active'");
  addCol('teachers', 'profile_photo', 'TEXT');
  addCol('teachers', 'phone', 'TEXT');
  addCol('teachers', 'department', 'TEXT');

  // Sections / timetable enhancements
  addCol('sections', 'academic_year', 'TEXT');
  addCol('timetable', 'start_time', 'TEXT');
  addCol('timetable', 'end_time', 'TEXT');
  addCol('timetable', 'classroom', 'TEXT');
  addCol('timetable', 'academic_year', 'TEXT');

  // Marks/exams extensions
  addCol('marks', 'exam_id', 'INTEGER');
  addCol('marks', 'internal_marks', 'REAL');
  addCol('marks', 'external_marks', 'REAL');
  addCol('marks', 'total_marks', 'REAL');
  addCol('marks', 'status', "TEXT DEFAULT 'draft'");
  addCol('marks', 'published_at', 'TEXT');

  // Fees extensions
  addCol('fees', 'status', "TEXT DEFAULT 'Pending'");
  addCol('fees', 'payment_method', 'TEXT');
  addCol('fees', 'receipt_no', 'TEXT');
  addCol('fees', 'updated_at', 'TEXT');

  // Notifications legacy table extension (keep backward compat)
  addCol('notifications', 'recipient_role', 'TEXT');
  addCol('notifications', 'recipient_id', 'TEXT');
  addCol('notifications', 'is_read', 'INTEGER DEFAULT 0');
  addCol('notifications', 'type', "TEXT DEFAULT 'info'");
  addCol('notifications', 'link', 'TEXT');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_activity_log_created ON activity_log(created_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON user_notifications(recipient_role, recipient_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_attendance_lookup ON attendance(section_id, subject_id, date);
    CREATE INDEX IF NOT EXISTS idx_attendance_student ON attendance(student_id, date);
    CREATE INDEX IF NOT EXISTS idx_fee_payments_student ON fee_payments(student_id);
    CREATE INDEX IF NOT EXISTS idx_marks_student_subject ON marks(student_id, subject_id);
  `);
};
