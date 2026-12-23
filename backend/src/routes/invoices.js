const express = require('express');
const pool = require('../config/db');
const { notifyUser } = require('../utils/notifications');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// ---------------------------------------------------------------
// ADMIN: list all parents (for the Invoices flow: select a parent)
// ---------------------------------------------------------------
router.get('/parents', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query(`SELECT id, name, email, phone FROM users WHERE role = 'parent'`);
  res.json(rows);
});

// ADMIN: children under a parent -> classes attended per child
router.get('/parents/:parentId/attended-classes', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT cr.id AS registration_id, ch.id AS child_id, ch.name AS child_name,
            c.id AS class_id, c.title, c.timing, c.price, co.name AS course_name
     FROM class_registrations cr
     JOIN children ch ON ch.id = cr.child_id
     JOIN classes c ON c.id = cr.class_id
     JOIN courses co ON co.id = c.course_id
     WHERE ch.parent_id = ? AND cr.status = 'attended' AND cr.present = 1
       AND c.timing <= UTC_TIMESTAMP()
       AND NOT EXISTS (SELECT 1 FROM invoice_items ii WHERE ii.child_id = cr.child_id AND ii.class_id = cr.class_id)
     ORDER BY ch.name, c.timing`,
    [req.params.parentId]
  );
  res.json(rows);
});

// ---------------------------------------------------------------
// ADMIN: generate ONE consolidated invoice per parent
// body: { items: [{ child_id, class_id, description, amount? }, ...] }
// Each line defaults to the class's own price. The admin may override it by sending
// an amount; a missing or invalid amount falls back to the class price.
// (No payment gateway - this is a record/notification only, cash payment)
// ---------------------------------------------------------------
router.post('/parents/:parentId/generate', requireAuth, requireRole('admin'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { items } = req.body;
    if (!items || !items.length) return res.status(400).json({ error: 'At least one item is required' });

    const classIds = [...new Set(items.map((i) => i.class_id))];
    const [priceRows] = await pool.query(
      `SELECT id, price FROM classes WHERE id IN (${classIds.map(() => '?').join(',')})`,
      classIds
    );
    const priceOf = (classId) => Number((priceRows.find((p) => p.id === Number(classId)) || {}).price || 0);
    const validAmount = (v) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0;
    const priced = items.map((i) => ({ ...i, amount: validAmount(i.amount) ? Number(i.amount) : priceOf(i.class_id) }));
    const total = priced.reduce((sum, i) => sum + i.amount, 0);

    // Only classes the child actually attended can be billed
    const [attended] = await pool.query(
      `SELECT cr.child_id, cr.class_id FROM class_registrations cr JOIN children ch ON ch.id = cr.child_id
       JOIN classes c ON c.id = cr.class_id
       WHERE ch.parent_id = ? AND cr.status = 'attended' AND cr.present = 1 AND c.timing <= UTC_TIMESTAMP()
         AND NOT EXISTS (SELECT 1 FROM invoice_items ii WHERE ii.child_id = cr.child_id AND ii.class_id = cr.class_id)`,
      [req.params.parentId]
    );
    const wasThere = new Set(attended.map((a) => `${a.child_id}:${a.class_id}`));
    if (priced.some((i) => !wasThere.has(`${Number(i.child_id)}:${Number(i.class_id)}`))) {
      return res.status(400).json({ error: 'Only classes the child attended, that have not been invoiced already, can be invoiced' });
    }
    if (new Set(priced.map((i) => `${i.child_id}:${i.class_id}`)).size !== priced.length) {
      return res.status(400).json({ error: 'The same class is listed twice' });
    }
    if (priced.some((i) => !(i.amount > 0))) {
      return res.status(400).json({ error: 'Every line needs an amount above £0.00. Set a price on the class, or type the amount.' });
    }

    await conn.beginTransaction();
    const [result] = await conn.query(
      'INSERT INTO invoices (parent_id, total_amount) VALUES (?,?)',
      [req.params.parentId, total]
    );
    const invoiceId = result.insertId;
    for (const item of priced) {
      await conn.query(
        `INSERT INTO invoice_items (invoice_id, child_id, class_id, description, amount)
         VALUES (?,?,?,?,?)`,
        [invoiceId, item.child_id, item.class_id, item.description || null, item.amount || 0]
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

// ADMIN: mark an invoice as paid (cash received)
router.post('/:id/mark-paid', requireAuth, requireRole('admin'), async (req, res) => {
  await pool.query(`UPDATE invoices SET status = 'paid' WHERE id = ?`, [req.params.id]);
  res.json({ success: true });
});

// ---------------------------------------------------------------
// Shared: list invoices - parent sees their own, admin sees all (or by parent)
// ---------------------------------------------------------------
router.get('/', requireAuth, async (req, res) => {
  let rows;
  if (req.user.role === 'parent') {
    [rows] = await pool.query('SELECT * FROM invoices WHERE parent_id = ? ORDER BY generated_at DESC', [
      req.user.id
    ]);
  } else if (req.user.role === 'admin') {
    const parentId = req.query.parent_id;
    if (parentId) {
      [rows] = await pool.query('SELECT * FROM invoices WHERE parent_id = ? ORDER BY generated_at DESC', [
        parentId
      ]);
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
      `SELECT ii.id, ii.invoice_id, ii.amount, ii.description, ii.child_id, ii.class_id,
              ch.name AS child_name, c.title AS class_title, c.timing AS class_timing
       FROM invoice_items ii
       LEFT JOIN children ch ON ch.id = ii.child_id
       LEFT JOIN classes c ON c.id = ii.class_id
       WHERE ii.invoice_id IN (${ids.map(() => '?').join(',')})
       ORDER BY ch.name, c.timing`,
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
  if (req.user.role === 'parent' && invoice.parent_id !== req.user.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const [items] = await pool.query(
    `SELECT ii.*, ch.name AS child_name, c.title AS class_title, c.timing AS class_timing
     FROM invoice_items ii
     JOIN children ch ON ch.id = ii.child_id
     JOIN classes c ON c.id = ii.class_id
     WHERE ii.invoice_id = ?`,
    [req.params.id]
  );
  res.json({ ...invoice, items });
});

module.exports = router;
