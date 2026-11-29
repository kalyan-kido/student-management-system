// Role-based access helpers. Compatible with existing session shape:
// req.session.student = { universityId, name, role, sectionId }
// req.session.teacher = { id, name, role }  role: 'admin_head' | 'teacher' | 'incharge'

function getActor(req) {
  if (req.session && req.session.teacher) {
    return {
      role: req.session.teacher.role || 'teacher',
      id: String(req.session.teacher.id),
      name: req.session.teacher.name || 'Teacher',
      type: 'teacher'
    };
  }
  if (req.session && req.session.student) {
    return {
      role: 'student',
      id: String(req.session.student.universityId),
      name: req.session.student.name || 'Student',
      type: 'student'
    };
  }
  return null;
}

function requireAuth(req, res, next) {
  const actor = getActor(req);
  if (!actor) return res.redirect('/login');
  req.actor = actor;
  next();
}

function requireRole(...roles) {
  const allowed = roles.flat();
  return (req, res, next) => {
    const actor = getActor(req);
    if (!actor) return res.redirect('/login');
    if (!allowed.includes(actor.role)) {
      return res.status(403).renderSafe
        ? res.status(403).renderSafe('error', { message: 'Access denied' })
        : res.status(403).send('Access denied');
    }
    req.actor = actor;
    next();
  };
}

function requireAdmin(req, res, next) {
  const actor = getActor(req);
  if (!actor || actor.role !== 'admin_head') return res.redirect('/teacher-login');
  req.actor = actor;
  next();
}

function requireTeacher(req, res, next) {
  const actor = getActor(req);
  if (!actor || !['teacher', 'admin_head', 'incharge'].includes(actor.role)) {
    return res.redirect('/teacher-login');
  }
  req.actor = actor;
  next();
}

function requireStudent(req, res, next) {
  const actor = getActor(req);
  if (!actor || actor.role !== 'student') return res.redirect('/login');
  req.actor = actor;
  next();
}

module.exports = { getActor, requireAuth, requireRole, requireAdmin, requireTeacher, requireStudent };
