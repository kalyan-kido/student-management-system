'use strict';
// The assistant page and its question endpoint. Needs a signed-in user, a form token, and is rate limited.
const crypto = require('crypto');

module.exports = function (app, deps) {
  const db = deps.db;
  const COLLEGE_NAME = deps.COLLEGE_NAME;
  const assistant = require('./lib/assistant')(db);
  const WINDOW_MS = 10 * 60 * 1000;
  const MAX_ASKS = 20;
  const asks = new Map();

  function actorOf(req) {
    const s = req.session || {};
    if (s.teacher) return { role: s.teacher.role || 'teacher', id: String(s.teacher.id), name: s.teacher.name || 'Staff', type: 'teacher' };
    if (s.student) return { role: 'student', id: String(s.student.universityId), name: s.student.name || 'Student', type: 'student' };
    return null;
  }
  function tooMany(actor) {
    const key = actor.type + ':' + actor.id;
    const now = Date.now();
    const recent = (asks.get(key) || []).filter(function (t) { return now - t < WINDOW_MS; });
    if (recent.length >= MAX_ASKS) { asks.set(key, recent); return true; }
    recent.push(now);
    asks.set(key, recent);
    return false;
  }
  function backUrl(actor) {
    if (actor.role === 'admin_head') return '/admin-home';
    return actor.role === 'student' ? '/dashboard' : '/teacher-dashboard';
  }

  app.get('/assistant', function (req, res) {
    const actor = actorOf(req);
    if (!actor) return res.redirect('/login');
    if (!req.session.assistantCsrf) req.session.assistantCsrf = crypto.randomBytes(24).toString('hex');
    res.render('assistant', {
      layout: actor.role === 'admin_head' ? 'admin' : 'plain', active: 'assistant',
      admin: actor.role === 'admin_head' ? req.session.teacher : null, collegeName: COLLEGE_NAME,
      pageTitle: 'Assistant', pageSub: 'Ask about your own records in plain words.',
      backUrl: backUrl(actor), backLabel: actor.role === 'admin_head' ? 'Back to the command center' : 'Back to my dashboard',
      csrf: req.session.assistantCsrf, suggestions: assistant.suggestionsFor(actor.role),
      enabled: process.env.ASSISTANT_ENABLED !== 'false', maxLength: assistant.MAX_QUESTION
    });
  });

  app.post('/assistant/ask', function (req, res) {
    const actor = actorOf(req);
    if (!actor) return res.status(401).json({ error: 'Please sign in again.' });
    if (process.env.ASSISTANT_ENABLED === 'false') return res.status(503).json({ error: 'The assistant is switched off.' });
    const sent = String(req.get('x-csrf-token') || '');
    const real = String((req.session && req.session.assistantCsrf) || '');
    if (!real || sent.length !== real.length || !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(real))) {
      return res.status(403).json({ error: 'Your page expired. Please reload it and try again.' });
    }
    const text = req.body && req.body.text;
    if (typeof text !== 'string' || !text.trim() || text.trim().length > assistant.MAX_QUESTION) {
      return res.status(400).json({ error: 'Please type a question of up to ' + assistant.MAX_QUESTION + ' characters.' });
    }
    if (tooMany(actor)) return res.status(429).json({ error: 'That is a lot of questions. Please wait a few minutes and try again.' });
    const result = assistant.ask(actor, text);
    if (!result.ok) return res.status(result.status || 400).json({ error: result.error });
    try {
      if (typeof req.logActivity === 'function') req.logActivity('assistant_question', 'assistant', actor.id, 'tool ' + result.tool);
    } catch (e) { /* logging is best effort */ }
    res.json({ answer: result.answer, tool: result.tool });
  });
};