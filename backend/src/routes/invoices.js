const express = require('express');
const pool = require('../config/db');
const { notifyUser } = require('../utils/notifications');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

const invNo = (id) => `INV-${String(id).padStart(5, '0')}`;

// A class (or 1:1) is "taken" once it is on an invoice that has not been cancelled
const classTaken = `EXISTS (SELECT 1 FROM invoice_items ii JOIN invoices iv ON iv.id = ii.invoice_id
                            WHERE iv.status <> 'cancelled' AND ii.child_id = cr.child_id AND ii.class_id = cr.class_id)`;
const classWaived = `EXISTS (SELECT 1 FROM billing_waivers w WHERE w.kind = 'class' AND w.ref_id = cr.class_id AND w.child_id = cr.child_id)`;
const oneTaken = `EXISTS (SELECT 1 FROM invoice_items ii JOIN invoices iv ON iv.id = ii.invoice_id
                           WHERE iv.status <> 'cancelled' AND ii.one_on_one_id = o.id)`;
const oneWaived = `EXISTS (SELECT 1 FROM billing_waivers w WHERE w.kind = 'one_on_one' AND w.ref_id = o.id AND w.child_id = o.child_id)`;

// Everything that can go on this parent's next invoice:
//  - classes a child attended
//  - classes a child missed after booking (Terms 4.2: charged unless admin waives it)
//  - completed 1:1 sessions
// Only sessions that have already started, and are not on a live invoice or waived.
async function billable(parentId) {
  const [attended] = await pool.query(
    `SELECT cr.id AS ref, cr.child_id, ch.name AS child_name, c.id AS class_id, c.title, c.timing, c.price, co.name AS course_name,
            (cr.present = 1) AS was_present
     FROM class_registrations cr
     JOIN children ch ON ch.id = cr.child_id
     JOIN classes c ON c.id = cr.class_id
     JOIN courses co ON co.id = c.course_id
     WHERE ch.parent_id = ? AND cr.status = 'attended' AND c.timing <= UTC_TIMESTAMP()
       AND (cr.present = 1 OR c.status = 'completed')
       AND NOT ${classTaken} AND NOT ${classWaived}
     ORDER BY ch.name, c.timing`,
    [parentId]
  );
  const [ones] = await pool.query(
    `SELECT o.id AS ref, o.child_id, ch.name AS child_name, o.topic, o.timing, o.price
     FROM one_on_one_classes o
     JOIN children ch ON ch.id = o.child_id
     WHERE ch.parent_id = ? AND o.status = 'completed' AND o.timing <= UTC_TIMESTAMP()
       AND NOT ${oneTaken} AND NOT ${oneWaived}
     ORDER BY ch.name, o.timing`,
    [parentId]
  );
  return [
    ...attended.map((r) => ({
      key: `class:${r.child_id}:${r.class_id}`, kind: 'class', registration_id: r.ref, child_id: r.child_id, child_name: r.child_name,
      class_id: r.class_id, title: r.title, timing: r.timing, price: r.price, course_name: r.course_name, missed: !r.was_present
    })),
    ...ones.map((r) => ({
      key: `one_on_one:${r.child_id}:${r.ref}`, kind: 'one_on_one', child_id: r.child_id, child_name: r.child_name, one_on_one_id: r.ref,
      title: r.topic || '1:1 session', timing: r.timing, price: r.price, course_name: '1:1', missed: false
    }))
  ];
}

// ADMIN: list all parents (for the Invoices flow: select a parent)
router.get('/parents', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query(`SELECT id, name, email, phone FROM users WHERE role = 'parent'`);
  res.json(rows);
});

// ADMIN: what can be invoiced for this parent
router.get('/parents/:parentId/attended-classes', requireAuth, requireRole('admin'), async (req, res) => {
  res.json(await billable(req.params.parentId));
});

// ADMIN: choose not to charge for a missed session (or 1:1). It leaves the list.
router.post('/parents/:parentId/waive', requireAuth, requireRole('admin'), async (req, res) => {
  const { kind, child_id, class_id, one_on_one_id } = req.body;
  const list = await billable(req.params.parentId);
  const line = list.find((l) => l.kind === kind && Number(l.child_id) === Number(child_id) && Number(kind === 'class' ? l.class_id : l.one_on_one_id) === Number(kind === 'class' ? class_id : one_on_one_id));
  if (!line) return res.status(404).json({ error: 'That session is not waiting to be invoiced' });
  await pool.query('INSERT IGNORE INTO billing_waivers (kind, ref_id, child_id) VALUES (?,?,?)', [kind, kind === 'class' ? line.class_id : line.one_on_one_id, line.child_id]);
  res.json({ success: true });
});

// ---------------------------------------------------------------
// ADMIN: generate ONE consolidated invoice per parent
// body: { items: [{ kind, child_id, class_id | one_on_one_id, description, amount? }, ...] }
// Each line defaults to the session's own price. The admin may override it by sending an amount.
// (No payment gateway - this is a record/notification only, cash payment)
// ---------------------------------------------------------------
router.post('/parents/:parentId/generate', requireAuth, requireRole('admin'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { items } = req.body;
    if (!items || !items.length) return res.status(400).json({ error: 'At least one item is required' });

    const list = await billable(req.params.parentId);
    const validAmount = (v) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;
    const priced = [];
    const seen = new Set();
    for (const i of items) {
      const kind = i.kind === 'one_on_one' ? 'one_on_one' : 'class';
      const key = `${kind}:${Number(i.child_id)}:${Number(kind === 'class' ? i.class_id : i.one_on_one_id)}`;
      const line = list.find((l) => l.key === key);
      if (!line) return res.status(400).json({ error: 'Only sessions that have happened and are not already on an invoice can be invoiced' });
      if (seen.has(key)) return res.status(400).json({ error: 'The same session is listed twice' });
      seen.add(key);
      const amount = validAmount(i.amount) ? Number(i.amount) : Number(line.price || 0);
      if (!(amount > 0)) return res.status(400).json({ error: 'Every line needs an amount above £0.00. Set a price, or type the amount.' });
      priced.push({ kind, child_id: line.child_id, class_id: line.class_id || null, one_on_one_id: line.one_on_one_id || null, description: i.description || line.title, amount });
    }
    const total = priced.reduce((sum, i) => sum + i.amount, 0);

    await conn.beginTransaction();
    const [result] = await conn.query('INSERT INTO invoices (parent_id, total_amount) VALUES (?,?)', [req.params.parentId, total]);
    const invoiceId = result.insertId;
    for (const item of priced) {
      await conn.query(
        `INSERT INTO invoice_items (invoice_id, child_id, class_id, one_on_one_id, description, amount) VALUES (?,?,?,?,?,?)`,
        [invoiceId, item.child_id, item.class_id, item.one_on_one_id, item.description, item.amount]
      );
    }
    await conn.commit();
    const [invoice] = await pool.query('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
    await notifyUser(req.params.parentId, {
      type: 'parent_invoice',
      title: 'You have a new invoice',
      body: `Total £${Number(total).toFixed(2)}`,
      link: '/parent/invoices'
    });
    res.status(201).json(invoice[0]);
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: 'Could not generate invoice', details: err.message });
  } finally {
    conn.release();
  }
});

// ADMIN: mark an unpaid invoice as paid (cash received)
router.post('/:id/mark-paid', requireAuth, requireRole('admin'), async (req, res) => {
  const [r] = await pool.query(`UPDATE invoices SET status = 'paid' WHERE id = ? AND status = 'unpaid'`, [req.params.id]);
  if (!r.affectedRows) return res.status(400).json({ error: 'Only an unpaid invoice can be marked as paid' });
  res.json({ success: true });
});

// ADMIN: undo "paid" (marked by mistake)
router.post('/:id/mark-unpaid', requireAuth, requireRole('admin'), async (req, res) => {
  const [r] = await pool.query(`UPDATE invoices SET status = 'unpaid' WHERE id = ? AND status = 'paid'`, [req.params.id]);
  if (!r.affectedRows) return res.status(400).json({ error: 'Only a paid invoice can be marked unpaid' });
  res.json({ success: true });
});

// ADMIN: cancel an unpaid invoice. Its sessions go back on the list so a corrected invoice can be made.
router.post('/:id/cancel', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM invoices WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Invoice not found' });
  if (rows[0].status !== 'unpaid') return res.status(400).json({ error: 'Only an unpaid invoice can be cancelled. Mark a paid one unpaid first.' });
  await pool.query(`UPDATE invoices SET status = 'cancelled' WHERE id = ?`, [req.params.id]);
  await notifyUser(rows[0].parent_id, {
    type: 'parent_invoice_cancelled',
    title: `Invoice ${invNo(rows[0].id)} has been cancelled`,
    body: 'You do not need to pay it. A corrected invoice may follow.',
    link: '/parent/invoices'
  });
  res.json({ success: true });
});

// ---------------------------------------------------------------
// Shared: list invoices - parent sees their own, admin sees all (or by parent)
// ---------------------------------------------------------------
router.get('/', requireAuth, async (req, res) => {
  let rows;
  if (req.user.role === 'parent') {
    [rows] = await pool.query(`SELECT * FROM invoices WHERE parent_id = ? AND status <> 'cancelled' ORDER BY generated_at DESC`, [req.user.id]);
  } else if (req.user.role === 'admin') {
    const parentId = req.query.parent_id;
    if (parentId) {
      [rows] = await pool.query('SELECT * FROM invoices WHERE parent_id = ? ORDER BY generated_at DESC', [parentId]);
    } else {
      [rows] = await pool.query('SELECT * FROM invoices ORDER BY generated_at DESC');
    }
  } else {
    return res.status(403).json({ error: 'Forbidden' });
  }

  // Attach each invoice's line items so the list can say which child / class it is for
  if (rows.length) {
    const ids = rows.map((r) => r.id);
    const [items] = await pool.query(
      `SELECT ii.id, ii.invoice_id, ii.amount, ii.description, ii.child_id, ii.class_id, ii.one_on_one_id,
              ch.name AS child_name, COALESCE(c.title, o.topic, '1:1 session') AS class_title, COALESCE(c.timing, o.timing) AS class_timing
       FROM invoice_items ii
       LEFT JOIN children ch ON ch.id = ii.child_id
       LEFT JOIN classes c ON c.id = ii.class_id
       LEFT JOIN one_on_one_classes o ON o.id = ii.one_on_one_id
       WHERE ii.invoice_id IN (${ids.map(() => '?').join(',')})
       ORDER BY ch.name, class_timing`,
      ids
    );
    rows = rows.map((r) => ({ ...r, items: items.filter((i) => i.invoice_id === r.id) }));
  }
  res.json(rows);
});

// Invoice detail with line items (parent must own it, admin can view any)
router.get('/:id', requireAuth, async (req, res) => {
  const [invoiceRows] = await pool.query('SELECT * FROM invoices WHERE id = ?', [req.params.id]);
  if (!invoiceRows.length) return res.status(404).json({ error: 'Invoice not found' });
  const invoice = invoiceRows[0];
  if (req.user.role === 'parent' && (invoice.parent_id !== req.user.id || invoice.status === 'cancelled')) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const [items] = await pool.query(
    `SELECT ii.*, ch.name AS child_name, COALESCE(c.title, o.topic, '1:1 session') AS class_title, COALESCE(c.timing, o.timing) AS class_timing
     FROM invoice_items ii
     JOIN children ch ON ch.id = ii.child_id
     LEFT JOIN classes c ON c.id = ii.class_id
     LEFT JOIN one_on_one_classes o ON o.id = ii.one_on_one_id
     WHERE ii.invoice_id = ?`,
    [req.params.id]
  );
  res.json({ ...invoice, items });
});

module.exports = router;
