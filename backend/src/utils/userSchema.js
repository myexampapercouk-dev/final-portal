const pool = require('../config/db');

// users.removed_at marks a removed teacher. The row is kept (not deleted) so that their classes,
// bookings, registers and feedback survive. The column is added automatically.
let ready = null;
function ensureUserSchema() {
  if (!ready) {
    ready = (async () => {
      const [cols] = await pool.query(
        `SELECT COLUMN_NAME FROM information_schema.columns
         WHERE table_schema = DATABASE() AND table_name = 'users' AND column_name = 'removed_at'`
      );
      if (!cols.length) await pool.query('ALTER TABLE users ADD COLUMN removed_at DATETIME NULL');
      const [kidCols] = await pool.query(
        `SELECT COLUMN_NAME FROM information_schema.columns
         WHERE table_schema = DATABASE() AND table_name = 'children' AND column_name = 'removed_at'`
      );
      if (!kidCols.length) await pool.query('ALTER TABLE children ADD COLUMN removed_at DATETIME NULL');
    })().catch((e) => { ready = null; console.error('[USER SCHEMA]', e.message); throw e; });
  }
  return ready;
}

module.exports = { ensureUserSchema };
