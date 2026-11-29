// Basic notification center routes (ERP foundation).
module.exports = function mountNotificationRoutes(app, deps) {
  const { db, COLLEGE_NAME, notify, rbac } = deps;

  function requireLogin(req, res, next) {
    const actor = rbac.getActor(req);
    if (!actor) return res.redirect('/login');
    req.actor = actor;
    next();
  }

  app.get('/notifications', requireLogin, (req, res) => {
    const actor = req.actor;
    const items = notify.unreadFor(actor.role, actor.id, 50);
    res.render('notifications', {
      collegeName: COLLEGE_NAME,
      actor,
      items,
      unread: notify.unreadCount(actor.role, actor.id)
    });
  });

  app.post('/notifications/:id/read', requireLogin, (req, res) => {
    notify.markRead(req.params.id, req.actor.role, req.actor.id);
    res.redirect(req.get('Referrer') || '/notifications');
  });

  app.post('/notifications/read-all', requireLogin, (req, res) => {
    notify.markAllRead(req.actor.role, req.actor.id);
    res.redirect(req.get('Referrer') || '/notifications');
  });
};
