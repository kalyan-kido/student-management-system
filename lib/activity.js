// Central activity/audit logger. Writes to activity_log table.
module.exports = function createActivityLog(db) {
  function log({ actor, action, entityType, entityId, details }) {
    try {
      const a = actor || {};
      db.prepare(`
        INSERT INTO activity_log (actor_role, actor_id, actor_name, action, entity_type, entity_id, details)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        a.role || null,
        a.id != null ? String(a.id) : null,
        a.name || null,
        String(action || 'unknown'),
        entityType || null,
        entityId != null ? String(entityId) : null,
        details == null ? null : (typeof details === 'string' ? details : JSON.stringify(details))
      );
    } catch (e) {
      console.error('activity log failed:', e.message);
    }
  }

  function recent(limit = 20) {
    try {
      return db.prepare('SELECT * FROM activity_log ORDER BY id DESC LIMIT ?').all(limit);
    } catch (e) {
      return [];
    }
  }

  return { log, recent };
};
