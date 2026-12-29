const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { notifyUser } = require('../utils/notifications');

const router = express.Router();
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

// Times arrive as UTC "YYYY-MM-DD HH:mm:ss". A session cannot be in the past and cannot end before it starts.
const asUtc = (v) => (v instanceof Date ? v : new Date(String(v).replace(' ', 'T').replace(/Z?$/, 'Z')));
const toSql = (d) => asUtc(d).toISOString().slice(0, 19).replace('T', ' ');
const ukTime = (d) => asUtc(d).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });
const ukDay = (d) => asUtc(d).toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' });

function timeError(timing, end) {
  const start = asUtc(timing);
  if (Number.isNaN(start.getTime())) return 'Enter a valid start time';
  if (start.getTime() < Date.now()) return 'The session cannot be scheduled in the past';
  if (end && asUtc(end) <= start) return 'The end time must be after the start time';
  return null;
}

const priceError = (price) => {
  if (price === undefined || price === null || price === '') return null; // optional: invoiced from the price typed at billing
  const n = Number(price);
  return Number.isFinite(n) && n >= 0 ? null : 'Enter a price of £0 or more';
};

// Does this teacher already have a class or 1:1 overlapping this time? Returns a sentence, or null.
async function teacherClash(teacherId, timing, end, exceptOneOnOne = null) {
  const start = asUtc(timing);
  const finish = end ? asUtc(end) : new Date(start.getTime() + 60 * 60 * 1000);
  const [classes] = await pool.query(
    `SELECT title, timing, COALESCE(end_timing, timing + INTERVAL 90 MINUTE) AS ends FROM classes
     WHERE teacher_id = ? AND status = 'scheduled' AND timing < ? AND COALESCE(end_timing, timing + INTERVAL 90 MINUTE) > ? LIMIT 1`,
    [teacherId, toSql(finish), toSql(start)]
  );
  if (classes.length) return `This teacher already has the class "${classes[0].title}" on ${ukDay(classes[0].timing)}, ${ukTime(classes[0].timing)} to ${ukTime(classes[0].ends)} (UK time).`;
  const [ones] = await pool.query(
    `SELECT topic, timing, COALESCE(end_timing, timing + INTERVAL 60 MINUTE) AS ends FROM one_on_one_classes
     WHERE teacher_id = ? AND status = 'upcoming' AND id <> ? AND timing < ? AND COALESCE(end_timing, timing + INTERVAL 60 MINUTE) > ? LIMIT 1`,
    [teacherId, exceptOneOnOne || 0, toSql(finish), toSql(start)]
  );
  if (ones.length) return `This teacher already has a 1:1 on ${ukDay(ones[0].timing)}, ${ukTime(ones[0].timing)} to ${ukTime(ones[0].ends)} (UK time).`;
  return null;
}

// ADMIN: schedule a 1:1 class for a child with a chosen teacher (teachers can only view them)
router.post('/', requireAuth, requireRole('admin'), async (req, res) => {
  const { child_id, teacher_id, topic, timing, end_timing, notes, price, force } = req.body;
  if (!child_id || !teacher_id || !timing) return res.status(400).json({ error: 'child, teacher and start time are required' });
  const bad = timeError(timing, end_timing) || priceError(price);
  if (bad) return res.status(400).json({ error: bad });
  const [teacher] = await pool.query(`SELECT id FROM users WHERE id = ? AND role = 'teacher' AND removed_at IS NULL`, [teacher_id]);
  if (!teacher.length) return res.status(404).json({ error: 'Teacher not found' });
  const [child] = await pool.query('SELECT id, name, parent_id FROM children WHERE id = ?', [child_id]);
  if (!child.length) return res.status(404).json({ error: 'Child not found' });
  if (!force) {
    const clash = await teacherClash(teacher_id, timing, end_timing);
    if (clash) return res.status(409).json({ error: clash, clash: true });
  }

  const [result] = await pool.query(
    `INSERT INTO one_on_one_classes (child_id, teacher_id, topic, timing, end_timing, notes, price)
     VALUES (?,?,?,?,?,?,?)`,
    [child_id, teacher_id, topic || null, timing, end_timing || null, notes || null, price === '' || price === undefined || price === null ? null : Number(price)]
  );
  if (child[0].parent_id) {
    await notifyUser(child[0].parent_id, {
      type: 'parent_one_on_one',
      title: `1:1 session booked for ${child[0].name}`,
      body: topic || null,
      link: '/parent/one-on-one'
    });
  }
  await notifyUser(teacher_id, {
    type: 'teacher_one_on_one',
    title: `New 1:1 session: ${child[0].name}`,
    body: `${ukDay(timing)}, ${ukTime(timing)} (UK time)`,
    link: '/teacher/one-on-one'
  });
  const [row] = await pool.query('SELECT * FROM one_on_one_classes WHERE id = ?', [result.insertId]);
  res.status(201).json(row[0]);
});

// ADMIN: change a 1:1 session's time, topic, notes, price or teacher. The parent and teacher are told.
router.put('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT o.*, ch.parent_id, ch.name AS child_name FROM one_on_one_classes o JOIN children ch ON ch.id = o.child_id WHERE o.id = ?`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Session not found' });
  const cur = rows[0];
  if (cur.status !== 'upcoming') return res.status(400).json({ error: 'Only an upcoming session can be changed' });
  const timing = req.body.timing || cur.timing;
  const end = req.body.end_timing === undefined ? cur.end_timing : (req.body.end_timing || null);
  const bad = timeError(toSql(timing), end ? toSql(end) : null) || priceError(req.body.price);
  if (bad) return res.status(400).json({ error: bad });
  const teacherId = req.body.teacher_id || cur.teacher_id;
  if (req.body.teacher_id) {
    const [t] = await pool.query(`SELECT id FROM users WHERE id = ? AND role = 'teacher' AND removed_at IS NULL`, [req.body.teacher_id]);
    if (!t.length) return res.status(404).json({ error: 'Teacher not found' });
  }
  if (!req.body.force) {
    const clash = await teacherClash(teacherId, toSql(timing), end ? toSql(end) : null, cur.id);
    if (clash) return res.status(409).json({ error: clash, clash: true });
  }
  const price = req.body.price === undefined ? cur.price : (req.body.price === '' || req.body.price === null ? null : Number(req.body.price));
  await pool.query(
    'UPDATE one_on_one_classes SET teacher_id = ?, topic = ?, timing = ?, end_timing = ?, notes = ?, price = ? WHERE id = ?',
    [teacherId, req.body.topic === undefined ? cur.topic : (req.body.topic || null), timing, end,
     req.body.notes === undefined ? cur.notes : (req.body.notes || null), price, req.params.id]
  );
  if (cur.parent_id) {
    await notifyUser(cur.parent_id, {
      type: 'parent_one_on_one',
      title: `1:1 session for ${cur.child_name} has changed`,
      body: 'Please check the new time on the 1:1 Classes page.',
      link: '/parent/one-on-one'
    });
  }
  await notifyUser(teacherId, {
    type: 'teacher_one_on_one',
    title: `1:1 session changed: ${cur.child_name}`,
    body: `Now ${ukDay(timing)}, ${ukTime(timing)} (UK time)`,
    link: '/teacher/one-on-one'
  });
  res.json({ success: true });
});

// ADMIN: every teacher with how many 1:1 sessions they have in each state
router.get('/admin/teachers', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT u.id, IF(u.removed_at IS NULL, u.name, CONCAT(u.name, ' (removed)')) AS name, u.email,
            COALESCE(SUM(o.status = 'upcoming'), 0) AS upcoming,
            COALESCE(SUM(o.status = 'completed'), 0) AS completed,
            COALESCE(SUM(o.status = 'cancelled'), 0) AS cancelled
     FROM users u LEFT JOIN one_on_one_classes o ON o.teacher_id = u.id
     WHERE u.role = 'teacher' GROUP BY u.id HAVING MAX(u.removed_at) IS NULL OR upcoming > 0 ORDER BY name`
  );
  res.json(rows.map((r) => ({ ...r, upcoming: Number(r.upcoming), completed: Number(r.completed), cancelled: Number(r.cancelled) })));
});

// ADMIN: one teacher's 1:1 sessions
router.get('/admin/teacher/:teacherId', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT o.*, ch.name AS child_name, ch.category, p.name AS parent_name
     FROM one_on_one_classes o
     JOIN children ch ON ch.id = o.child_id
     LEFT JOIN users p ON p.id = ch.parent_id
     WHERE o.teacher_id = ? ORDER BY o.timing DESC`,
    [req.params.teacherId]
  );
  res.json(rows);
});

// PARENT: view 1:1 classes for a child ("1:1 Classes" tab)
router.get('/child/:childId', requireAuth, requireRole('parent', 'teacher', 'admin'), async (req, res) => {
  if (req.user.role === 'parent') {
    const [child] = await pool.query('SELECT * FROM children WHERE id = ? AND parent_id = ?', [
      req.params.childId, req.user.id
    ]);
    if (!child.length) return res.status(403).json({ error: 'Not your child' });
  }
  const [rows] = await pool.query(
    `SELECT o.*, u.name AS teacher_name FROM one_on_one_classes o
     JOIN users u ON u.id = o.teacher_id
     WHERE o.child_id = ? ORDER BY o.timing DESC`,
    [req.params.childId]
  );
  res.json(rows);
});

// TEACHER: their own 1:1 schedule
router.get('/mine', requireAuth, requireRole('teacher'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT o.*, ch.name AS child_name FROM one_on_one_classes o
     JOIN children ch ON ch.id = o.child_id
     WHERE o.teacher_id = ? ORDER BY o.timing ASC`,
    [req.user.id]
  );
  res.json(rows);
});

// Cancel a 1:1 class - parent (24h+ before) or admin. The teacher is told either way.
router.post('/:id/cancel', requireAuth, requireRole('parent', 'admin'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT o.*, ch.parent_id, ch.name AS child_name FROM one_on_one_classes o
     JOIN children ch ON ch.id = o.child_id WHERE o.id = ?`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  const cls = rows[0];

  if (req.user.role === 'parent' && cls.parent_id !== req.user.id) {
    return res.status(403).json({ error: 'Not your child' });
  }

  const msUntilClass = new Date(cls.timing).getTime() - Date.now();
  if (req.user.role === 'parent' && msUntilClass < TWENTY_FOUR_HOURS_MS) {
    return res.status(400).json({ error: 'Cancellation window has passed (must cancel 24h+ before class)' });
  }
  if (cls.status !== 'upcoming') return res.status(400).json({ error: 'Only an upcoming session can be cancelled' });

  await pool.query(`UPDATE one_on_one_classes SET status='cancelled', cancelled_at = UTC_TIMESTAMP() WHERE id = ?`, [
    req.params.id
  ]);
  // Tell the parent when admin cancels (a parent who cancels already knows)
  if (req.user.role === 'admin' && cls.parent_id) {
    await notifyUser(cls.parent_id, {
      type: 'parent_one_on_one',
      title: '1:1 session cancelled',
      body: cls.topic || 'Your 1:1 session has been cancelled by admin.',
      link: '/parent/one-on-one'
    });
  }
  await notifyUser(cls.teacher_id, {
    type: 'teacher_one_on_one',
    title: `1:1 session cancelled: ${cls.child_name}`,
    body: `${ukDay(cls.timing)}, ${ukTime(cls.timing)} (UK time)`,
    link: '/teacher/one-on-one'
  });
  res.json({ success: true });
});

// Mark a 1:1 class complete (teacher). Not before it starts.
router.post('/:id/complete', requireAuth, requireRole('teacher'), async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM one_on_one_classes WHERE id = ? AND teacher_id = ?', [
    req.params.id, req.user.id
  ]);
  if (!rows.length) return res.status(403).json({ error: 'Not your class' });
  if (rows[0].status !== 'upcoming') return res.status(400).json({ error: 'This session is already ' + rows[0].status });
  if (new Date(rows[0].timing).getTime() > Date.now()) return res.status(400).json({ error: 'This session has not started yet, so it cannot be completed' });
  await pool.query(`UPDATE one_on_one_classes SET status='completed' WHERE id = ?`, [req.params.id]);
  res.json({ success: true });
});

module.exports = router;
