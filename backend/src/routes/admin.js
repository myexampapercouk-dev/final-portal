const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { notifyUser, adminOnlyClause } = require('../utils/notifications');
const { sendFeedbackReadyEmail, sendChildLinkedEmail, sendParentCreatedEmail } = require('../utils/mailer');

const { createPasswordLink } = require('../utils/passwordLinks');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

// Who has admin access (shown on the add-admin page)
router.get('/admins', async (req, res) => {
  const [rows] = await pool.query(`SELECT id, name, email FROM users WHERE role = 'admin' AND removed_at IS NULL ORDER BY id`);
  res.json(rows);
});

// "Tutors" menu - list all teachers
router.get('/teachers', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT id, name, email, phone, created_at FROM users WHERE role = 'teacher' AND removed_at IS NULL ORDER BY name`
  );
  res.json(rows);
});

// Edit a teacher's details. Their classes are not touched.
router.put('/teachers/:id', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim();
  const phone = String(req.body.phone || '').trim();
  if (!name || !email) return res.status(400).json({ error: 'Name and email are required' });
  const [clash] = await pool.query('SELECT id FROM users WHERE email = ? AND id <> ?', [email, req.params.id]);
  if (clash.length) return res.status(409).json({ error: 'That email is already used by another account' });
  const [result] = await pool.query(
    `UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ? AND role = 'teacher' AND removed_at IS NULL`,
    [name, email, phone || null, req.params.id]
  );
  if (!result.affectedRows) return res.status(404).json({ error: 'Teacher not found' });
  res.json({ success: true });
});

// Removing a teacher ends their access but keeps the row, so their classes, bookings, registers
// and feedback are never deleted. The email is freed so it can be added again.
router.delete('/teachers/:id', async (req, res) => {
  await pool.query(
    `UPDATE users SET removed_at = UTC_TIMESTAMP(), email = CONCAT('removed-', id, '-', LEFT(email, 120)), password_hash = '!'
     WHERE id = ? AND role = 'teacher' AND removed_at IS NULL`,
    [req.params.id]
  );
  res.json({ success: true });
});

// "Parents" menu - view all parents and their associated children
router.get('/parents', async (req, res) => {
  // ?q= searches name, email and phone (used by the parent picker)
  const q = String(req.query.q || '').trim();
  if (req.query.q !== undefined) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const [found] = await pool.query(
      `SELECT id, name, email, phone FROM users WHERE role = 'parent' AND (name LIKE ? OR email LIKE ? OR phone LIKE ?)
       ORDER BY name LIMIT 20`,
      [like, like, like]
    );
    return res.json(found);
  }
  const [parents] = await pool.query(`SELECT id, name, email, phone FROM users WHERE role = 'parent'`);
  const [children] = await pool.query('SELECT * FROM children WHERE removed_at IS NULL');
  res.json(parents.map((p) => ({ ...p, children: children.filter((c) => c.parent_id === p.id) })));
});

// ---------------------------------------------------------------
// "Students" menu - every child with the parent they belong to.
// ?filter=new returns only children that have no parent linked yet
// (the ones a teacher added).
// ---------------------------------------------------------------
router.get('/students', async (req, res) => {
  const onlyNew = req.query.filter === 'new';
  const [rows] = await pool.query(
    `SELECT ch.id, ch.name, ch.category, ch.dob, ch.parent_id, ch.created_at,
            ch.removed_at, u.name AS parent_name, u.email AS parent_email,
            t.name AS added_by_teacher
     FROM children ch
     LEFT JOIN users u ON u.id = ch.parent_id
     LEFT JOIN users t ON t.id = ch.added_by_teacher_id
     ${onlyNew ? 'WHERE ch.parent_id IS NULL' : ''}
     ORDER BY (ch.parent_id IS NULL) DESC, ch.created_at DESC`
  );
  res.json(rows);
});

async function resolveNewChildNotifications(childId) {
  await pool.query(
    `UPDATE notifications SET status = 'done' WHERE type = 'new_child' AND ref_id = ? AND status = 'open'`,
    [childId]
  );
}

// One child with every detail (allergies, date of birth, school, emergency contact ...)
router.get('/students/:id', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT ch.*, u.name AS parent_name, u.email AS parent_email, u.phone AS parent_phone, t.name AS added_by_teacher
     FROM children ch LEFT JOIN users u ON u.id = ch.parent_id LEFT JOIN users t ON t.id = ch.added_by_teacher_id WHERE ch.id = ?`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Student not found' });
  res.json(rows[0]);
});

// Add a student directly (optionally under a parent)
router.post('/students', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const { category, dob, parent_id } = req.body;
  if (!name || !category) return res.status(400).json({ error: 'Name and category are required' });
  if (!['7+', '8+', '9+', '10+', '11+', '13+'].includes(category)) return res.status(400).json({ error: 'Invalid category' });
  if (parent_id) {
    const [p] = await pool.query(`SELECT id FROM users WHERE id = ? AND role = 'parent'`, [parent_id]);
    if (!p.length) return res.status(404).json({ error: 'Parent not found' });
  }
  const [r] = await pool.query(
    `INSERT INTO children (parent_id, name, dob, school, emergency_contact, target_exam, allergies, category) VALUES (?,?,?,?,?,?,?,?)`,
    [parent_id || null, name, dob || null, req.body.school || null, req.body.emergency_contact || null, req.body.target_exam || null, req.body.allergies || null, category]
  );
  res.status(201).json({ id: r.insertId });
});

// Link a child to an existing parent
router.put('/students/:id/parent', async (req, res) => {
  const { parent_id } = req.body;
  const [parents] = await pool.query(`SELECT id, name, email FROM users WHERE id = ? AND role = 'parent'`, [parent_id]);
  if (!parents.length) return res.status(404).json({ error: 'Parent not found' });
  const [existing] = await pool.query('SELECT name, category, parent_id FROM children WHERE id = ?', [req.params.id]);
  if (!existing.length) return res.status(404).json({ error: 'Student not found' });
  await pool.query('UPDATE children SET parent_id = ? WHERE id = ?', [parent_id, req.params.id]);
  await resolveNewChildNotifications(req.params.id);

  // Let the parent know the child now appears on their account (not when nothing changed)
  if (Number(existing[0].parent_id) !== Number(parent_id)) {
    const [allChildren] = await pool.query('SELECT name, category FROM children WHERE parent_id = ? ORDER BY name', [parent_id]);
    await sendChildLinkedEmail(parents[0].email, {
      parentName: parents[0].name,
      childName: existing[0].name,
      category: existing[0].category,
      children: allChildren
    });
    await notifyUser(parents[0].id, {
      type: 'parent_child_linked',
      title: `${existing[0].name} has been added to your account`,
      body: 'You can now book classes and see their progress.',
      link: '/parent/children'
    });
  }
  res.json({ success: true });
});

// Create a parent on their own (no child yet). They choose their password from an emailed link.
router.post('/parents', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim();
    const phone = String(req.body.phone || '').trim();
    if (!name || !email) return res.status(400).json({ error: 'Name and email are required' });
    const [existing] = await pool.query('SELECT id FROM users WHERE LOWER(email) = ?', [email.toLowerCase()]);
    if (existing.length) return res.status(409).json({ error: 'Email already registered' });
    const hash = await bcrypt.hash(require('crypto').randomBytes(32).toString('hex'), 10);
    const [created] = await pool.query('INSERT INTO users (role, name, email, phone, password_hash) VALUES (?,?,?,?,?)', ['parent', name, email, phone || null, hash]);
    const setPasswordLink = await createPasswordLink(created.insertId, 7 * 24 * 60 * 60 * 1000);
    const sent = (await sendParentCreatedEmail(email, { parentName: name, children: [], setPasswordLink })).delivered;
    res.status(201).json({ id: created.insertId, name, email, emailSent: sent });
  } catch (err) {
    res.status(500).json({ error: 'Could not create parent', details: err.message });
  }
});

// Create a brand-new parent account and link the child to it in one step
router.post('/students/:id/create-parent', async (req, res) => {
  try {
    const { name, email, phone } = req.body;
    if (!name || !email) {
      return res.status(400).json({ error: 'name and email are required' });
    }
    const [child] = await pool.query('SELECT id, name, category FROM children WHERE id = ?', [req.params.id]);
    if (!child.length) return res.status(404).json({ error: 'Student not found' });
    const [existing] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length) return res.status(409).json({ error: 'Email already registered' });

    // No password is typed or emailed: the parent chooses their own from the emailed link
    const hash = await bcrypt.hash(require('crypto').randomBytes(32).toString('hex'), 10);
    const [created] = await pool.query(
      'INSERT INTO users (role, name, email, phone, password_hash) VALUES (?,?,?,?,?)',
      ['parent', name, email, phone || null, hash]
    );
    await pool.query('UPDATE children SET parent_id = ? WHERE id = ?', [created.insertId, req.params.id]);
    await resolveNewChildNotifications(req.params.id);

    // Welcome the new parent and tell them which child is on their account
    const [allChildren] = await pool.query('SELECT name, category FROM children WHERE parent_id = ? ORDER BY name', [created.insertId]);
    const setPasswordLink = await createPasswordLink(created.insertId, 7 * 24 * 60 * 60 * 1000);
    await sendParentCreatedEmail(email, { parentName: name, childName: child[0].name, category: child[0].category, children: allChildren, setPasswordLink });
    await notifyUser(created.insertId, {
      type: 'parent_child_linked',
      title: `${child[0].name} has been added to your account`,
      body: 'You can now book classes and see their progress.',
      link: '/parent/children'
    });
    res.status(201).json({ id: created.insertId, name, email });
  } catch (err) {
    res.status(500).json({ error: 'Could not create parent', details: err.message });
  }
});

// ---------------------------------------------------------------
// Notification bell
// ---------------------------------------------------------------
router.get('/notifications', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT * FROM notifications WHERE status = 'open'${adminOnlyClause()} ORDER BY created_at DESC LIMIT 50`
  );
  res.json(rows);
});

router.post('/notifications/done-all', async (req, res) => {
  const [r] = await pool.query(`UPDATE notifications SET status = 'done' WHERE status = 'open'${adminOnlyClause()}`);
  res.json({ success: true, cleared: r.affectedRows });
});

router.post('/notifications/:id/done', async (req, res) => {
  await pool.query(`UPDATE notifications SET status = 'done' WHERE id = ?`, [req.params.id]);
  res.json({ success: true });
});

router.post('/notifications/:id/dismiss', async (req, res) => {
  await pool.query(`UPDATE notifications SET status = 'dismissed' WHERE id = ?`, [req.params.id]);
  res.json({ success: true });
});

// ---------------------------------------------------------------
// Feedback approval: parents only see a class's feedback once admin approves it
// ---------------------------------------------------------------
router.get('/classes/:id/feedback-review', async (req, res) => {
  const [classes] = await pool.query(
    `SELECT c.id, c.title, c.timing, c.feedback_status, co.name AS course_name, u.name AS teacher_name
     FROM classes c
     JOIN courses co ON co.id = c.course_id
     LEFT JOIN users u ON u.id = c.teacher_id
     WHERE c.id = ?`,
    [req.params.id]
  );
  if (!classes.length) return res.status(404).json({ error: 'Class not found' });

  const [students] = await pool.query(
    `SELECT cr.id AS registration_id, ch.name AS child_name, ch.category, u.name AS parent_name
     FROM class_registrations cr
     JOIN children ch ON ch.id = cr.child_id
     LEFT JOIN users u ON u.id = ch.parent_id
     WHERE cr.class_id = ? AND cr.present = 1 AND cr.status <> 'cancelled'
     ORDER BY ch.name`,
    [req.params.id]
  );
  const [feedback] = await pool.query(
    `SELECT f.id, f.registration_id, f.subject, f.content
     FROM feedback f JOIN class_registrations cr ON cr.id = f.registration_id
     WHERE cr.class_id = ? ORDER BY f.id`,
    [req.params.id]
  );
  res.json({
    ...classes[0],
    students: students.map((s) => ({ ...s, feedback: feedback.filter((f) => f.registration_id === s.registration_id) }))
  });
});

// Admin can correct a remark during review
router.put('/feedback/:id', async (req, res) => {
  const { content } = req.body;
  if (!content || !content.trim()) return res.status(400).json({ error: 'content is required' });
  const [result] = await pool.query('UPDATE feedback SET content = ? WHERE id = ?', [content.trim(), req.params.id]);
  if (!result.affectedRows) return res.status(404).json({ error: 'Feedback not found' });
  res.json({ success: true });
});

router.post('/classes/:id/approve-feedback', async (req, res) => {
  const [classes] = await pool.query('SELECT * FROM classes WHERE id = ?', [req.params.id]);
  if (!classes.length) return res.status(404).json({ error: 'Class not found' });
  if (classes[0].feedback_status === 'approved') return res.status(400).json({ error: 'Already approved' });
  if (classes[0].feedback_status !== 'pending') {
    return res.status(400).json({ error: 'The teacher has not completed this class yet' });
  }

  await pool.query(`UPDATE classes SET feedback_status = 'approved' WHERE id = ?`, [req.params.id]);
  await pool.query(
    `UPDATE notifications SET status = 'done' WHERE type IN ('feedback_approval','feedback_reminder') AND ref_id = ? AND status = 'open'`,
    [req.params.id]
  );

  // One email per parent, per child that was present (children without a parent are skipped)
  const [recipients] = await pool.query(
    `SELECT u.id AS parent_id, ch.name AS child_name, u.name AS parent_name, u.email AS parent_email
     FROM class_registrations cr
     JOIN children ch ON ch.id = cr.child_id
     JOIN users u ON u.id = ch.parent_id
     WHERE cr.class_id = ? AND cr.present = 1 AND cr.status <> 'cancelled'`,
    [req.params.id]
  );
  for (const r of recipients) {
    await sendFeedbackReadyEmail(r.parent_email, {
      parentName: r.parent_name,
      childName: r.child_name,
      className: classes[0].title
    });
    await notifyUser(r.parent_id, {
      type: 'parent_feedback_ready',
      title: `Feedback ready for ${r.child_name}`,
      body: classes[0].title,
      link: '/parent'
    });
  }
  res.json({ success: true, notified: recipients.length });
});

module.exports = router;
