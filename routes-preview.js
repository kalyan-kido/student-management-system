// Interface-preview pages for modules that are planned but not active yet.
// These pages store nothing and show no private data. Each one is labelled "Interface preview".
module.exports = function (app, deps) {
  const db = deps.db;
  const COLLEGE_NAME = deps.COLLEGE_NAME;
  const requireAdmin = deps.requireAdmin;
  const TAG = 'Interface preview, not active yet';
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function staffOf(req) { return (req.session && req.session.teacher) || null; }
  function studentOf(req) { return (req.session && req.session.student) || null; }

  function homeFor(req) {
    const t = staffOf(req);
    if (t) return t.role === 'admin_head' ? '/admin-home' : '/teacher-dashboard';
    return studentOf(req) ? '/dashboard' : '/login';
  }

  function deny(req, res) {
    if (!staffOf(req) && !studentOf(req)) return res.redirect('/login');
    return res.status(403).render('accessDenied', { collegeName: COLLEGE_NAME, backUrl: homeFor(req) });
  }

  function onlyStudent(req, res, next) { return studentOf(req) ? next() : deny(req, res); }
  function onlyFaculty(req, res, next) {
    const t = staffOf(req);
    return t && (t.role === 'teacher' || t.role === 'incharge') ? next() : deny(req, res);
  }
  function onlyIncharge(req, res, next) {
    const t = staffOf(req);
    return t && t.role === 'incharge' ? next() : deny(req, res);
  }

  function page(req, res, layout, active, title, sub, preview) {
    res.render('preview', {
      layout: layout, active: active, preview: preview, tag: TAG,
      collegeName: COLLEGE_NAME, admin: staffOf(req),
      pageTitle: title, pageSub: sub,
      backUrl: homeFor(req), backLabel: 'Back to my dashboard'
    });
  }

  // ---------- Admin pages ----------
  app.get('/admin/attendance', requireAdmin, function (req, res) {
    page(req, res, 'admin', 'attendance', 'Attendance overview', 'How college-wide attendance reports will look.', {
      intro: 'Preview only. No attendance has been recorded and nothing on this page can be saved yet.',
      stats: [
        { label: 'Present today', value: '-' }, { label: 'Absent today', value: '-' },
        { label: 'Average attendance', value: '-' }, { label: 'Below 75 percent', value: '-' }
      ],
      panels: [
        { title: 'Section-wise attendance', kind: 'table',
          columns: ['Branch', 'Year', 'Section', 'Present', 'Absent', 'Percentage'],
          emptyText: 'Attendance has not been recorded yet.' },
        { title: 'Export a report', kind: 'form', button: 'Download report',
          fields: [{ label: 'From', type: 'date' }, { label: 'To', type: 'date' },
                   { label: 'Format', type: 'select', options: ['CSV', 'Excel'] }] }
      ]
    });
  });

  app.get('/admin/question-papers', requireAdmin, function (req, res) {
    page(req, res, 'admin', 'papers', 'Question papers', 'A private place to store question papers and publish them to students.', {
      intro: 'Preview only. Nothing can be uploaded or published yet. When built, files will be kept outside the public folder and shown only to authorised accounts.',
      stats: [{ label: 'Drafts', value: '-' }, { label: 'Published', value: '-' }],
      panels: [
        { title: 'Add a question paper', kind: 'form', button: 'Save as draft',
          fields: [{ label: 'Title', type: 'text' }, { label: 'Subject', type: 'select', options: ['Choose a subject'] },
                   { label: 'Exam', type: 'select', options: ['Mid-1', 'Mid-2', 'Semester'] }, { label: 'File', type: 'file' }] },
        { title: 'Stored papers', kind: 'table', columns: ['Title', 'Subject', 'Exam', 'Status', 'Action'],
          emptyText: 'No question papers are stored.' }
      ]
    });
  });

  app.get('/admin/timetable-editor', requireAdmin, function (req, res) {
    page(req, res, 'admin', 'tt-editor', 'Timetable editor', 'Change a section timetable slot by slot.', {
      intro: 'Preview only. Nothing here changes the real timetable yet.',
      panels: [
        { title: 'Edit a slot', kind: 'form', button: 'Save slot',
          fields: [{ label: 'Section', type: 'select', options: ['Choose a section'] },
                   { label: 'Day', type: 'select', options: DAYS }, { label: 'Period', type: 'select', options: ['1', '2', '3', '4', '5', '6'] },
                   { label: 'Subject', type: 'select', options: ['Choose a subject'] }, { label: 'Faculty', type: 'select', options: ['Choose faculty'] },
                   { label: 'Room', type: 'text' }, { label: 'Start time', type: 'time' }, { label: 'End time', type: 'time' }] },
        { title: 'Weekly grid', kind: 'grid', days: DAYS, periods: 6 }
      ]
    });
  });

  app.get('/admin/payments', requireAdmin, function (req, res) {
    page(req, res, 'admin', 'payments', 'Payments and receipts', 'Record fee payments and issue numbered receipts.', {
      intro: 'Preview only. No payment can be recorded yet. The existing Fees page keeps working as before.',
      stats: [{ label: 'Expected', value: '-' }, { label: 'Collected', value: '-' }, { label: 'Pending', value: '-' }, { label: 'Overdue', value: '-' }],
      panels: [
        { title: 'Record a payment', kind: 'form', button: 'Save payment',
          fields: [{ label: 'University ID', type: 'text' }, { label: 'Amount', type: 'number' },
                   { label: 'Method', type: 'select', options: ['Cash', 'UPI', 'Bank transfer', 'Other'] }, { label: 'Date', type: 'date' }] },
        { title: 'Payment history', kind: 'table', columns: ['Receipt', 'Student', 'Amount', 'Method', 'Date', 'Status'],
          emptyText: 'No payments recorded yet.' }
      ]
    });
  });

  // ---------- Student pages ----------
  app.get('/attendance', onlyStudent, function (req, res) {
    page(req, res, 'plain', 'attendance', 'My attendance', 'Your attendance by subject will appear here.', {
      intro: 'Preview only. No attendance has been recorded yet.',
      stats: [{ label: 'Classes held', value: '-' }, { label: 'Present', value: '-' }, { label: 'Absent', value: '-' }, { label: 'Percentage', value: '-' }],
      panels: [{ title: 'Subject-wise attendance', kind: 'table', columns: ['Subject', 'Held', 'Present', 'Percentage'], emptyText: 'Nothing recorded yet.' }]
    });
  });

  app.get('/question-papers', onlyStudent, function (req, res) {
    page(req, res, 'plain', 'papers', 'Question papers', 'Papers published by the college will appear here.', {
      intro: 'Preview only. Nothing has been published.',
      panels: [{ title: 'Published papers', kind: 'table', columns: ['Title', 'Subject', 'Exam', 'Published on'], emptyText: 'No question papers have been published.' }]
    });
  });

  // ---------- Faculty pages ----------
  app.get('/teacher/attendance', onlyFaculty, function (req, res) {
    page(req, res, 'plain', 'attendance', 'Mark attendance', 'Choose a class, then mark each student present or absent.', {
      intro: 'Preview only. Nothing can be saved yet.',
      panels: [
        { title: 'Choose a class', kind: 'form', button: 'Load students',
          fields: [{ label: 'Branch', type: 'select', options: ['Choose'] }, { label: 'Section', type: 'select', options: ['Choose'] },
                   { label: 'Subject', type: 'select', options: ['Choose'] }, { label: 'Date', type: 'date' }] },
        { title: 'Students', kind: 'table', columns: ['Roll number', 'Student', 'Present', 'Absent', 'Attendance'], emptyText: 'Choose a class to list its students.' }
      ]
    });
  });

  // ---------- In-charge page (real read-only counts for the in-charge's own sections) ----------
  app.get('/incharge', onlyIncharge, function (req, res) {
    const t = staffOf(req);
    let rows = [];
    try {
      rows = db.prepare(
        'SELECT s.branch_code, s.year, s.section_name, ' +
        '(SELECT COUNT(*) FROM students st WHERE st.section_id = s.id) AS students ' +
        'FROM sections s WHERE s.incharge_id = ? ORDER BY s.year, s.section_name'
      ).all(t.id).map(function (r) { return [r.branch_code, r.year, r.section_name, r.students]; });
    } catch (e) { rows = []; }
    page(req, res, 'plain', 'incharge', 'In-charge portal', 'Your section at a glance.', {
      intro: 'Preview only. The section list below is real. The other panels are placeholders.',
      panels: [
        { title: 'Your sections', kind: 'table', columns: ['Branch code', 'Year', 'Section', 'Students'], rows: rows, emptyText: 'You are not the in-charge of any section.' },
        { title: 'Attendance shortages', kind: 'table', columns: ['Student', 'Attendance'], emptyText: 'Nothing recorded yet.' },
        { title: 'Section timetable', kind: 'grid', days: DAYS, periods: 6 }
      ]
    });
  });

  // ---------- Hub of preview links for non-admin roles ----------
  app.get('/modules', function (req, res) {
    const t = staffOf(req);
    const s = studentOf(req);
    if (t && t.role === 'admin_head') return res.redirect('/admin-home');
    if (!t && !s) return res.redirect('/login');
    const links = [];
    if (s) {
      links.push({ href: '/attendance', label: 'Attendance', hint: 'Your attendance by subject' });
      links.push({ href: '/question-papers', label: 'Question papers', hint: 'Papers published by the college' });
      links.push({ href: '/fees', label: 'Fees', hint: 'Your fee records' });
      links.push({ href: '/insights', label: 'My insights', hint: 'Marks trend, forecast and target calculator' });
    } else {
      links.push({ href: '/teacher/attendance', label: 'Attendance', hint: 'Mark attendance for your classes' });
      if (t.role === 'incharge') links.push({ href: '/incharge', label: 'In-charge portal', hint: 'Your section at a glance' });
      if (t.role === 'incharge') links.push({ href: '/risk', label: 'Risk insights', hint: 'Students who may need support' });
    }
    links.push({ href: '/assistant', label: 'Assistant', hint: 'Ask about your timetable, marks, attendance and more' });
    page(req, res, 'plain', 'modules', 'More modules', 'Planned features of the portal.', {
      panels: [{ title: 'Available previews', kind: 'links', links: links }]
    });
  });
};