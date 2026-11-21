// Admin "Manage" pages: edit and delete subjects, branches, sections and teachers.
// Connected in server.js with:
//   require('./manage')(app, { db, COLLEGE_NAME, requireAdmin: (req, res, next) => requireAdmin(req, res, next) });
module.exports = function (app, deps) {
  const { db, COLLEGE_NAME, requireAdmin } = deps;
  const TABS = ['subjects', 'branches', 'sections', 'teachers'];

  const clean = (v, max) => String(v === undefined || v === null ? '' : v).trim().replace(/\s+/g, ' ').slice(0, max);
  const count = (sql, ...args) => db.prepare(sql).get(...args).c;

  function done(req, res, tab, type, text) {
    req.session.flash = { type: type, text: text };
    res.redirect('/admin/manage?tab=' + tab);
  }

  app.get('/admin/manage', requireAdmin, (req, res) => {
    const tab = TABS.includes(req.query.tab) ? req.query.tab : 'subjects';
    const flash = req.session.flash || null;
    delete req.session.flash;

    const branches = db.prepare('SELECT code, name, roll_code FROM branches ORDER BY name').all();
    const data = {
      collegeName: COLLEGE_NAME, admin: req.session.teacher, tab: tab, flash: flash, branches: branches,
      subjects: [], branchRows: [], sectionRows: [], teachers: [],
      filter: { branch: '', year: '' }, hiddenSections: 0
    };

    if (tab === 'subjects') {
      data.subjects = db.prepare(`
        SELECT s.id, s.name, s.branch_code, s.year, s.semester, b.name AS branch_name,
               (SELECT COUNT(*) FROM marks m WHERE m.subject_id = s.id) AS marks_count,
               (SELECT COUNT(*) FROM section_subjects ss WHERE ss.subject_id = s.id) AS assign_count,
               (SELECT COUNT(*) FROM timetable t WHERE t.subject_id = s.id) AS slot_count
        FROM subjects s LEFT JOIN branches b ON s.branch_code = b.code
        ORDER BY s.year, s.semester, s.name
      `).all();
    }

    if (tab === 'branches') {
      data.branchRows = db.prepare(`
        SELECT b.code, b.name, b.roll_code,
               (SELECT COUNT(*) FROM students st WHERE st.branch_code = b.code) AS students,
               (SELECT COUNT(*) FROM subjects su WHERE su.branch_code = b.code) AS subjects,
               (SELECT COUNT(*) FROM sections se WHERE se.branch_code = b.code) AS sections
        FROM branches b ORDER BY b.name
      `).all();
    }

    if (tab === 'sections') {
      const branch = clean(req.query.branch, 20);
      const year = clean(req.query.year, 2);
      data.filter = { branch: branch, year: year };
      let rows = db.prepare(`
        SELECT sec.id, sec.branch_code, sec.year, sec.section_name, sec.incharge_id, b.name AS branch_name, t.name AS incharge_name,
               (SELECT COUNT(*) FROM students st WHERE st.section_id = sec.id) AS students,
               (SELECT COUNT(*) FROM section_subjects ss WHERE ss.section_id = sec.id) AS assigns
        FROM sections sec
        JOIN branches b ON sec.branch_code = b.code
        LEFT JOIN teachers t ON sec.incharge_id = t.id
        WHERE (? = '' OR sec.branch_code = ?) AND (? = '' OR sec.year = ?)
        ORDER BY b.name, sec.year, sec.section_name
      `).all(branch, branch, year, year);
      if (!branch && !year) {
        const total = rows.length;
        rows = rows.filter(r => r.students > 0 || r.assigns > 0 || r.incharge_id);
        data.hiddenSections = total - rows.length;
      }
      data.sectionRows = rows;
    }

    if (tab === 'teachers') {
      data.teachers = db.prepare(`
        SELECT t.id, t.name, t.email, t.role,
               (SELECT COUNT(*) FROM section_subjects ss WHERE ss.teacher_id = t.id) AS teaching,
               (SELECT COUNT(*) FROM sections s WHERE s.incharge_id = t.id) AS incharge_of,
               (SELECT COUNT(*) FROM marks m WHERE m.updated_by = t.id) AS marks_entered
        FROM teachers t
        ORDER BY CASE WHEN t.role = 'admin_head' THEN 0 ELSE 1 END, t.name
      `).all();
    }

    res.render('manage', data);
  });

  // ---------- Subjects ----------
  app.post('/admin/manage/subject/:id/edit', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const subject = db.prepare('SELECT id FROM subjects WHERE id = ?').get(id);
    if (!subject) return done(req, res, 'subjects', 'error', 'That subject no longer exists.');

    const name = clean(req.body.name, 100);
    const branchCode = clean(req.body.branchCode, 20);
    const year = Number(req.body.year);
    const semester = Number(req.body.semester);

    if (!name) return done(req, res, 'subjects', 'error', 'The subject name cannot be empty.');
    if (![1, 2, 3, 4].includes(year)) return done(req, res, 'subjects', 'error', 'Year must be 1 to 4.');
    if (![1, 2].includes(semester)) return done(req, res, 'subjects', 'error', 'Semester must be 1 or 2.');
    if (!db.prepare('SELECT code FROM branches WHERE code = ?').get(branchCode)) return done(req, res, 'subjects', 'error', 'Choose a valid branch.');

    const twin = db.prepare('SELECT id FROM subjects WHERE lower(name) = lower(?) AND branch_code = ? AND year = ? AND semester = ? AND id != ?')
      .get(name, branchCode, year, semester, id);
    if (twin) return done(req, res, 'subjects', 'error', 'Another subject with that name, branch, year and semester already exists.');

    db.prepare('UPDATE subjects SET name = ?, branch_code = ?, year = ?, semester = ? WHERE id = ?').run(name, branchCode, year, semester, id);
    done(req, res, 'subjects', 'ok', 'Subject updated: ' + name + '.');
  });

  app.post('/admin/manage/subject/:id/delete', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const subject = db.prepare('SELECT id, name FROM subjects WHERE id = ?').get(id);
    if (!subject) return done(req, res, 'subjects', 'error', 'That subject no longer exists.');

    const marks = count('SELECT COUNT(*) AS c FROM marks WHERE subject_id = ?', id);
    if (marks > 0) {
      return done(req, res, 'subjects', 'error', 'Cannot delete ' + subject.name + ': it has ' + marks + ' marks record' + (marks === 1 ? '' : 's') + '. Marks are never deleted automatically.');
    }

    db.transaction(() => {
      db.prepare('DELETE FROM section_subjects WHERE subject_id = ?').run(id);
      db.prepare('UPDATE timetable SET subject_id = NULL, teacher_id = NULL WHERE subject_id = ?').run(id);
      db.prepare('DELETE FROM syllabus WHERE subject_id = ?').run(id);
      db.prepare('DELETE FROM course_materials WHERE subject_id = ?').run(id);
      db.prepare('DELETE FROM subjects WHERE id = ?').run(id);
    })();
    done(req, res, 'subjects', 'ok', 'Subject deleted: ' + subject.name + '.');
  });

  // ---------- Branches ----------
  app.post('/admin/manage/branch/:code/edit', requireAdmin, (req, res) => {
    const code = clean(req.params.code, 20);
    const branch = db.prepare('SELECT code FROM branches WHERE code = ?').get(code);
    if (!branch) return done(req, res, 'branches', 'error', 'That branch no longer exists.');

    const name = clean(req.body.name, 100);
    const rollCode = clean(req.body.rollCode, 2);
    if (!name) return done(req, res, 'branches', 'error', 'The branch name cannot be empty.');
    if (rollCode && !/^\d{2}$/.test(rollCode)) return done(req, res, 'branches', 'error', 'The roll code must be exactly 2 digits, like 05. Leave it empty to clear it.');

    if (rollCode) {
      const taken = db.prepare('SELECT name FROM branches WHERE roll_code = ? AND code != ?').get(rollCode, code);
      if (taken) return done(req, res, 'branches', 'error', 'Roll code ' + rollCode + ' is already used by ' + taken.name + '.');
    }

    db.prepare('UPDATE branches SET name = ?, roll_code = ? WHERE code = ?').run(name, rollCode || null, code);
    done(req, res, 'branches', 'ok', 'Branch updated: ' + name + (rollCode ? ' (roll code ' + rollCode + ')' : ' (no roll code)') + '.');
  });

  app.post('/admin/manage/branch/:code/delete', requireAdmin, (req, res) => {
    const code = clean(req.params.code, 20);
    const branch = db.prepare('SELECT code, name FROM branches WHERE code = ?').get(code);
    if (!branch) return done(req, res, 'branches', 'error', 'That branch no longer exists.');

    const students = count('SELECT COUNT(*) AS c FROM students WHERE branch_code = ?', code);
    const subjects = count('SELECT COUNT(*) AS c FROM subjects WHERE branch_code = ?', code);
    const busy = count(`
      SELECT COUNT(*) AS c FROM sections sec WHERE sec.branch_code = ? AND (
        EXISTS (SELECT 1 FROM students st WHERE st.section_id = sec.id) OR
        EXISTS (SELECT 1 FROM section_subjects ss WHERE ss.section_id = sec.id) OR
        EXISTS (SELECT 1 FROM timetable t WHERE t.section_id = sec.id) OR
        EXISTS (SELECT 1 FROM activities a WHERE a.section_id = sec.id))
    `, code);

    const reasons = [];
    if (students) reasons.push(students + ' student' + (students === 1 ? '' : 's'));
    if (subjects) reasons.push(subjects + ' subject' + (subjects === 1 ? '' : 's'));
    if (busy) reasons.push(busy + ' section' + (busy === 1 ? '' : 's') + ' in use');
    if (reasons.length) {
      return done(req, res, 'branches', 'error', 'Cannot delete ' + branch.name + ': it still has ' + reasons.join(', ') + '. Move or remove those first.');
    }

    db.transaction(() => {
      db.prepare('DELETE FROM sections WHERE branch_code = ?').run(code);
      db.prepare('DELETE FROM branches WHERE code = ?').run(code);
    })();
    done(req, res, 'branches', 'ok', 'Branch deleted: ' + branch.name + ' (and its empty sections).');
  });

  // ---------- Sections ----------
  app.post('/admin/manage/section/:id/delete', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const sec = db.prepare('SELECT id, year, section_name FROM sections WHERE id = ?').get(id);
    if (!sec) return done(req, res, 'sections', 'error', 'That section no longer exists.');

    const students = count('SELECT COUNT(*) AS c FROM students WHERE section_id = ?', id);
    const assigns = count('SELECT COUNT(*) AS c FROM section_subjects WHERE section_id = ?', id);
    const slots = count('SELECT COUNT(*) AS c FROM timetable WHERE section_id = ?', id);
    const acts = count('SELECT COUNT(*) AS c FROM activities WHERE section_id = ?', id);

    const reasons = [];
    if (students) reasons.push(students + ' student' + (students === 1 ? '' : 's'));
    if (assigns) reasons.push(assigns + ' teaching assignment' + (assigns === 1 ? '' : 's'));
    if (slots) reasons.push(slots + ' timetable slot' + (slots === 1 ? '' : 's'));
    if (acts) reasons.push(acts + ' activit' + (acts === 1 ? 'y' : 'ies'));
    if (reasons.length) {
      return done(req, res, 'sections', 'error', 'Cannot delete Year ' + sec.year + ' Section ' + sec.section_name + ': it still has ' + reasons.join(', ') + '.');
    }

    db.prepare('DELETE FROM sections WHERE id = ?').run(id);
    done(req, res, 'sections', 'ok', 'Section deleted: Year ' + sec.year + ', Section ' + sec.section_name + '.');
  });

  // ---------- Teachers ----------
  app.post('/admin/manage/teacher/:id/edit', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const teacher = db.prepare('SELECT id, role FROM teachers WHERE id = ?').get(id);
    if (!teacher) return done(req, res, 'teachers', 'error', 'That teacher no longer exists.');

    const name = clean(req.body.name, 100);
    const email = clean(req.body.email, 120).toLowerCase();
    let role = clean(req.body.role, 20);

    if (!name) return done(req, res, 'teachers', 'error', 'The name cannot be empty.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return done(req, res, 'teachers', 'error', 'Enter a valid email address.');
    if (teacher.role === 'admin_head') role = 'admin_head';
    else if (!['teacher', 'incharge'].includes(role)) return done(req, res, 'teachers', 'error', 'Role must be teacher or incharge.');

    const twin = db.prepare('SELECT id FROM teachers WHERE lower(email) = lower(?) AND id != ?').get(email, id);
    if (twin) return done(req, res, 'teachers', 'error', 'Another staff account already uses that email.');

    db.prepare('UPDATE teachers SET name = ?, email = ?, role = ? WHERE id = ?').run(name, email, role, id);
    done(req, res, 'teachers', 'ok', 'Teacher updated: ' + name + '.');
  });

  app.post('/admin/manage/teacher/:id/delete', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const teacher = db.prepare('SELECT id, name, role FROM teachers WHERE id = ?').get(id);
    if (!teacher) return done(req, res, 'teachers', 'error', 'That teacher no longer exists.');
    if (teacher.role === 'admin_head') return done(req, res, 'teachers', 'error', 'The admin account cannot be deleted.');
    if (req.session.teacher && Number(req.session.teacher.id) === id) return done(req, res, 'teachers', 'error', 'You cannot delete the account you are logged in with.');

    db.transaction(() => {
      db.prepare('DELETE FROM section_subjects WHERE teacher_id = ?').run(id);
      db.prepare('UPDATE sections SET incharge_id = NULL WHERE incharge_id = ?').run(id);
      db.prepare('UPDATE timetable SET teacher_id = NULL WHERE teacher_id = ?').run(id);
      db.prepare('UPDATE marks SET updated_by = NULL WHERE updated_by = ?').run(id);
      db.prepare("DELETE FROM password_requests WHERE account_type = 'teacher' AND account_key = ?").run(String(id));
      try { db.prepare("DELETE FROM password_resets WHERE account_type = 'teacher' AND account_key = ?").run(String(id)); } catch (e) { /* table may not exist */ }
      db.prepare('DELETE FROM teachers WHERE id = ?').run(id);
    })();
    done(req, res, 'teachers', 'ok', 'Teacher deleted: ' + teacher.name + '. Their classes now show as having no teacher.');
  });
};