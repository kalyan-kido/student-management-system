'use strict';
// Risk insights for staff: the admin sees every student, an in-charge sees only their own sections.
// Read-only. Students are scored only when they have enough marks and attendance records.
const risk = require('./lib/risk');

module.exports = function (app, deps) {
  const db = deps.db;
  const COLLEGE_NAME = deps.COLLEGE_NAME;
  const MAX_ROWS = 300;

  function staffOf(req) { return (req.session && req.session.teacher) || null; }

  function denied(req, res) {
    const t = staffOf(req);
    return res.status(403).render('accessDenied', {
      collegeName: COLLEGE_NAME,
      backUrl: t ? (t.role === 'admin_head' ? '/admin-home' : '/teacher-dashboard') : '/dashboard'
    });
  }
  function allow(req, res, next) {
    const t = staffOf(req);
    if (t && (t.role === 'admin_head' || t.role === 'incharge')) return next();
    if (!t && !(req.session && req.session.student)) return res.redirect('/teacher-login');
    return denied(req, res);
  }

  app.get('/risk', allow, function (req, res) {
    const t = staffOf(req);
    const isAdmin = t.role === 'admin_head';
    const scopeSql = isAdmin ? '' : ' AND sec.incharge_id = ?';
    const params = isAdmin ? [] : [t.id];
    const active = " WHERE COALESCE(st.status, 'active') = 'active'";

    const people = db.prepare(
      'SELECT st.university_id AS id, st.name, sec.branch_code, sec.year, sec.section_name ' +
      'FROM students st JOIN sections sec ON sec.id = st.section_id' + active + scopeSql +
      ' ORDER BY sec.branch_code, sec.year, sec.section_name, st.university_id'
    ).all(...params);

    const marksBy = new Map();
    db.prepare(
      'SELECT m.student_id, m.semester, m.score, m.max_score FROM marks m ' +
      'JOIN students st ON st.university_id = m.student_id JOIN sections sec ON sec.id = st.section_id' + active + scopeSql
    ).all(...params).forEach(function (r) {
      const list = marksBy.get(r.student_id) || [];
      list.push(r);
      marksBy.set(r.student_id, list);
    });

    const attendanceBy = new Map();
    db.prepare(
      "SELECT a.student_id, COUNT(*) AS held, SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present FROM attendance a " +
      'JOIN students st ON st.university_id = a.student_id JOIN sections sec ON sec.id = st.section_id' + active + scopeSql +
      ' GROUP BY a.student_id'
    ).all(...params).forEach(function (r) { attendanceBy.set(r.student_id, r); });

    const scored = [];
    const unscored = [];
    people.forEach(function (p) {
      const made = risk.featuresFromRecords(marksBy.get(p.id) || [], attendanceBy.get(p.id) || null);
      const base = { id: p.id, name: p.name, branch: p.branch_code, year: p.year, section: p.section_name };
      if (!made.ok) { unscored.push(Object.assign(base, { why: made.missing.join('; ') })); return; }
      const out = risk.scoreFeatures(made.features);
      if (!out) { unscored.push(Object.assign(base, { why: 'The risk model is not available.' })); return; }
      scored.push(Object.assign(base, {
        avg: made.features.avg_marks_pct, trend: made.features.marks_trend_pp, trendKnown: made.trendKnown,
        att: made.features.attendance_pct, failed: made.features.failed_subjects,
        p: out.probability, level: out.level, reasons: out.reasons
      }));
    });
    scored.sort(function (a, b) { return b.p - a.p; });

    const counts = { high: 0, medium: 0, low: 0 };
    scored.forEach(function (r) { counts[r.level.toLowerCase()]++; });

    res.render('risk', {
      layout: isAdmin ? 'admin' : 'plain', active: 'risk', admin: isAdmin ? t : null, collegeName: COLLEGE_NAME,
      pageTitle: 'Student risk insights',
      pageSub: isAdmin ? 'Students across the college who may need support.' : 'Students in your sections who may need support.',
      backUrl: isAdmin ? '/admin-home' : '/modules', backLabel: isAdmin ? 'Back to the command center' : 'Back to more modules',
      ready: risk.ready(), info: risk.info(),
      scored: scored.slice(0, MAX_ROWS), hidden: Math.max(0, scored.length - MAX_ROWS),
      unscored: unscored.slice(0, 200), unscoredTotal: unscored.length, counts: counts, total: people.length,
      passPercent: risk.PASS_PERCENT, minMarks: risk.MIN_MARK_RECORDS, minClasses: risk.MIN_CLASSES
    });
  });
};