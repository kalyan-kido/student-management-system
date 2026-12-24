'use strict';
// Attendance: faculty mark it, students see their percentage, the admin sees totals and a CSV export.
// One record per student, subject and date. Saving the same day again updates the record.
const crypto = require('crypto');

module.exports = function (app, deps) {
  const db = deps.db;
  const COLLEGE_NAME = deps.COLLEGE_NAME;
  const requireAdmin = deps.requireAdmin;
  const MIN_PERCENT = 75;
  const MAX_BACKDATE_DAYS = 30;

  function istToday() { return new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10); }
  function shiftDays(dateText, days) {
    const d = new Date(dateText + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
  function validDate(text) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text || ''))) return false;
    const d = new Date(text + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
  }
  function staffOf(req) { return (req.session && req.session.teacher) || null; }
  function studentOf(req) { return (req.session && req.session.student) || null; }

  function denied(req, res) {
    const t = staffOf(req);
    return res.status(403).render('accessDenied', {
      collegeName: COLLEGE_NAME,
      backUrl: t ? (t.role === 'admin_head' ? '/admin-home' : '/teacher-dashboard') : '/dashboard'
    });
  }
  function facultyOnly(req, res, next) {
    const t = staffOf(req);
    if (t && (t.role === 'teacher' || t.role === 'incharge')) return next();
    if (!t && !studentOf(req)) return res.redirect('/teacher-login');
    return denied(req, res);
  }
  function studentOnly(req, res, next) {
    if (studentOf(req)) return next();
    if (!staffOf(req)) return res.redirect('/login');
    return denied(req, res);
  }

  function csrfToken(req) {
    if (!req.session.attendanceCsrf) req.session.attendanceCsrf = crypto.randomBytes(24).toString('hex');
    return req.session.attendanceCsrf;
  }
  function csrfOk(req) {
    const sent = String((req.body && req.body._csrf) || '');
    const real = String(req.session.attendanceCsrf || '');
    if (!sent || sent.length !== real.length) return false;
    return crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(real));
  }

  function assignmentsFor(teacherId) {
    return db.prepare(
      'SELECT ss.section_id, ss.subject_id, sec.branch_code, sec.year, sec.section_name, sub.name AS subject_name ' +
      'FROM section_subjects ss JOIN sections sec ON sec.id = ss.section_id JOIN subjects sub ON sub.id = ss.subject_id ' +
      'WHERE ss.teacher_id = ? ORDER BY sec.branch_code, sec.year, sec.section_name, sub.name'
    ).all(teacherId);
  }
  function parseClass(text) {
    const m = /^(\d{1,9}):(\d{1,9})$/.exec(String(text || ''));
    return m ? { sectionId: Number(m[1]), subjectId: Number(m[2]) } : null;
  }
  function findAssigned(list, cls) {
    if (!cls) return null;
    return list.find(function (a) { return a.section_id === cls.sectionId && a.subject_id === cls.subjectId; }) || null;
  }
  function labelOf(a) { return a.branch_code + ', year ' + a.year + ', section ' + a.section_name + ' - ' + a.subject_name; }

  function describe(held, present) {
    const p = MIN_PERCENT / 100;
    const pct = held ? present / held * 100 : 0;
    const ok = pct >= MIN_PERCENT;
    return {
      held: held, present: present, pct: pct, ok: ok,
      need: ok ? 0 : Math.max(0, Math.ceil((p * held - present) / (1 - p) - 1e-9)),
      canMiss: ok ? Math.max(0, Math.floor(present / p - held + 1e-9)) : 0
    };
  }

  function rosterFor(chosen, date) {
    return db.prepare(
      "SELECT st.university_id, st.name, " +
      "(SELECT status FROM attendance a WHERE a.student_id = st.university_id AND a.section_id = ? AND a.subject_id = ? AND a.date = ?) AS day_status, " +
      "(SELECT COUNT(*) FROM attendance a WHERE a.student_id = st.university_id AND a.subject_id = ?) AS held, " +
      "(SELECT COUNT(*) FROM attendance a WHERE a.student_id = st.university_id AND a.subject_id = ? AND a.status = 'present') AS present " +
      "FROM students st WHERE st.section_id = ? AND COALESCE(st.status, 'active') = 'active' ORDER BY st.university_id"
    ).all(chosen.section_id, chosen.subject_id, date, chosen.subject_id, chosen.subject_id, chosen.section_id).map(function (r) {
      const held = Number(r.held);
      const present = Number(r.present);
      return { id: r.university_id, name: r.name, status: r.day_status || '', held: held, present: present, pct: held ? present / held * 100 : null };
    });
  }

  // ---------- Faculty ----------
  app.get('/teacher/attendance', facultyOnly, function (req, res) {
    const t = staffOf(req);
    const today = istToday();
    const data = {
      layout: 'plain', mode: 'faculty', active: 'attendance', admin: null, collegeName: COLLEGE_NAME,
      pageTitle: 'Mark attendance', pageSub: 'Choose a class and a date, then mark each student present or absent.',
      backUrl: '/teacher-dashboard', backLabel: 'Back to my dashboard',
      assigned: assignmentsFor(t.id), today: today, minDate: shiftDays(today, -MAX_BACKDATE_DAYS),
      selected: '', date: today, roster: null, classLabel: '', csrf: csrfToken(req), notice: '', error: ''
    };
    const n = parseInt(req.query.saved, 10);
    if (Number.isInteger(n) && n >= 0 && n < 1000) data.notice = 'Attendance saved for ' + n + ' student' + (n === 1 ? '' : 's') + '.';
    if (req.query.class) {
      const chosen = findAssigned(data.assigned, parseClass(req.query.class));
      if (!chosen) return denied(req, res);
      const date = String(req.query.date || today);
      data.selected = chosen.section_id + ':' + chosen.subject_id;
      if (!validDate(date) || date > today || date < data.minDate) {
        data.error = 'Choose today or a date within the last ' + MAX_BACKDATE_DAYS + ' days.';
      } else {
        data.date = date;
        data.classLabel = labelOf(chosen);
        data.roster = rosterFor(chosen, date);
      }
    }
    res.render('attendance', data);
  });

  app.post('/teacher/attendance', facultyOnly, function (req, res) {
    const t = staffOf(req);
    if (!csrfOk(req)) return res.status(403).type('text/plain').send('Your form expired. Go back, reload the page and try again.');
    const chosen = findAssigned(assignmentsFor(t.id), parseClass(req.body.class));
    if (!chosen) return denied(req, res);
    const today = istToday();
    const date = String(req.body.date || '');
    if (!validDate(date) || date > today || date < shiftDays(today, -MAX_BACKDATE_DAYS)) {
      return res.status(400).type('text/plain').send('Invalid date. Choose today or a date within the last ' + MAX_BACKDATE_DAYS + ' days.');
    }
    const roster = db.prepare("SELECT university_id FROM students WHERE section_id = ? AND COALESCE(status, 'active') = 'active'").all(chosen.section_id);
    const save = db.prepare(
      "INSERT INTO attendance (student_id, section_id, subject_id, teacher_id, date, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now')) " +
      "ON CONFLICT(student_id, section_id, subject_id, date) DO UPDATE SET status = excluded.status, teacher_id = excluded.teacher_id, updated_at = datetime('now')"
    );
    let saved = 0;
    db.transaction(function () {
      roster.forEach(function (r) {
        const v = String(req.body['st_' + r.university_id] || '');
        if (v === 'present' || v === 'absent') { save.run(r.university_id, chosen.section_id, chosen.subject_id, t.id, date, v); saved++; }
      });
    })();
    try {
      if (typeof req.logActivity === 'function') req.logActivity('attendance_saved', 'section', String(chosen.section_id), 'subject ' + chosen.subject_id + ', date ' + date + ', ' + saved + ' students');
    } catch (e) { /* logging is best effort */ }
    res.redirect('/teacher/attendance?class=' + chosen.section_id + ':' + chosen.subject_id + '&date=' + date + '&saved=' + saved);
  });

  // ---------- Student ----------
  app.get('/attendance', studentOnly, function (req, res) {
    const sid = studentOf(req).universityId;
    const rows = db.prepare(
      "SELECT sub.name AS subject_name, COUNT(*) AS held, SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present " +
      "FROM attendance a JOIN subjects sub ON sub.id = a.subject_id WHERE a.student_id = ? GROUP BY a.subject_id, sub.name ORDER BY sub.name"
    ).all(sid).map(function (r) {
      return Object.assign({ subject_name: r.subject_name }, describe(Number(r.held), Number(r.present)));
    });
    const held = rows.reduce(function (a, r) { return a + r.held; }, 0);
    const present = rows.reduce(function (a, r) { return a + r.present; }, 0);
    const recent = db.prepare(
      "SELECT a.date, sub.name AS subject_name, a.status FROM attendance a JOIN subjects sub ON sub.id = a.subject_id " +
      "WHERE a.student_id = ? ORDER BY a.date DESC, a.id DESC LIMIT 12"
    ).all(sid);
    res.render('attendance', {
      layout: 'plain', mode: 'student', active: 'attendance', admin: null, collegeName: COLLEGE_NAME,
      pageTitle: 'My attendance', pageSub: 'Your attendance by subject, and what it takes to stay at ' + MIN_PERCENT + '% or above.',
      backUrl: '/dashboard', backLabel: 'Back to my dashboard', notice: '', error: '',
      rows: rows, overall: describe(held, present), recent: recent, min: MIN_PERCENT
    });
  });

  // ---------- Admin ----------
  app.get('/admin/attendance', requireAdmin, function (req, res) {
    const today = istToday();
    let dayPresent = 0;
    let dayAbsent = 0;
    db.prepare('SELECT status, COUNT(*) AS c FROM attendance WHERE date = ? GROUP BY status').all(today).forEach(function (r) {
      if (r.status === 'present') dayPresent = r.c; else dayAbsent = r.c;
    });
    const total = db.prepare("SELECT COUNT(*) AS held, COALESCE(SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END), 0) AS present FROM attendance").get();
    const low = db.prepare(
      "SELECT COUNT(*) AS c FROM (SELECT student_id FROM attendance GROUP BY student_id HAVING SUM(CASE WHEN status = 'present' THEN 1.0 ELSE 0 END) / COUNT(*) < ?)"
    ).get(MIN_PERCENT / 100).c;
    const sections = db.prepare(
      "SELECT sec.branch_code, sec.year, sec.section_name, COUNT(*) AS held, SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present " +
      "FROM attendance a JOIN sections sec ON sec.id = a.section_id GROUP BY sec.id ORDER BY sec.branch_code, sec.year, sec.section_name"
    ).all().map(function (r) {
      const held = Number(r.held);
      const present = Number(r.present);
      return { branch: r.branch_code, year: r.year, section: r.section_name, held: held, present: present, pct: held ? present / held * 100 : 0 };
    });
    res.render('attendance', {
      layout: 'admin', mode: 'admin', active: 'attendance', admin: staffOf(req), collegeName: COLLEGE_NAME,
      pageTitle: 'Attendance', pageSub: 'Totals across the college and a downloadable summary.',
      backUrl: '/admin-home', backLabel: 'Back to the command center', notice: '', error: '',
      today: today, dayPresent: dayPresent, dayAbsent: dayAbsent,
      overall: describe(Number(total.held), Number(total.present)), low: low, sections: sections, min: MIN_PERCENT
    });
  });

  function csvCell(value) {
    let s = String(value === null || value === undefined ? '' : value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  app.get('/admin/attendance.csv', requireAdmin, function (req, res) {
    const rows = db.prepare(
      "SELECT st.university_id, st.name, sec.branch_code, sec.year, sec.section_name, COUNT(*) AS held, " +
      "SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present " +
      "FROM attendance a JOIN students st ON st.university_id = a.student_id LEFT JOIN sections sec ON sec.id = st.section_id " +
      "GROUP BY st.university_id ORDER BY sec.branch_code, sec.year, sec.section_name, st.university_id"
    ).all();
    const lines = [['University ID', 'Name', 'Branch', 'Year', 'Section', 'Classes held', 'Present', 'Percentage'].map(csvCell).join(',')];
    rows.forEach(function (r) {
      const held = Number(r.held);
      const present = Number(r.present);
      lines.push([r.university_id, r.name, r.branch_code, r.year, r.section_name, held, present, (held ? present / held * 100 : 0).toFixed(1)].map(csvCell).join(','));
    });
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="attendance-summary.csv"');
    res.set('Cache-Control', 'no-store');
    res.send('\uFEFF' + lines.join('\r\n'));
  });
};