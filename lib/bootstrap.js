'use strict';
// Runs when the server starts. Safe to run again and again.
//  - On a brand-new (empty) database it creates the branches and sections.
//  - If no administrator exists, it creates one from ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD.
// It never changes or removes anything that already exists, and it never prints the password.
const bcrypt = require('bcrypt');

const BRANCHES = [
  ['05', 'Computer Science and Engineering', '05'],
  ['ECE', 'Electronics and Communication Engineering', '04'],
  ['EEE', 'Electrical and Electronics Engineering', '02'],
  ['MECH', 'Mechanical Engineering', '03'],
  ['CIVIL', 'Civil Engineering', '01'],
  ['CSE-CS', 'Computer Science and Engineering (Cyber Security)', null],
  ['CSD', 'Computer Science and Design', null],
  ['CSM', 'Computer Science and Machine Learning', null],
  ['IT', 'Information Technology', '12']
];
const SECTION_NAMES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
const YEARS = [1, 2, 3, 4];

function passwordProblem(pw, email, name) {
  if (typeof pw !== 'string' || pw.length < 12) return 'Use at least 12 characters.';
  let kinds = 0;
  if (/[a-z]/.test(pw)) kinds++;
  if (/[A-Z]/.test(pw)) kinds++;
  if (/[0-9]/.test(pw)) kinds++;
  if (/[^A-Za-z0-9]/.test(pw)) kinds++;
  if (kinds < 3) return 'Use at least three kinds of characters: lower case, upper case, digits, symbols.';
  const lower = pw.toLowerCase();
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local.length >= 4 && lower.includes(local)) return 'Do not put the email name inside the password.';
  const words = String(name || '').toLowerCase().split(/\s+/).filter(function (w) { return w.length >= 4; });
  if (words.some(function (w) { return lower.includes(w); })) return 'Do not put the name inside the password.';
  if (/password|admin|test1234|qwerty|12345678/.test(lower)) return 'That password is too common.';
  return null;
}

function bootstrap(db) {
  const result = { structureCreated: false, branchesAdded: 0, sectionsAdded: 0, adminCreated: false, notes: [] };

  if (db.prepare('SELECT COUNT(*) AS c FROM branches').get().c === 0) {
    const addBranch = db.prepare('INSERT OR IGNORE INTO branches (code, name, roll_code) VALUES (?, ?, ?)');
    const addSection = db.prepare('INSERT INTO sections (branch_code, year, section_name) VALUES (?, ?, ?)');
    db.transaction(function () {
      BRANCHES.forEach(function (b) { result.branchesAdded += addBranch.run(b[0], b[1], b[2]).changes; });
      BRANCHES.forEach(function (b) {
        YEARS.forEach(function (y) {
          SECTION_NAMES.forEach(function (s) { addSection.run(b[0], y, s); result.sectionsAdded++; });
        });
      });
    })();
    result.structureCreated = true;
  }

  if (db.prepare("SELECT COUNT(*) AS c FROM teachers WHERE role = 'admin_head'").get().c === 0) {
    const email = String(process.env.ADMIN_EMAIL || '').trim();
    const name = String(process.env.ADMIN_NAME || 'Administrator').trim();
    const pw = String(process.env.ADMIN_PASSWORD || '');
    if (!email || !pw) {
      result.notes.push('No administrator exists. Set ADMIN_EMAIL and ADMIN_PASSWORD to create one.');
    } else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      result.notes.push('ADMIN_EMAIL does not look like an email address.');
    } else {
      const problem = passwordProblem(pw, email, name);
      const inTeachers = db.prepare('SELECT id FROM teachers WHERE lower(email) = lower(?)').get(email);
      const inStudents = db.prepare('SELECT university_id FROM students WHERE lower(email) = lower(?)').get(email);
      if (problem) {
        result.notes.push('ADMIN_PASSWORD was refused: ' + problem);
      } else if (inTeachers || inStudents) {
        result.notes.push('ADMIN_EMAIL is already used by another account. Choose a separate admin email.');
      } else {
        const cols = db.prepare('PRAGMA table_info(teachers)').all().map(function (c) { return c.name; });
        const fields = ['name', 'email', 'password', 'role'];
        const values = [name, email, bcrypt.hashSync(pw, 12), 'admin_head'];
        if (cols.includes('must_change_password')) { fields.push('must_change_password'); values.push(0); }
        if (cols.includes('status')) { fields.push('status'); values.push('active'); }
        db.prepare('INSERT INTO teachers (' + fields.join(', ') + ') VALUES (' + fields.map(function () { return '?'; }).join(', ') + ')').run(...values);
        result.adminCreated = true;
      }
    }
  }

  if (result.structureCreated) console.log('[bootstrap] created ' + result.branchesAdded + ' branches and ' + result.sectionsAdded + ' sections');
  if (result.adminCreated) console.log('[bootstrap] created the administrator account');
  result.notes.forEach(function (n) { console.warn('[bootstrap] ' + n); });
  return result;
}

module.exports = bootstrap;
module.exports.passwordProblem = passwordProblem;