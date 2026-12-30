'use strict';
// A small, safe assistant that answers from a FIXED list of read-only lookups ("tools").
//  - The question is never turned into SQL.
//  - A student's ID is never taken from the question: every tool runs for the signed-in user only.
//  - Version 1 picks the tool with fixed keyword rules. An AI model can later replace that choosing
//    step without changing the tools or their limits.
const risk = require('./risk');

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MIN_PERCENT = 75;
const MAX_QUESTION = 300;
const ALL = ['student', 'teacher', 'incharge', 'admin_head'];
const STAFF = ['teacher', 'incharge'];

function istNow() { return new Date(Date.now() + 330 * 60 * 1000); }
function dayName(offset) { return DAYS[(istNow().getUTCDay() + offset + 7) % 7]; }
function share(n, d) { return d ? n / d * 100 : 0; }
function one(n) { return Number(n).toFixed(1); }
function rs(n) { const v = Number(n) || 0; return 'Rs ' + (Number.isInteger(v) ? String(v) : v.toFixed(2)); }
function plural(n, a, b) { return n === 1 ? a : b; }

function advice(held, present) {
  const p = MIN_PERCENT / 100;
  if (share(present, held) >= MIN_PERCENT) {
    const canMiss = Math.max(0, Math.floor(present / p - held + 1e-9));
    return 'You can miss at most ' + canMiss + ' more ' + plural(canMiss, 'class', 'classes') + ' and stay at ' + MIN_PERCENT + '% or above.';
  }
  const need = Math.max(0, Math.ceil((p * held - present) / (1 - p) - 1e-9));
  return 'Attend the next ' + need + ' ' + plural(need, 'class', 'classes') + ' in a row to reach ' + MIN_PERCENT + '%.';
}

function slotLine(r) {
  let first = 'P' + r.p + ': ' + (r.subject || 'Free period');
  if (r.teacher) first += ' (' + r.teacher + ')';
  if (r.cls) first += ' for ' + r.cls;
  const parts = [first];
  if (r.st && r.en) parts.push(r.st + '-' + r.en); else if (r.st) parts.push(r.st);
  if (r.room) parts.push('room ' + r.room);
  return '- ' + parts.join(', ');
}

function helpText(role) {
  const base = 'I answer from fixed, read-only lookups. I cannot change any data.\n\nTry:\n';
  if (role === 'student') {
    return base + '- What is my attendance?\n- Show my marks\n- Which are my weakest subjects?\n- What classes do I have tomorrow?\n- What is my marks trend?\n- How much fee is pending?\n- Who am I?';
  }
  if (role === 'admin_head') {
    return base + '- How many students are there?\n- Attendance today\n- Open password requests\n- Which students are at risk?';
  }
  return base + '- What are my classes?\n- What is my timetable today?' + (role === 'incharge' ? '\n- Which students in my sections need support?' : '');
}

function suggestionsFor(role) {
  if (role === 'student') return ['What is my attendance?', 'Show my marks', 'Which are my weakest subjects?', 'What classes do I have tomorrow?', 'What is my marks trend?', 'How much fee is pending?'];
  if (role === 'admin_head') return ['How many students are there?', 'Attendance today', 'Open password requests', 'Which students are at risk?'];
  if (role === 'incharge') return ['What are my classes?', 'What is my timetable today?', 'Which students in my sections need support?'];
  return ['What are my classes?', 'What is my timetable today?'];
}

// Same logic as the risk page, kept here so the assistant stays one self-contained file.
function collectRisk(db, inchargeId) {
  const scope = inchargeId ? ' AND sec.incharge_id = ?' : '';
  const params = inchargeId ? [inchargeId] : [];
  const active = " WHERE COALESCE(st.status, 'active') = 'active'";
  const people = db.prepare('SELECT st.university_id AS id, st.name FROM students st JOIN sections sec ON sec.id = st.section_id' + active + scope).all(...params);
  const marksBy = new Map();
  db.prepare('SELECT m.student_id, m.semester, m.score, m.max_score FROM marks m JOIN students st ON st.university_id = m.student_id JOIN sections sec ON sec.id = st.section_id' + active + scope)
    .all(...params).forEach(function (r) { const l = marksBy.get(r.student_id) || []; l.push(r); marksBy.set(r.student_id, l); });
  const attBy = new Map();
  db.prepare("SELECT a.student_id, COUNT(*) AS held, SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present FROM attendance a JOIN students st ON st.university_id = a.student_id JOIN sections sec ON sec.id = st.section_id" + active + scope + ' GROUP BY a.student_id')
    .all(...params).forEach(function (r) { attBy.set(r.student_id, r); });
  const scored = [];
  let unscored = 0;
  people.forEach(function (p) {
    const made = risk.featuresFromRecords(marksBy.get(p.id) || [], attBy.get(p.id) || null);
    if (!made.ok) { unscored++; return; }
    const out = risk.scoreFeatures(made.features);
    if (!out) { unscored++; return; }
    scored.push({ id: p.id, name: p.name, p: out.probability, level: out.level, reasons: out.reasons });
  });
  scored.sort(function (a, b) { return b.p - a.p; });
  return { scored: scored, unscored: unscored };
}

function riskText(db, actor) {
  if (!risk.ready()) return 'The risk model is not available.';
  const data = collectRisk(db, actor.role === 'admin_head' ? null : Number(actor.id));
  const count = function (lvl) { return data.scored.filter(function (r) { return r.level === lvl; }).length; };
  const top = data.scored.filter(function (r) { return r.level !== 'Low'; }).slice(0, 5);
  const lines = [
    'Risk insights (a demo model trained on synthetic data: a prompt for a conversation, not a decision).',
    'High: ' + count('High') + ', Medium: ' + count('Medium') + ', Low: ' + count('Low') + ', not enough data: ' + data.unscored + '.'
  ];
  if (!top.length) { lines.push('No student is rated Medium or High.'); return lines.join('\n'); }
  lines.push('Highest risk:');
  top.forEach(function (r) {
    lines.push('- ' + r.name + ' (' + r.id + '): ' + r.level + ' ' + Math.round(r.p * 100) + '%' + (r.reasons.length ? ' - ' + r.reasons.join('; ') : ''));
  });
  return lines.join('\n');
}

const TOOLS = {};
function defineTool(name, roles, run) { TOOLS[name] = { roles: roles, run: run }; }

defineTool('help', ALL, function (db, actor) { return helpText(actor.role); });

defineTool('student_profile', ['student'], function (db, actor) {
  const s = db.prepare('SELECT st.name, st.university_id AS id, b.name AS branch, sec.year, sec.section_name AS section FROM students st LEFT JOIN branches b ON b.code = st.branch_code LEFT JOIN sections sec ON sec.id = st.section_id WHERE st.university_id = ?').get(actor.id);
  if (!s) return 'I could not find your record.';
  return ['Name: ' + s.name, 'University ID: ' + s.id, 'Branch: ' + (s.branch || 'not set'),
    'Year and section: ' + (s.year ? 'year ' + s.year + ', section ' + s.section : 'not assigned yet')].join('\n');
});

defineTool('student_timetable', ['student'], function (db, actor, args) {
  const me = db.prepare('SELECT section_id FROM students WHERE university_id = ?').get(actor.id);
  if (!me || !me.section_id) return 'You are not assigned to a section yet.';
  const rows = db.prepare('SELECT t.period_number AS p, t.start_time AS st, t.end_time AS en, t.classroom AS room, sub.name AS subject, te.name AS teacher FROM timetable t LEFT JOIN subjects sub ON sub.id = t.subject_id LEFT JOIN teachers te ON te.id = t.teacher_id WHERE t.section_id = ? AND lower(t.day_of_week) = lower(?) ORDER BY t.period_number').all(me.section_id, args.day);
  if (!rows.length) return 'No classes are listed for ' + args.day + '.';
  return ['Your classes on ' + args.day + ':'].concat(rows.map(slotLine)).join('\n');
});

defineTool('student_marks', ['student'], function (db, actor, args) {
  const rows = db.prepare('SELECT m.semester, sub.name AS subject, m.score, m.max_score, m.grade FROM marks m JOIN subjects sub ON sub.id = m.subject_id WHERE m.student_id = ? ORDER BY m.semester, sub.name').all(actor.id);
  if (!rows.length) return 'No marks have been recorded for you yet.';
  if (args.weak) {
    const ranked = rows.filter(function (r) { return Number(r.max_score) > 0; })
      .map(function (r) { return { r: r, pct: Number(r.score) / Number(r.max_score) * 100 }; })
      .sort(function (a, b) { return a.pct - b.pct; }).slice(0, 3);
    return ['Your lowest results:'].concat(ranked.map(function (x, i) {
      return (i + 1) + '. ' + x.r.subject + ' (semester ' + x.r.semester + '): ' + Number(x.r.score) + '/' + Number(x.r.max_score) + ' = ' + one(x.pct) + '%';
    })).join('\n');
  }
  const lines = [];
  let sem = null;
  rows.forEach(function (r) {
    if (r.semester !== sem) { sem = r.semester; lines.push('Semester ' + sem + ':'); }
    lines.push('- ' + r.subject + ': ' + Number(r.score) + '/' + Number(r.max_score) + (r.grade ? ' (grade ' + r.grade + ')' : ''));
  });
  return lines.join('\n');
});

defineTool('student_attendance', ['student'], function (db, actor) {
  const rows = db.prepare("SELECT sub.name AS subject, COUNT(*) AS held, SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present FROM attendance a LEFT JOIN subjects sub ON sub.id = a.subject_id WHERE a.student_id = ? GROUP BY a.subject_id ORDER BY sub.name").all(actor.id);
  if (!rows.length) return 'No attendance has been recorded for you yet.';
  let held = 0;
  let present = 0;
  const lines = rows.map(function (r) {
    held += Number(r.held); present += Number(r.present);
    return '- ' + (r.subject || 'Subject') + ': ' + one(share(r.present, r.held)) + '% (' + r.present + ' of ' + r.held + ')';
  });
  return ['Your overall attendance is ' + one(share(present, held)) + '% (' + present + ' of ' + held + ' classes).', advice(held, present), ''].concat(lines).join('\n');
});

defineTool('student_insights', ['student'], function (db, actor) {
  const rows = db.prepare('SELECT semester, score, max_score FROM marks WHERE student_id = ? ORDER BY semester').all(actor.id);
  const bySem = new Map();
  rows.forEach(function (r) {
    const max = Number(r.max_score);
    const got = Number(r.score);
    if (!(max > 0) || !Number.isFinite(got)) return;
    const e = bySem.get(r.semester) || { sem: Number(r.semester), got: 0, max: 0 };
    e.got += got; e.max += max; bySem.set(r.semester, e);
  });
  const pts = Array.from(bySem.values()).sort(function (a, b) { return a.sem - b.sem; }).map(function (e) { return { x: e.sem, y: e.got / e.max * 100 }; });
  if (!pts.length) return 'No marks have been recorded for you yet.';
  const lines = ['Your average by semester:'].concat(pts.map(function (p) { return '- Semester ' + p.x + ': ' + one(p.y) + '%'; }));
  if (pts.length < 2) { lines.push('A forecast needs marks from at least two semesters.'); return lines.join('\n'); }
  const mx = pts.reduce(function (a, p) { return a + p.x; }, 0) / pts.length;
  const my = pts.reduce(function (a, p) { return a + p.y; }, 0) / pts.length;
  let sxx = 0;
  let sxy = 0;
  pts.forEach(function (p) { sxx += (p.x - mx) * (p.x - mx); sxy += (p.x - mx) * (p.y - my); });
  const slope = sxx ? sxy / sxx : 0;
  const next = pts[pts.length - 1].x + 1;
  const guess = Math.max(0, Math.min(100, my - slope * mx + slope * next));
  lines.push('Rough forecast for semester ' + next + ': ' + one(guess) + '% (' + (slope >= 0 ? '+' : '') + one(slope) + ' points per semester). This is a straight-line guide, not a prediction of your result.');
  return lines.join('\n');
});

defineTool('student_fees', ['student'], function (db, actor) {
  const rows = db.prepare('SELECT title, amount, paid, due_date FROM fees WHERE student_id = ? ORDER BY due_date').all(actor.id);
  if (!rows.length) return 'No fee records are listed for you.';
  let total = 0;
  let paid = 0;
  const lines = rows.map(function (r) {
    total += Number(r.amount) || 0; paid += Number(r.paid) || 0;
    return '- ' + r.title + ': ' + rs(r.amount) + ', paid ' + rs(r.paid) + (r.due_date ? ', due ' + r.due_date : '');
  });
  return lines.concat(['Total: ' + rs(total) + ', paid: ' + rs(paid), 'Balance: ' + rs(total - paid)]).join('\n');
});

defineTool('staff_classes', STAFF, function (db, actor) {
  const rows = db.prepare('SELECT sec.branch_code, sec.year, sec.section_name, sub.name AS subject FROM section_subjects ss JOIN sections sec ON sec.id = ss.section_id JOIN subjects sub ON sub.id = ss.subject_id WHERE ss.teacher_id = ? ORDER BY sec.branch_code, sec.year, sec.section_name, sub.name').all(Number(actor.id));
  if (!rows.length) return 'You are not assigned to any class yet.';
  return ['You teach:'].concat(rows.map(function (r) { return '- ' + r.subject + ' to ' + r.branch_code + ', year ' + r.year + ', section ' + r.section_name; })).join('\n');
});

defineTool('staff_timetable', STAFF, function (db, actor, args) {
  const rows = db.prepare("SELECT t.period_number AS p, t.start_time AS st, t.end_time AS en, t.classroom AS room, sub.name AS subject, sec.branch_code || ' year ' || sec.year || ' ' || sec.section_name AS cls FROM timetable t JOIN sections sec ON sec.id = t.section_id LEFT JOIN subjects sub ON sub.id = t.subject_id WHERE t.teacher_id = ? AND lower(t.day_of_week) = lower(?) ORDER BY t.period_number").all(Number(actor.id), args.day);
  if (!rows.length) return 'No classes are listed for you on ' + args.day + '.';
  return ['Your classes on ' + args.day + ':'].concat(rows.map(slotLine)).join('\n');
});

defineTool('risk_summary', ['incharge', 'admin_head'], function (db, actor) { return riskText(db, actor); });

defineTool('admin_counts', ['admin_head'], function (db) {
  const active = db.prepare("SELECT COUNT(*) AS c FROM students WHERE COALESCE(status, 'active') = 'active'").get().c;
  const byBranch = db.prepare("SELECT COALESCE(b.name, st.branch_code) AS branch, COUNT(*) AS c FROM students st LEFT JOIN branches b ON b.code = st.branch_code WHERE COALESCE(st.status, 'active') = 'active' GROUP BY st.branch_code ORDER BY c DESC LIMIT 10").all();
  const staff = db.prepare("SELECT COUNT(*) AS c FROM teachers WHERE role != 'admin_head' AND COALESCE(status, 'active') = 'active'").get().c;
  const sections = db.prepare('SELECT COUNT(*) AS c FROM sections').get().c;
  const lines = ['Active students: ' + active, 'Active faculty: ' + staff, 'Sections: ' + sections];
  if (byBranch.length) { lines.push('Students by branch:'); byBranch.forEach(function (r) { lines.push('- ' + r.branch + ': ' + r.c); }); }
  return lines.join('\n');
});

defineTool('admin_attendance', ['admin_head'], function (db) {
  const today = istNow().toISOString().slice(0, 10);
  let present = 0;
  let absent = 0;
  db.prepare('SELECT status, COUNT(*) AS c FROM attendance WHERE date = ? GROUP BY status').all(today).forEach(function (r) { if (r.status === 'present') present = r.c; else absent = r.c; });
  if (!present && !absent) return 'No attendance has been recorded today (' + today + ').';
  return 'Attendance for ' + today + '\nPresent today: ' + present + '\nAbsent today: ' + absent + '\nShare present: ' + one(share(present, present + absent)) + '%';
});

defineTool('admin_resets', ['admin_head'], function (db) {
  let open = 0;
  try { open = db.prepare("SELECT COUNT(*) AS c FROM password_requests WHERE status = 'open'").get().c; } catch (e) { open = 0; }
  return 'Open password requests: ' + open + (open ? '. Review them under Password requests in the sidebar.' : '');
});

function plan(actor, text) {
  const q = ' ' + text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const is = function (re) { return re.test(q); };
  const wantDay = function () {
    if (is(/\btomorrow\b/)) return dayName(1);
    if (is(/\byesterday\b/)) return dayName(-1);
    const m = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(q);
    return m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) : dayName(0);
  };
  if (is(/\b(help|options)\b/) || is(/\bwhat can (you|i)\b/)) return { tool: 'help', args: {} };
  const role = actor.role;
  if (role === 'student') {
    if (is(/\bwho am i\b/) || is(/\bmy (profile|details|section|branch)\b/)) return { tool: 'student_profile', args: {} };
    if (is(/\b(attendance|present|absent|miss|missed|shortage|75)\b/)) return { tool: 'student_attendance', args: {} };
    if (is(/\b(forecast|predict|trend|insight|insights)\b/)) return { tool: 'student_insights', args: {} };
    if (is(/\b(weak|weakest|lowest|worst|struggling|improve)\b/)) return { tool: 'student_marks', args: { weak: true } };
    if (is(/\b(marks?|grades?|results?|scores?|percentage|cgpa|sgpa)\b/)) return { tool: 'student_marks', args: { weak: false } };
    if (is(/\b(fees?|dues?|balance|payments?|pay|owe)\b/)) return { tool: 'student_fees', args: {} };
    if (is(/\b(timetable|schedule|period|periods|class|classes)\b/)) return { tool: 'student_timetable', args: { day: wantDay() } };
  } else if (role === 'admin_head') {
    if (is(/\b(risk|struggling|failing|weak|support)\b/)) return { tool: 'risk_summary', args: {} };
    if (is(/\battendance\b/)) return { tool: 'admin_attendance', args: {} };
    if (is(/\b(password|reset|resets)\b/)) return { tool: 'admin_resets', args: {} };
    if (is(/\b(how many|count|total|students?|faculty|teachers?|sections?|enrol|enrolled)\b/)) return { tool: 'admin_counts', args: {} };
  } else {
    if (is(/\b(risk|struggling|failing|weak|support)\b/)) return { tool: 'risk_summary', args: {} };
    if (is(/\b(timetable|schedule|today|tomorrow|period|periods)\b/)) return { tool: 'staff_timetable', args: { day: wantDay() } };
    if (is(/\b(classes|class|teach|subjects?|assigned)\b/)) return { tool: 'staff_classes', args: {} };
  }
  return null;
}

function create(db) {
  function ask(actor, rawText) {
    if (!actor || !actor.role) return { ok: false, status: 401, error: 'Please sign in.' };
    if (typeof rawText !== 'string') return { ok: false, status: 400, error: 'Please type a question.' };
    const text = rawText.trim();
    if (!text) return { ok: false, status: 400, error: 'Please type a question.' };
    if (text.length > MAX_QUESTION) return { ok: false, status: 400, error: 'Please keep the question under ' + MAX_QUESTION + ' characters.' };

    const idLike = /\b\d{2}[a-z0-9]{8}\b/i.exec(text);
    if (idLike) {
      if (actor.role === 'student' && idLike[0].toUpperCase() !== String(actor.id).toUpperCase()) {
        return { ok: true, tool: 'refused', answer: 'I can only show you your own records.' };
      }
      if (actor.role !== 'student') {
        return { ok: true, tool: 'refused', answer: 'I cannot look up individual students yet. Use the student list or the risk page.' };
      }
    }

    const chosen = plan(actor, text);
    if (!chosen) return { ok: true, tool: 'none', answer: 'I can help with a few things. ' + helpText(actor.role) };
    const tool = TOOLS[chosen.tool];
    if (!tool || !tool.roles.includes(actor.role)) {
      return { ok: true, tool: 'refused', answer: chosen.tool === 'risk_summary' ? 'Risk insights are only for in-charges and the administrator.' : 'That is not available for your account.' };
    }
    if (chosen.tool === 'risk_summary' && actor.role !== 'incharge' && actor.role !== 'admin_head') {
      return { ok: true, tool: 'refused', answer: 'Risk insights are only for in-charges and the administrator.' };
    }
    return { ok: true, tool: chosen.tool, answer: String(tool.run(db, actor, chosen.args || {})).slice(0, 4000) };
  }
  return { ask: ask, suggestionsFor: suggestionsFor, MAX_QUESTION: MAX_QUESTION };
}

module.exports = create;