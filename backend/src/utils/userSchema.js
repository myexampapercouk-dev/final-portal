const pool = require('../config/db');

// Columns and tables added after the first release. They are created automatically the first
// time the server runs, so no manual SQL is needed. Each step only runs if it is still missing.
let ready = null;

async function hasColumn(table, column) {
  const [cols] = await pool.query(
    `SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
    [table, column]
  );
  return cols.length > 0;
}
async function addColumn(table, column, ddl) {
  if (!(await hasColumn(table, column))) await pool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

function ensureUserSchema() {
  if (!ready) {
    ready = (async () => {
      // A removed teacher keeps their row so classes, bookings and feedback survive
      await addColumn('users', 'removed_at', 'DATETIME NULL');
      // When a parent accepted the Terms (set at sign-up; admin-created parents accept at first sign-in)
      await addColumn('users', 'terms_accepted_at', 'DATETIME NULL');
      // A parent "removes" a child; nothing is deleted
      await addColumn('children', 'removed_at', 'DATETIME NULL');
      await addColumn('children', 'school', 'VARCHAR(200) NULL');
      await addColumn('children', 'emergency_contact', 'VARCHAR(200) NULL');
      // Places in a class (NULL = no limit)
      await addColumn('classes', 'capacity', 'INT NULL');
      // A child the teacher ticked who had not booked (so un-ticking removes them again)
      await addColumn('class_registrations', 'walk_in', 'TINYINT(1) NOT NULL DEFAULT 0');
      // 1:1 sessions can be priced and invoiced
      await addColumn('one_on_one_classes', 'price', 'DECIMAL(10,2) NULL');
      await addColumn('invoice_items', 'one_on_one_id', 'INT NULL');
      const [[ci]] = await pool.query(
        `SELECT IS_NULLABLE FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'invoice_items' AND column_name = 'class_id'`
      );
      if (ci && ci.IS_NULLABLE === 'NO') await pool.query('ALTER TABLE invoice_items MODIFY class_id INT NULL');
      // Invoices can be cancelled
      const [[st]] = await pool.query(
        `SELECT COLUMN_TYPE FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'invoices' AND column_name = 'status'`
      );
      if (st && !String(st.COLUMN_TYPE).includes('cancelled')) await pool.query("ALTER TABLE invoices MODIFY status ENUM('unpaid','paid','cancelled') DEFAULT 'unpaid'");
      // Missed sessions admin chose not to charge for
      await pool.query(
        `CREATE TABLE IF NOT EXISTS billing_waivers (
           kind VARCHAR(12) NOT NULL, ref_id INT NOT NULL, child_id INT NOT NULL,
           created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
           PRIMARY KEY (kind, ref_id, child_id)
         )`
      );
    })().catch((e) => { ready = null; console.error('[USER SCHEMA]', e.message); throw e; });
  }
  return ready;
}

module.exports = { ensureUserSchema };
