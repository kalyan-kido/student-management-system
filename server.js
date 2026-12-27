require('./mailer'); // reads the .env file first (mailer.js loads it when required)
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  console.error('SESSION_SECRET is missing. Add it to the .env file (or the hosting settings) and start again.');
  process.exit(1);
}
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcrypt');
const db = require('./db');
const parseUniversityId = require('./idParser');
const calculateGrade = require('./gradeHelper');
const rbac = require('./lib/rbac');
const activityLog = require('./lib/activity')(db);
const notify = require('./lib/notify')(db);

const app = express();
app.locals.parseId = require('./idParser');
const PORT = process.env.PORT || 3000;
const COLLEGE_NAME = 'Avanthi Institute of Engineering & Technology';

app.set('view engine', 'ejs');
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

if (process.env.NODE_ENV === 'production') { app.set('trust proxy', 1); }
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 8 * 60 * 60 * 1000
  }
}));

require('./selfServiceReset')(app, { db: db, bcrypt: bcrypt, COLLEGE_NAME: COLLEGE_NAME });

require('./passwordRoutes')(app, {
  db: db,
  bcrypt: bcrypt,
  COLLEGE_NAME: COLLEGE_NAME,
  requireAdmin: (req, res, next) => requireAdmin(req, res, next)
});

require('./forcePasswordChange')(app, db);

// ERP helpers available to all routes/views
app.use((req, res, next) => {
  req.actor = rbac.getActor(req);
  req.logActivity = (action, entityType, entityId, details) =>
    activityLog.log({ actor: req.actor, action, entityType, entityId, details });
  req.notify = notify.send;
  res.locals.actor = req.actor;
  res.locals.unreadNotifications = req.actor ? notify.unreadCount(req.actor.role, req.actor.id) : 0;
  next();
});

// Security alerts: emails the owner about login attempts and blocked access, and slows down repeated failed logins.
try { require('./lib/alerts')(app, { COLLEGE_NAME: COLLEGE_NAME }); } catch (e) { console.error('[alerts] failed to start:', e.message); }

require('./adminHome')(app, {
  db: db,
  COLLEGE_NAME: COLLEGE_NAME,
  requireAdmin: (req, res, next) => requireAdmin(req, res, next),
  parseId: require('./idParser')
});

require('./manage')(app, {
  db: db,
  COLLEGE_NAME: COLLEGE_NAME,
  requireAdmin: (req, res, next) => requireAdmin(req, res, next)
});

require('./routes-notifications')(app, { db, COLLEGE_NAME, notify, rbac });

require('./routes-insights')(app, { db: db, COLLEGE_NAME: COLLEGE_NAME });

require('./routes-attendance')(app, {
  db: db,
  COLLEGE_NAME: COLLEGE_NAME,
  requireAdmin: (req, res, next) => requireAdmin(req, res, next)
});

require('./routes-risk')(app, { db: db, COLLEGE_NAME: COLLEGE_NAME });

require('./routes-assistant')(app, { db: db, COLLEGE_NAME: COLLEGE_NAME });

require('./routes-preview')(app, {
  db: db,
  COLLEGE_NAME: COLLEGE_NAME,
  requireAdmin: (req, res, next) => requireAdmin(req, res, next)
});

// ---------- Landing page ----------
app.get('/', (req, res) => {
  res.render('landing', {
    collegeName: COLLEGE_NAME,
    currentYear: new Date().getFullYear()
  });
});

// ---------- Student login ----------
app.get('/login', (req, res) => {
  res.render('login', { collegeName: COLLEGE_NAME, error: null });
});

app.post('/login', async (req, res) => {
  const { email, password } = req.body;

  const student = db.prepare('SELECT * FROM students WHERE email = ?').get(email);

  if (!student) {
    // Check if this is actually a teacher/faculty email
    const teacher = db.prepare('SELECT id FROM teachers WHERE lower(email) = lower(?)').get(email);
    if (teacher) {
      return res.render('login', {
        collegeName: COLLEGE_NAME,
        error: 'This email belongs to a faculty member. Please use the Faculty Login to access the faculty portal.'
      });
    }
    return res.render('login', {
      collegeName: COLLEGE_NAME,
      error: 'Incorrect email or password.'
    });
  }

  const passwordMatches = await bcrypt.compare(password, student.password);

  if (!passwordMatches) {
    return res.render('login', {
      collegeName: COLLEGE_NAME,
      error: 'Incorrect email or password.'
    });
  }

  req.session.student = {
    universityId: student.university_id,
    name: student.name,
    role: student.role,
    sectionId: student.section_id
  };

  res.redirect('/dashboard');
});

app.get('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/');
  });
});

// ---------- Timetable ----------
app.get('/timetable', (req, res) => {
  if (!req.session.student) return res.redirect('/login');

  const timetable = db.prepare(`
    SELECT timetable.*, subjects.name AS subject_name, subjects.id AS subject_id, teachers.name AS teacher_name
    FROM timetable
    JOIN subjects ON timetable.subject_id = subjects.id
    JOIN teachers ON timetable.teacher_id = teachers.id
    WHERE timetable.section_id = ?
  `).all(req.session.student.sectionId || 1);

  res.render('timetable', {
    collegeName: COLLEGE_NAME,
    timetable: timetable
  });
});

app.get('/api/subject/:id/syllabus', (req, res) => {
  const syllabus = db.prepare('SELECT * FROM syllabus WHERE subject_id = ?').all(req.params.id);
  res.json(syllabus);
});

// ---------- Teacher login ----------
app.get('/teacher-login', (req, res) => {
  res.render('teacherLogin', { collegeName: COLLEGE_NAME, error: null });
});

app.get('/admin-login', (req, res) => {
  res.render('adminLogin', { collegeName: COLLEGE_NAME, error: null });
});

app.post(['/teacher-login', '/admin-login'], async (req, res) => {
  const door = req.path === '/admin-login' ? 'admin' : 'faculty';
  const loginView = door === 'admin' ? 'adminLogin' : 'teacherLogin';
  const { email, password } = req.body;

  const teacher = db.prepare('SELECT * FROM teachers WHERE email = ?').get(email);

  if (!teacher) {
    // Check if this is actually a student email
    const student = db.prepare('SELECT university_id FROM students WHERE lower(email) = lower(?)').get(email);
    if (student) {
      return res.render(loginView, {
        collegeName: COLLEGE_NAME,
        error: 'This email belongs to a student, not a faculty member. Please use the Student Login to access the student portal.'
      });
    }
    return res.render(loginView, {
      collegeName: COLLEGE_NAME,
      error: 'Incorrect email or password.'
    });
  }

  const passwordMatches = await bcrypt.compare(password, teacher.password);

  if (!passwordMatches) {
    return res.render(loginView, {
      collegeName: COLLEGE_NAME,
      error: 'Incorrect email or password.'
    });
  }

  if (door === 'admin' && teacher.role !== 'admin_head') {
    return res.render(loginView, { collegeName: COLLEGE_NAME, error: 'This login is for the administrator only. Faculty, please use the Faculty Login.' });
  }
  if (door === 'faculty' && teacher.role === 'admin_head') {
    return res.render(loginView, { collegeName: COLLEGE_NAME, error: 'Administrator, please use the Admin Login page.' });
  }
  req.session.teacher = {
    id: teacher.id,
    name: teacher.name,
    role: teacher.role
  };

  if (teacher.role === 'admin_head') {
    return res.redirect('/admin-home');
  }

  res.redirect('/teacher-dashboard');
});

app.get('/teacher-dashboard', (req, res) => {
  if (!req.session.teacher) {
    return res.redirect('/teacher-login');
  }

  const assignments = db.prepare(`
    SELECT sections.section_name, sections.year, branches.name AS branch_name,
           subjects.name AS subject_name, section_subjects.section_id, section_subjects.subject_id
    FROM section_subjects
    JOIN sections ON section_subjects.section_id = sections.id
    JOIN branches ON sections.branch_code = branches.code
    JOIN subjects ON section_subjects.subject_id = subjects.id
    WHERE section_subjects.teacher_id = ?
  `).all(req.session.teacher.id);

  res.render('teacherDashboard', {
    collegeName: COLLEGE_NAME,
    teacher: req.session.teacher,
    assignments: assignments
  });
});

app.get('/teacher-logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

// ---------- Marks ----------
app.get('/teacher/marks/:sectionId/:subjectId', (req, res) => {
  if (!req.session.teacher) return res.redirect('/teacher-login');

  const { sectionId, subjectId } = req.params;
  const teacherId = req.session.teacher.id;

  const section = db.prepare('SELECT * FROM sections WHERE id = ?').get(sectionId);
  const isAssigned = db.prepare('SELECT * FROM section_subjects WHERE section_id=? AND subject_id=? AND teacher_id=?').get(sectionId, subjectId, teacherId);
  const isInchargeHere = section && section.incharge_id === teacherId;

  if (!isAssigned && !isInchargeHere) {
    return res.status(403).send('<h1>Not authorized for this class.</h1><a href="/teacher-dashboard">Back</a>');
  }

  const subject = db.prepare('SELECT * FROM subjects WHERE id = ?').get(subjectId);
  if (!subject) return res.status(404).send('Subject not found.');
  const semester = Number(subject.semester) || 1;
  const students = db.prepare('SELECT university_id, name FROM students WHERE section_id = ?').all(sectionId);
  const existingMarks = db.prepare('SELECT student_id, score, max_score FROM marks WHERE subject_id = ? AND semester = ?').all(subjectId, semester);

  const marksMap = {};
  existingMarks.forEach(m => marksMap[m.student_id] = m);

  res.render('teacherMarks', {
    collegeName: COLLEGE_NAME,
    section, subject, students, marksMap, sectionId, subjectId, semester
  });
});

app.post('/teacher/marks/:sectionId/:subjectId', (req, res) => {
  if (!req.session.teacher) return res.redirect('/teacher-login');

  const { sectionId, subjectId } = req.params;
  const teacherId = req.session.teacher.id;
  const section = db.prepare('SELECT * FROM sections WHERE id = ?').get(sectionId);
  const isAssigned = db.prepare('SELECT * FROM section_subjects WHERE section_id=? AND subject_id=? AND teacher_id=?').get(sectionId, subjectId, teacherId);
  const isInchargeHere = section && section.incharge_id === teacherId;

  if (!isAssigned && !isInchargeHere) {
    return res.status(403).send('Not authorized.');
  }

  const subject = db.prepare('SELECT semester FROM subjects WHERE id = ?').get(subjectId);
  if (!subject) return res.status(404).send('Subject not found.');
  const semester = Number(subject.semester) || 1;

  const body = req.body;

  Object.keys(body).forEach(key => {
    if (!key.endsWith('_score')) return;
    const studentId = key.replace('_score', '');
    const score = body[key];
    const maxScore = body[studentId + '_max'] || 100;

    if (score === '') return;

    const grade = calculateGrade(parseFloat(score), parseFloat(maxScore));

    const existing = db.prepare('SELECT id FROM marks WHERE student_id=? AND subject_id=? AND semester=?').get(studentId, subjectId, semester);

    if (existing) {
      db.prepare('UPDATE marks SET score=?, max_score=?, grade=?, updated_by=? WHERE id=?').run(score, maxScore, grade, teacherId, existing.id);
    } else {
      db.prepare('INSERT INTO marks (student_id, subject_id, semester, score, max_score, grade, updated_by) VALUES (?,?,?,?,?,?,?)').run(studentId, subjectId, semester, score, maxScore, grade, teacherId);
    }
  });

  res.redirect(`/teacher/marks/${sectionId}/${subjectId}`);
});

// ---------- Admin ----------
function requireAdmin(req, res, next) {
  const staff = req.session && req.session.teacher;
  if (staff && staff.role === 'admin_head') return next();
  if (staff || (req.session && req.session.student)) {
    return res.status(403).render('accessDenied', { collegeName: COLLEGE_NAME, backUrl: staff ? '/teacher-dashboard' : '/dashboard' });
  }
  return res.redirect('/admin-login');
}

app.get('/admin-dashboard', requireAdmin, (req, res) => {
  const unassignedStudents = db.prepare(`
    SELECT university_id, name, email
    FROM students
    WHERE section_id IS NULL
  `).all();

  const allStudents = db.prepare(`
    SELECT university_id, name, email FROM students ORDER BY name
  `).all();

  const sections = db.prepare(`
    SELECT sections.id, sections.section_name, sections.year, sections.incharge_id,
           branches.name AS branch_name
    FROM sections
    JOIN branches ON sections.branch_code = branches.code
  `).all();

  const teachers = db.prepare(`
    SELECT id, name, role FROM teachers WHERE role != 'admin_head'
  `).all();

  const subjects = db.prepare(`
    SELECT id, name, branch_code, year FROM subjects
  `).all();

  const branches = db.prepare(`SELECT * FROM branches`).all();

  const currentAssignments = db.prepare(`
    SELECT section_subjects.id, sections.section_name, sections.year,
           subjects.name AS subject_name, teachers.name AS teacher_name
    FROM section_subjects
    JOIN sections ON section_subjects.section_id = sections.id
    JOIN subjects ON section_subjects.subject_id = subjects.id
    JOIN teachers ON section_subjects.teacher_id = teachers.id
  `).all();

  res.render('adminDashboard', {
    collegeName: COLLEGE_NAME,
    admin: req.session.teacher,
    unassignedStudents,
    allStudents,
    sections,
    teachers,
    subjects,
    branches,
    currentAssignments
  });
});

app.post('/admin/assign-section', requireAdmin, (req, res, next) => {
  const { universityId, year, sectionName } = req.body;
  if (!year || !sectionName) return next();

  const student = db.prepare('SELECT branch_code FROM students WHERE university_id = ?').get(universityId);
  if (!student || !student.branch_code) {
    return res.status(400).send('This student has no branch saved yet, so a section cannot be assigned.');
  }

  const section = db.prepare(
    'SELECT id FROM sections WHERE branch_code = ? AND year = ? AND section_name = ?'
  ).get(student.branch_code, year, sectionName);

  if (!section) {
    return res.status(400).send('Year ' + year + ', Section ' + sectionName + ' does not exist for this branch.');
  }

  db.prepare('UPDATE students SET section_id = ? WHERE university_id = ?').run(section.id, universityId);
  res.redirect('/admin-dashboard');
});
app.post('/admin/assign-section', requireAdmin, (req, res) => {
  const { universityId, sectionId } = req.body;
  db.prepare('UPDATE students SET section_id = ? WHERE university_id = ?')
    .run(sectionId, universityId);
  res.redirect('/admin-dashboard');
});

app.post('/admin/assign-teacher-subject', requireAdmin, (req, res) => {
  const { sectionId, subjectId, teacherId } = req.body;
  const already = db.prepare(
    'SELECT id FROM section_subjects WHERE section_id = ? AND subject_id = ? AND teacher_id = ?'
  ).get(sectionId, subjectId, teacherId);
  if (!already) {
    db.prepare(`
      INSERT INTO section_subjects (section_id, subject_id, teacher_id)
      VALUES (?, ?, ?)
    `).run(sectionId, subjectId, teacherId);
  }
  res.redirect('/admin-dashboard');
});

app.post('/admin/set-incharge', requireAdmin, (req, res) => {
  const { sectionId, teacherId } = req.body;
  db.prepare('UPDATE sections SET incharge_id = ? WHERE id = ?')
    .run(teacherId, sectionId);
  res.redirect('/admin-dashboard');
});

// ---------- Add Student (admin) ----------
app.get('/admin/add-student', requireAdmin, (req, res) => {
  res.render('adminAddStudent', {
    collegeName: COLLEGE_NAME,
    admin: req.session.teacher,
    error: null
  });
});

app.post('/admin/add-student', requireAdmin, async (req, res) => {
  const { email, password, name } = req.body;
  const universityId = (req.body.universityId || '').trim().toUpperCase();
  const parseId = require('./idParser');

  const showError = (message) => res.render('adminAddStudent', {
    collegeName: COLLEGE_NAME,
    admin: req.session.teacher,
    error: message
  });

  let info;
  try {
    info = parseId(universityId);
  } catch (err) {
    return showError(err.message);
  }

  if (info.admissionType === 'Unknown') {
    return showError('Roll number must have 1A (regular) or 5A (lateral) after the college code.');
  }

  const branch = db.prepare('SELECT code FROM branches WHERE roll_code = ? OR code = ?')
    .get(info.branchCode, info.branchCode);

  if (!branch) {
    return showError('Branch code ' + info.branchCode + ' is not set up yet. Add its roll code first.');
  }

  const existing = db.prepare('SELECT * FROM students WHERE email = ? OR university_id = ?')
    .get(email, universityId);

  if (existing) {
    return showError('A student with that email or university ID already exists.');
  }

  const hashed = await bcrypt.hash(password, 10);

  db.prepare(`
    INSERT INTO students (email, password, name, university_id, joining_year, college_code, admission_type, branch_code, roll_suffix)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(email, hashed, name, universityId, info.joiningYear, info.collegeCode, info.admissionType, branch.code, info.rollSuffix);

  res.redirect('/admin-dashboard');
});

// ---------- Edit Student (admin) ----------
app.get('/admin/edit-student/:universityId', requireAdmin, (req, res) => {
  const student = db.prepare('SELECT * FROM students WHERE university_id = ?')
    .get(req.params.universityId);
  if (!student) return res.redirect('/admin-dashboard');

  const branches = db.prepare('SELECT * FROM branches').all();
  const sections = db.prepare('SELECT * FROM sections').all();

  res.render('adminEditStudent', {
    collegeName: COLLEGE_NAME,
    admin: req.session.teacher,
    student,
    branches,
    sections
  });
});

app.post('/admin/edit-student/:universityId', requireAdmin, (req, res) => {
  const { name, address, parentPhone, studentPhone, year, sectionName } = req.body;
  const id = req.params.universityId;

  const student = db.prepare('SELECT branch_code, section_id FROM students WHERE university_id = ?').get(id);
  if (!student) return res.redirect('/admin-dashboard');

  if ((year && !sectionName) || (!year && sectionName)) {
    return res.status(400).send('Please choose both a year and a section.');
  }

  let sectionId = student.section_id;
  if (year && sectionName) {
    const section = db.prepare(
      'SELECT id FROM sections WHERE branch_code = ? AND year = ? AND section_name = ?'
    ).get(student.branch_code, year, sectionName);
    if (!section) {
      return res.status(400).send('Year ' + year + ', Section ' + sectionName + ' does not exist for this branch.');
    }
    sectionId = section.id;
  }

  db.prepare(`
    UPDATE students
    SET name = ?, address = ?, parent_phone = ?, student_phone = ?, section_id = ?
    WHERE university_id = ?
  `).run(name, address, parentPhone, studentPhone, sectionId, id);

  res.redirect('/admin-dashboard');
});

// ---------- Achievements (teacher side) ----------
app.get('/teacher/achievements', (req, res) => {
  if (!req.session.teacher) return res.redirect('/teacher-login');

  const students = db.prepare(`
    SELECT university_id, name FROM students ORDER BY name
  `).all();

  const achievements = db.prepare(`
    SELECT achievements.*, students.name AS student_name
    FROM achievements
    JOIN students ON achievements.student_id = students.university_id
    ORDER BY achievements.date_achieved DESC
  `).all();

  res.render('teacherAchievements', {
    collegeName: COLLEGE_NAME,
    teacher: req.session.teacher,
    students,
    achievements
  });
});

app.post('/teacher/achievements/add', (req, res) => {
  if (!req.session.teacher) return res.redirect('/teacher-login');

  const { studentId, title, description, dateAchieved } = req.body;

  db.prepare(`
    INSERT INTO achievements (student_id, title, description, date_achieved)
    VALUES (?, ?, ?, ?)
  `).run(studentId, title, description, dateAchieved);

  res.redirect('/teacher/achievements');
});

app.post('/teacher/achievements/delete/:id', (req, res) => {
  if (!req.session.teacher) return res.redirect('/teacher-login');

  db.prepare('DELETE FROM achievements WHERE id = ?').run(req.params.id);

  res.redirect('/teacher/achievements');
});

// ---------- Achievements (student side) ----------
app.get('/achievements', (req, res) => {
  if (!req.session.student) return res.redirect('/login');

  const achievements = db.prepare(`
    SELECT * FROM achievements WHERE student_id = ? ORDER BY date_achieved DESC
  `).all(req.session.student.universityId);

  res.render('achievements', {
    collegeName: COLLEGE_NAME,
    student: req.session.student,
    achievements
  });
});

// ---------- Add Teacher (admin) ----------
app.get('/admin/add-teacher', requireAdmin, (req, res) => {
  res.render('adminAddTeacher', {
    collegeName: COLLEGE_NAME,
    admin: req.session.teacher,
    error: null
  });
});

app.post('/admin/add-teacher', requireAdmin, async (req, res) => {
  const { name, email, password } = req.body;

  const existing = db.prepare('SELECT * FROM teachers WHERE email = ?').get(email);
  if (existing) {
    return res.render('adminAddTeacher', {
      collegeName: COLLEGE_NAME,
      admin: req.session.teacher,
      error: 'A teacher with that email already exists.'
    });
  }

  const hashed = await bcrypt.hash(password, 10);

  db.prepare(`
    INSERT INTO teachers (name, email, password, role)
    VALUES (?, ?, ?, 'teacher')
  `).run(name, email, hashed);

  res.redirect('/admin-dashboard');
});

// ---------- Add Subject (admin) ----------
app.post('/admin/add-subject', requireAdmin, (req, res) => {
  const { name, branchCode, year, semester } = req.body;

  db.prepare(`
    INSERT INTO subjects (name, branch_code, year, semester)
    VALUES (?, ?, ?, ?)
  `).run(name, branchCode, year, semester || 1);

  res.redirect('/admin-dashboard');
});

// ---------- Add Section (admin) ----------
app.post('/admin/add-section', requireAdmin, (req, res) => {
  const { sectionName, year, branchCode } = req.body;

  db.prepare(`
    INSERT INTO sections (section_name, year, branch_code)
    VALUES (?, ?, ?)
  `).run(sectionName, year, branchCode);

  res.redirect('/admin-dashboard');
});
// ---------- Add Branch (admin) ----------
app.post('/admin/add-branch', requireAdmin, (req, res) => {
  const { code, name } = req.body;

  db.prepare(`
    INSERT INTO branches (code, name)
    VALUES (?, ?)
  `).run(code, name);

  res.redirect('/admin-dashboard');
});
// ---------- Activities (teacher side) ----------
app.get('/teacher/activities', (req, res) => {
  if (!req.session.teacher) return res.redirect('/teacher-login');

  const sections = db.prepare(`
    SELECT sections.id, sections.section_name, sections.year, branches.name AS branch_name
    FROM sections
    JOIN branches ON sections.branch_code = branches.code
  `).all();

  const activities = db.prepare(`
    SELECT activities.*, sections.section_name, sections.year, branches.name AS branch_name
    FROM activities
    JOIN sections ON activities.section_id = sections.id
    JOIN branches ON sections.branch_code = branches.code
    ORDER BY activities.date DESC
  `).all();

  res.render('teacherActivities', {
    collegeName: COLLEGE_NAME,
    teacher: req.session.teacher,
    sections,
    activities
  });
});

app.post('/teacher/activities/add', (req, res) => {
  if (!req.session.teacher) return res.redirect('/teacher-login');

  const { sectionId, title, description, date } = req.body;

  db.prepare(`
    INSERT INTO activities (section_id, title, description, date)
    VALUES (?, ?, ?, ?)
  `).run(sectionId, title, description, date);

  res.redirect('/teacher/activities');
});

// ---------- Activities (student side) ----------
app.get('/activities', (req, res) => {
  if (!req.session.student) return res.redirect('/login');

  const activities = db.prepare(`
    SELECT * FROM activities WHERE section_id = ? ORDER BY date DESC
  `).all(req.session.student.sectionId);

  res.render('activities', {
    collegeName: COLLEGE_NAME,
    student: req.session.student,
    activities
  });
});

// ---------- Fees ----------
function feePages(error) {
  return {
    students: db.prepare('SELECT university_id, name FROM students ORDER BY name').all(),
    fees: db.prepare(`
      SELECT fees.*, students.name AS student_name
      FROM fees
      JOIN students ON fees.student_id = students.university_id
      ORDER BY fees.id DESC
    `).all(),
    error: error
  };
}

app.get('/fees', (req, res) => {
  if (!req.session.student) return res.redirect('/login');

  const fees = db.prepare(`
    SELECT id, title, amount, paid, due_date
    FROM fees
    WHERE student_id = ?
    ORDER BY due_date IS NULL, due_date, id
  `).all(req.session.student.universityId);

  res.render('fees', {
    collegeName: COLLEGE_NAME,
    student: req.session.student,
    fees: fees
  });
});

app.get('/admin/fees', requireAdmin, (req, res) => {
  res.render('adminFees', Object.assign({
    collegeName: COLLEGE_NAME,
    admin: req.session.teacher
  }, feePages(null)));
});

app.post('/admin/fees', requireAdmin, (req, res) => {
  const studentId = String(req.body.studentId || '').trim();
  const title = String(req.body.title || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const amount = Number(req.body.amount);
  const paid = req.body.paid === '' || req.body.paid === undefined ? 0 : Number(req.body.paid);
  const dueDate = req.body.dueDate || null;

  const fail = (message) => res.render('adminFees', Object.assign({
    collegeName: COLLEGE_NAME,
    admin: req.session.teacher
  }, feePages(message)));

  if (!db.prepare('SELECT university_id FROM students WHERE university_id = ?').get(studentId)) {
    return fail('Choose a student.');
  }
  if (!title) return fail('Enter what this payment is for.');
  if (!Number.isFinite(amount) || amount < 0) return fail('The amount must be zero or more.');
  if (!Number.isFinite(paid) || paid < 0 || paid > amount) return fail('Paid must be between 0 and the amount due.');

  db.prepare(`
    INSERT INTO fees (student_id, title, amount, paid, due_date)
    VALUES (?, ?, ?, ?, ?)
  `).run(studentId, title, amount, paid, dueDate);

  res.redirect('/admin/fees');
});

app.post('/admin/fees/:id/delete', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM fees WHERE id = ?').run(req.params.id);
  res.redirect('/admin/fees');
});

app.get('/dashboard', (req, res) => {
  res.locals.parseId = require('./idParser');
  if (!req.session.student) {
    return res.redirect('/login');
  }

  const student = db.prepare(`
    SELECT students.*, branches.name AS branch_name,
           sections.section_name, sections.year AS section_year
    FROM students
    LEFT JOIN branches ON students.branch_code = branches.code
    LEFT JOIN sections ON students.section_id = sections.id
    WHERE students.university_id = ?
  `).get(req.session.student.universityId);

  if (!student) {
    return req.session.destroy(() => res.redirect('/login'));
  }

  const marks = db.prepare(`
    SELECT subjects.name AS subject_name, marks.semester, marks.score, marks.max_score, marks.grade
    FROM marks
    JOIN subjects ON marks.subject_id = subjects.id
    WHERE marks.student_id = ?
    ORDER BY marks.semester
  `).all(req.session.student.universityId);

  res.render('dashboard', {
    collegeName: COLLEGE_NAME,
    student: student,
    marks: marks
  });
});
// ---------- Start server ----------
// Create the base structure and the first admin on an empty database (does nothing if they already exist).
try { require('./lib/bootstrap')(db); } catch (e) { console.error('[bootstrap] failed:', e.message); }

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
