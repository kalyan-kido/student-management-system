// Notification helper. Uses user_notifications table (additive ERP table).
module.exports = function createNotifier(db) {
  function send({ recipientRole, recipientId, title, message, type = 'info', link = null }) {
    try {
      db.prepare(`
        INSERT INTO user_notifications (recipient_role, recipient_id, title, message, type, link)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(String(recipientRole), String(recipientId), String(title), message || null, type, link);
    } catch (e) {
      console.error('notify failed:', e.message);
    }
  }

  function sendToMany(recipients, payload) {
    for (const r of recipients) send({ ...payload, recipientRole: r.role, recipientId: r.id });
  }

  function unreadFor(recipientRole, recipientId, limit = 20) {
    try {
      return db.prepare(`
        SELECT * FROM user_notifications
        WHERE recipient_role = ? AND recipient_id = ?
        ORDER BY is_read ASC, id DESC LIMIT ?
      `).all(String(recipientRole), String(recipientId), limit);
    } catch (e) {
      return [];
    }
  }

  function unreadCount(recipientRole, recipientId) {
    try {
      const row = db.prepare(`
        SELECT COUNT(*) AS c FROM user_notifications
        WHERE recipient_role = ? AND recipient_id = ? AND is_read = 0
      `).get(String(recipientRole), String(recipientId));
      return row ? row.c : 0;
    } catch (e) {
      return 0;
    }
  }

  function markRead(id, recipientRole, recipientId) {
    try {
      db.prepare(`
        UPDATE user_notifications SET is_read = 1
        WHERE id = ? AND recipient_role = ? AND recipient_id = ?
      `).run(id, String(recipientRole), String(recipientId));
    } catch (e) {}
  }

  function markAllRead(recipientRole, recipientId) {
    try {
      db.prepare(`
        UPDATE user_notifications SET is_read = 1
        WHERE recipient_role = ? AND recipient_id = ? AND is_read = 0
      `).run(String(recipientRole), String(recipientId));
    } catch (e) {}
  }

  return { send, sendToMany, unreadFor, unreadCount, markRead, markAllRead };
};
