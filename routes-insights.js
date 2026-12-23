'use strict';
// Student marks insights: average per semester, a straight-line forecast, and the grade bands.
// Read-only. The target calculator runs in the browser and stores nothing.
const calculateGrade = require('./gradeHelper');

module.exports = function (app, deps) {
  const db = deps.db;
  const COLLEGE_NAME = deps.COLLEGE_NAME;

  // Learn the grade bands from the college's own grade function, so the two can never disagree.
  function gradeBands() {
    const bands = [];
    let last = null;
    for (let p = 0; p <= 100; p++) {
      const g = calculateGrade(p, 100);
      if (g !== last) { bands.push({ grade: g, min: p }); last = g; }
    }
    return bands.filter(function (b) { return b.min > 0; }).reverse();
  }

  function semesterAverages(rows) {
    const bySem = new Map();
    rows.forEach(function (r) {
      const max = Number(r.max_score);
      const got = Number(r.score);
      if (!(max > 0) || !Number.isFinite(got)) return;
      const key = Number(r.semester);
      const e = bySem.get(key) || { sem: key, got: 0, max: 0, subjects: 0 };
      e.got += got; e.max += max; e.subjects += 1;
      bySem.set(key, e);
    });
    return Array.from(bySem.values()).sort(function (a, b) { return a.sem - b.sem; }).map(function (e) {
      const pct = e.got / e.max * 100;
      return { sem: e.sem, subjects: e.subjects, pct: pct, grade: calculateGrade(pct, 100) };
    });
  }

  // Ordinary least squares line through (semester, average). Needs two or more semesters.
  function forecastNext(rows) {
    const n = rows.length;
    if (n < 2) return null;
    const mx = rows.reduce(function (a, r) { return a + r.sem; }, 0) / n;
    const my = rows.reduce(function (a, r) { return a + r.pct; }, 0) / n;
    let sxx = 0;
    let sxy = 0;
    rows.forEach(function (r) { sxx += (r.sem - mx) * (r.sem - mx); sxy += (r.sem - mx) * (r.pct - my); });
    if (sxx === 0) return null;
    const slope = sxy / sxx;
    const nextSem = rows[n - 1].sem + 1;
    const pct = Math.max(0, Math.min(100, my - slope * mx + slope * nextSem));
    return { pct: pct, slope: slope, nextSem: nextSem, n: n, grade: calculateGrade(pct, 100) };
  }

  app.get('/insights', function (req, res) {
    const student = req.session && req.session.student;
    const staff = req.session && req.session.teacher;
    if (!student) {
      if (staff) {
        return res.status(403).render('accessDenied', {
          collegeName: COLLEGE_NAME,
          backUrl: staff.role === 'admin_head' ? '/admin-home' : '/teacher-dashboard'
        });
      }
      return res.redirect('/login');
    }
    const marks = db.prepare('SELECT semester, score, max_score FROM marks WHERE student_id = ? ORDER BY semester').all(student.universityId);
    const rows = semesterAverages(marks);
    res.render('insights', {
      collegeName: COLLEGE_NAME,
      studentName: student.name || 'Student',
      rows: rows,
      forecast: forecastNext(rows),
      bands: gradeBands()
    });
  });
};