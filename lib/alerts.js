'use strict';
// Security alerts. Emails the owner when someone tries to get in, and slows down repeated failed logins.
// Nothing here ever sees or stores a password. Counters live in memory and reset when the server restarts.
const mailer = require('../mailer');

const DOORS = { '/login': 'student', '/teacher-login': 'faculty', '/admin-login': 'admin' };
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = { admin: 5, faculty: 8, student: 8 };
const ALERT_GAP_MS = 10 * 60 * 1000;

function recipient() {
  return process.env.ALERT_EMAIL_TO || process.env.ADMIN_NOTIFY_EMAIL || process.env.ADMIN_EMAIL || '';
}

function maskEmail(value) {
  const text = String(value || '').trim().slice(0, 60);
  if (!text) return '(empty)';
  const at = text.indexOf('@');
  if (at < 1) return text.slice(0, 2) + '***';
  return text.slice(0, Math.min(2, at)) + '***' + text.slice(at);
}

function when() {
  return new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' }) + ' IST';
}

module.exports = function (app, deps) {
  const college = (deps && deps.COLLEGE_NAME) || 'College portal';
  const fails = new Map();
  const lastSent = new Map();

  function recentFails(key) {
    const now = Date.now();
    const list = (fails.get(key) || []).filter(function (t) { return now - t < WINDOW_MS; });
    fails.set(key, list);
    return list;
  }

  function alert(kind, who, subject, lines) {
    const slotKey = kind + '|' + who;
    const now = Date.now();
    const slot = lastSent.get(slotKey) || { at: 0, skipped: 0 };
    if (now - slot.at < ALERT_GAP_MS) { slot.skipped++; lastSent.set(slotKey, slot); return; }
    const extra = slot.skipped ? ['', 'Similar events held back since the last email: ' + slot.skipped] : [];
    lastSent.set(slotKey, { at: now, skipped: 0 });
    const text = [college, 'Security alert', ''].concat(lines, extra, ['', 'Time: ' + when(), '', 'Passwords are never included in these emails.']).join('\n');
    console.warn('[alert] ' + subject);
    const to = recipient();
    if (!to || !mailer.isEnabled()) return;
    mailer.sendMail({ to: to, subject: '[Portal alert] ' + subject, text: text }).catch(function (e) {
      console.error('[alert] email failed:', e.message);
    });
  }

  app.use(function (req, res, next) {
    const door = req.method === 'POST' ? DOORS[req.path] : undefined;
    const ip = req.ip || 'unknown';
    const key = door ? door + '|' + ip : '';

    if (door && recentFails(key).length >= MAX_FAILS[door]) {
      alert('lockout', key, 'Login temporarily blocked (' + door + ' door)', [
        'Too many failed ' + door + ' sign-in attempts from one address.',
        'Address: ' + ip,
        'The address is paused for up to 15 minutes. No action is needed unless this keeps repeating.'
      ]);
      res.set('Retry-After', '900');
      return res.status(429).type('html').send(
        '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Too many attempts</title></head>' +
        '<body style="font-family:Arial,sans-serif;background:#14100D;color:#FDF8F0;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:20px">' +
        '<div style="max-width:420px;text-align:center"><h1 style="font-size:22px">Too many attempts</h1>' +
        '<p>For safety, sign-in is paused for a few minutes. Please try again later.</p>' +
        '<p><a style="color:#E8B923" href="/">Back to home</a></p></div></body></html>'
      );
    }

    res.on('finish', function () {
      try {
        const agent = String(req.get('user-agent') || '').slice(0, 80);
        if (door) {
          if (res.statusCode === 302) {
            fails.delete(key);
            if (door === 'admin') alert('admin_ok', ip, 'Administrator signed in', ['Address: ' + ip, 'Browser: ' + agent]);
          } else if (res.statusCode === 200) {
            const list = recentFails(key);
            list.push(Date.now());
            if (door === 'admin') {
              alert('admin_fail', ip, 'Failed administrator sign-in', [
                'Someone used the admin sign-in page and did not get in.',
                'Email tried: ' + maskEmail(req.body && req.body.email),
                'Address: ' + ip,
                'Failed attempts from this address in 15 minutes: ' + list.length,
                'Browser: ' + agent
              ]);
            }
          }
        }
        if (res.statusCode === 403) {
          const s = req.session || {};
          const who = s.teacher ? 'staff (' + s.teacher.role + ')' : (s.student ? 'student' : 'unknown');
          alert('forbidden', ip + '|' + req.path, 'Blocked access attempt', [
            'A signed-in user opened a page they are not allowed to use.',
            'Page: ' + req.path,
            'Signed in as: ' + who,
            'Address: ' + ip
          ]);
        }
      } catch (e) {
        console.error('[alerts]', e.message);
      }
    });
    next();
  });
};