// Admin command center at /admin-home.
// Connected in server.js with:
//   require('./adminHome')(app, { db, COLLEGE_NAME, requireAdmin: (req, res, next) => requireAdmin(req, res, next), parseId: require('./idParser') });
module.exports = function (app, deps) {
  const { db, COLLEGE_NAME, requireAdmin, parseId } = deps;

  app.get('/admin', requireAdmin, (req, res) => res.redirect('/admin-home'));

  app.get('/admin-home', requireAdmin, (req, res) => {
    const one = (sql, ...args) => db.prepare(sql).get(...args);
    const many = (sql, ...args) => db.prepare(sql).all(...args);

    const counts = {
      students: one('SELECT COUNT(*) AS c FROM students').c,
      teachers: one("SELECT COUNT(*) AS c FROM teachers WHERE role != 'admin_head'").c,
      branches: one('SELECT COUNT(*) AS c FROM branches').c,
      sections: one('SELECT COUNT(*) AS c FROM sections').c,
      sectionsInUse: one('SELECT COUNT(DISTINCT section_id) AS c FROM students WHERE section_id IS NOT NULL').c,
      subjects: one('SELECT COUNT(*) AS c FROM subjects').c,
      marks: one('SELECT COUNT(*) AS c FROM marks').c
    };

    const fees = one(`
      SELECT COUNT(*) AS records,
             COALESCE(SUM(amount), 0) AS expected,
             COALESCE(SUM(paid), 0) AS paid
      FROM fees
    `);
    fees.pending = Math.max(0, (fees.expected || 0) - (fees.paid || 0));
    fees.collectedPct = fees.expected > 0 ? Math.round((fees.paid / fees.expected) * 100) : 0;

    const pendingResets = (() => {
      try { return one("SELECT COUNT(*) AS c FROM password_requests WHERE status = 'open'").c; }
      catch (e) { return 0; }
    })();

    const recentActivity = (() => {
      try { return many('SELECT * FROM activity_log ORDER BY id DESC LIMIT 6'); }
      catch (e) { return []; }
    })();

    const recentNotifications = (() => {
      try {
        return many(`
          SELECT id, title, message, type, link, is_read, created_at
          FROM user_notifications
          WHERE recipient_role = 'admin_head' AND recipient_id = ?
          ORDER BY id DESC LIMIT 5
        `, String(req.session.teacher.id));
      } catch (e) { return []; }
    })();

    const students = many(`
      SELECT s.university_id, s.name, s.branch_code, s.student_phone, s.parent_phone,
             s.joining_year, s.section_id,
             sec.year AS section_year, sec.section_name
      FROM students s
      LEFT JOIN sections sec ON s.section_id = sec.id
    `);

    const branchNames = {};
    many('SELECT code, name FROM branches').forEach(b => { branchNames[b.code] = b.name; });

    const strength = {};
    const yearMismatch = [];
    const noPhone = [];
    let completeProfiles = 0;

    students.forEach(s => {
      const bname = branchNames[s.branch_code] || 'No branch set';
      if (!strength[bname]) strength[bname] = { 1: 0, 2: 0, 3: 0, 4: 0, other: 0, total: 0 };

      let info = null;
      try { info = parseId(s.university_id); } catch (e) { info = null; }
      const y = info && info.studyYear ? info.studyYear : null;

      strength[bname][y || 'other']++;
      strength[bname].total++;

      const hasContact = !!(s.student_phone || s.parent_phone);
      if (!hasContact) noPhone.push({ id: s.university_id, name: s.name });
      if (hasContact && s.section_id) completeProfiles++;

      if (y && s.section_year && y !== s.section_year) {
        yearMismatch.push({ id: s.university_id, name: s.name, calculated: y, assigned: s.section_year, section: s.section_name });
      }
    });

    const waiting = students.filter(s => !s.section_id).length;

    const completeness = {
      total: counts.students,
      complete: completeProfiles,
      missingContact: noPhone.length,
      unassigned: waiting,
      pct: counts.students ? Math.round((completeProfiles / counts.students) * 100) : 0
    };

    const branchStats = many(`
      SELECT b.code, b.name, b.roll_code,
             (SELECT COUNT(*) FROM students s WHERE s.branch_code = b.code) AS students,
             (SELECT COUNT(DISTINCT s.section_id) FROM students s
               WHERE s.branch_code = b.code AND s.section_id IS NOT NULL) AS sections_in_use
      FROM branches b
      ORDER BY students DESC, b.name
    `);

    const noIncharge = many(`
      SELECT b.name AS branch_name, sec.year, sec.section_name, COUNT(s.university_id) AS student_count
      FROM sections sec
      JOIN branches b ON sec.branch_code = b.code
      JOIN students s ON s.section_id = sec.id
      WHERE sec.incharge_id IS NULL
      GROUP BY sec.id
      ORDER BY b.name, sec.year, sec.section_name
    `);

    const noTeacher = many(`
      SELECT name, year, semester FROM subjects
      WHERE id NOT IN (SELECT subject_id FROM section_subjects)
      ORDER BY year, semester, name
    `);

    const noRollCode = many(
      "SELECT code, name FROM branches WHERE roll_code IS NULL OR roll_code = ''"
    );

    const recentStudents = many(`
      SELECT s.university_id, s.name, s.branch_code, b.name AS branch_name,
             sec.year AS section_year, sec.section_name
      FROM students s
      LEFT JOIN branches b ON b.code = s.branch_code
      LEFT JOIN sections sec ON sec.id = s.section_id
      ORDER BY s.joining_year DESC, s.name
      LIMIT 5
    `);

    res.render('adminHome', {
      collegeName: COLLEGE_NAME,
      admin: req.session.teacher,
      pageTitle: 'Command center',
      pageSub: 'A single view of enrolment, records and everything that needs your attention.',
      active: 'home',
      counts: counts,
      fees: fees,
      pendingResets: pendingResets,
      recentActivity: recentActivity,
      recentNotifications: recentNotifications,
      strength: strength,
      branchStats: branchStats,
      completeness: completeness,
      waiting: waiting,
      noIncharge: noIncharge,
      noTeacher: noTeacher,
      yearMismatch: yearMismatch,
      noRollCode: noRollCode,
      noPhone: noPhone,
      recentStudents: recentStudents
    });
  });
};
