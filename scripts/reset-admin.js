'use strict';
// Resets the administrator password. Run on your own computer only:
//   node scripts/reset-admin.js            (add  --id <number>  if more than one administrator exists)
const readline = require('readline');
const bcrypt = require('bcrypt');
const db = require('../db');

function askVisible(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(prompt, (answer) => { rl.close(); resolve(answer.trim()); });
  });
}

function askHidden(prompt) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) return reject(new Error('Run this in a normal terminal window.'));
    process.stdout.write(prompt);
    let value = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    function finish() {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener('data', onData);
      process.stdout.write('\n');
    }
    function onData(chunk) {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') { finish(); return resolve(value); }
        if (c === '\u0003') { finish(); return reject(new Error('Cancelled.')); }
        if (c === '\u007f' || c === '\b') { value = value.slice(0, -1); continue; }
        if (c >= ' ') value += c;
      }
    }
    process.stdin.on('data', onData);
  });
}

function checkPolicy(pw, admin) {
  if (pw.length < 12) return 'Use at least 12 characters.';
  let kinds = 0;
  if (/[a-z]/.test(pw)) kinds++;
  if (/[A-Z]/.test(pw)) kinds++;
  if (/[0-9]/.test(pw)) kinds++;
  if (/[^A-Za-z0-9]/.test(pw)) kinds++;
  if (kinds < 3) return 'Use at least three kinds of characters: lower case, upper case, digits, symbols.';
  const lower = pw.toLowerCase();
  const local = String(admin.email || '').split('@')[0].toLowerCase();
  if (local.length >= 4 && lower.includes(local)) return 'Do not put your email name inside the password.';
  const words = String(admin.name || '').toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
  if (words.some((w) => lower.includes(w))) return 'Do not put your name inside the password.';
  if (/password|admin|test1234|qwerty|12345678/.test(lower)) return 'That password is too common.';
  return null;
}

async function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--id');
  const wantedId = at >= 0 ? Number(args[at + 1]) : null;

  const admins = db.prepare("SELECT id, name, email FROM teachers WHERE role = 'admin_head'").all();
  if (admins.length === 0) throw new Error('There is no administrator account. This tool never creates one.');
  let admin;
  if (admins.length > 1) {
    if (!wantedId) {
      console.log('More than one administrator exists:');
      admins.forEach((a) => console.log('  id ' + a.id + ': ' + a.email));
      throw new Error('Run again with --id <number> to choose one.');
    }
    admin = admins.find((a) => a.id === wantedId);
    if (!admin) throw new Error('No administrator has that id.');
  } else {
    admin = admins[0];
    if (wantedId && admin.id !== wantedId) throw new Error('The only administrator has id ' + admin.id + '.');
  }

  console.log('Administrator found: ' + admin.name + ' <' + admin.email + '> (id ' + admin.id + ')');
  const typed = await askVisible('Type that email address to confirm: ');
  if (typed.toLowerCase() !== String(admin.email).toLowerCase()) throw new Error('Email did not match. Nothing changed.');

  const p1 = await askHidden('New password: ');
  const problem = checkPolicy(p1, admin);
  if (problem) throw new Error(problem + ' Nothing changed.');
  const p2 = await askHidden('Repeat new password: ');
  if (p1 !== p2) throw new Error('The two passwords do not match. Nothing changed.');

  const hash = await bcrypt.hash(p1, 12);
  const result = db.prepare("UPDATE teachers SET password = ?, must_change_password = 0 WHERE id = ? AND role = 'admin_head'").run(hash, admin.id);
  if (result.changes !== 1) throw new Error('The update did not apply. Nothing changed.');
  const stored = db.prepare('SELECT password FROM teachers WHERE id = ?').get(admin.id);
  if (!(await bcrypt.compare(p1, stored.password))) throw new Error('Verification failed. Please run the tool again.');

  const now = new Date().toISOString();
  try {
    db.prepare("UPDATE password_resets SET used_at = ? WHERE account_type = 'teacher' AND account_key = ? AND used_at IS NULL").run(now, String(admin.id));
  } catch (e) { /* table may not exist */ }
  try {
    db.prepare('INSERT INTO activity_log (actor_role, actor_id, actor_name, action, entity_type, entity_id, details, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run('system', 'cli', 'Recovery script', 'admin_password_reset', 'teacher', String(admin.id), 'Reset with scripts/reset-admin.js', now);
  } catch (e) { /* logging is best effort */ }

  console.log('Password updated and verified. Old reset links were cancelled.');
  console.log('Restart the server so any old login sessions end, then log in at /admin-login.');
}

main().catch((e) => { console.error('Error: ' + e.message); process.exit(1); });