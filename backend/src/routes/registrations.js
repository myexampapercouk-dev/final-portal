const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { notifyAdmin, notifyUser } = require('../utils/notifications');
const { remarkTooShort, remarkError } = require('../utils/words');
const { sendClassCompletedEmail } = require('../utils/mailer');
const { startApprovalClock } = require('../utils/feedbackReminders');

const router = express.Router();
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
// A class can be completed (and so billed) only once it has started
const notStartedYet = (cls) => new Date(cls.timing).getTime() > Date.now();
const NOT_STARTED = 'This class has not started yet, so it cannot be completed';

async function assertChildOwnership(childId, parentId) {
  const [rows] = await pool.query('SELECT * FROM children WHERE id = ? AND parent_id = ? AND removed_at IS NULL', [childId, parentId]);
  return rows[0] || null;
}

// ---------------------------------------------------------------
// PARENT: register a child for a class ("Upcoming Classes" -> register for more)
// ---------------------------------------------------------------
router.post('/', requireAuth, requireRole('parent'), async (req, res) => {
  try {
    const { class_id, child_id, confirm_overlap } = req.body;
    const child = await assertChildOwnership(child_id, req.user.id);
    if (!child) return res.status(403).json({ error: 'Not your child' });

    const [classRows] = await pool.query(
      `SELECT c.*, GROUP_CONCAT(cc.category) AS cats FROM classes c
       JOIN class_categories cc ON cc.class_id = c.id
       WHERE c.id = ? GROUP BY c.id`,
      [class_id]
    );
    if (!classRows.length) return res.status(404).json({ error: 'Class not found' });
    const cls = classRows[0];
    if (!cls.cats.split(',').includes(child.category)) {
      return res.status(403).json({ error: 'This class is not available for this child\'s category' });
    }
    if (cls.status !== 'scheduled' || new Date(cls.timing).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'This class has already taken place, so it cannot be booked' });
    }

    // Places are limited
    if (cls.capacity) {
      const [[n]] = await pool.query(`SELECT COUNT(*) AS n FROM class_registrations WHERE class_id = ? AND child_id <> ? AND status IN ('upcoming','attended')`, [class_id, child_id]);
      if (n.n >= cls.capacity) return res.status(409).json({ error: 'This class is full', full: true });
    }

    // Warn if the child is already booked on a class at the same time
    if (!confirm_overlap) {
      const [clash] = await pool.query(
        `SELECT c.title FROM class_registrations cr
         JOIN classes c ON c.id = cr.class_id
         JOIN classes t ON t.id = ?
         WHERE cr.child_id = ? AND cr.status = 'upcoming' AND c.status = 'scheduled' AND c.id <> t.id
           AND c.timing < COALESCE(t.end_timing, t.timing + INTERVAL 90 MINUTE)
           AND COALESCE(c.end_timing, c.timing + INTERVAL 90 MINUTE) > t.timing
         LIMIT 1`,
        [class_id, child_id]
      );
      if (clash.length) {
        return res.status(409).json({ error: `${child.name} is already booked on "${clash[0].title}" at this time.`, overlap: true });
      }
    }

    // A booking that was cancelled earlier can be made again
    const [again] = await pool.query(
      `UPDATE class_registrations SET status = 'upcoming', present = NULL, walk_in = 0, cancelled_at = NULL
       WHERE class_id = ? AND child_id = ? AND status = 'cancelled'`,
      [class_id, child_id]
    );
    if (!again.affectedRows) {
      await pool.query(
        'INSERT INTO class_registrations (class_id, child_id, status) VALUES (?,?,\'upcoming\')',
        [class_id, child_id]
      );
    }
    const [row] = await pool.query('SELECT * FROM class_registrations WHERE class_id = ? AND child_id = ?', [class_id, child_id]);
    await notifyUser(req.user.id, {
      type: 'parent_booking',
      title: `Booking confirmed for ${child.name}`,
      body: cls.title,
      link: '/parent/upcoming'
    });
    res.status(201).json(row[0]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Child already registered for this class' });
    }
    res.status(500).json({ error: 'Registration failed', details: err.message });
  }
});

// ---------------------------------------------------------------
// PARENT/TEACHER: cancel a registration (only allowed up to 24h before class time)
// ---------------------------------------------------------------
router.post('/:id/cancel', requireAuth, requireRole('parent', 'teacher'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT cr.*, c.timing, c.teacher_id, ch.parent_id
     FROM class_registrations cr
     JOIN classes c ON c.id = cr.class_id
     JOIN children ch ON ch.id = cr.child_id
     WHERE cr.id = ?`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Registration not found' });
  const reg = rows[0];

  if (req.user.role === 'parent' && reg.parent_id !== req.user.id) {
    return res.status(403).json({ error: 'Not your child\'s registration' });
  }
  if (req.user.role === 'teacher' && reg.teacher_id !== req.user.id) {
    return res.status(403).json({ error: 'Not your class' });
  }

  const msUntilClass = new Date(reg.timing).getTime() - Date.now();
  if (msUntilClass < TWENTY_FOUR_HOURS_MS) {
    return res.status(400).json({ error: 'Cancellation window has passed (must cancel 24h+ before class)' });
  }

  await pool.query(
    `UPDATE class_registrations SET status='cancelled', cancelled_at = UTC_TIMESTAMP() WHERE id = ?`,
    [req.params.id]
  );
  // The old "Booking confirmed" notice is replaced by a "Booking cancelled" one
  const [info] = await pool.query(
    `SELECT c.title, ch.name AS child_name, ch.parent_id FROM class_registrations cr
     JOIN classes c ON c.id = cr.class_id JOIN children ch ON ch.id = cr.child_id WHERE cr.id = ?`,
    [req.params.id]
  );
  if (info.length && info[0].parent_id) {
    await pool.query(`UPDATE notifications SET status = 'done' WHERE user_id = ? AND type = 'parent_booking' AND body = ? AND title LIKE ? AND status = 'open'`,
      [info[0].parent_id, info[0].title, `%${info[0].child_name}`]);
    await notifyUser(info[0].parent_id, {
      type: 'parent_booking_cancelled',
      title: `Booking cancelled for ${info[0].child_name}`,
      body: info[0].title,
      link: '/parent/upcoming'
    });
  }
  res.json({ success: true });
});

// ---------------------------------------------------------------
// PARENT: per-child tab data
// ---------------------------------------------------------------
router.get('/child/:childId/upcoming', requireAuth, requireRole('parent'), async (req, res) => {
  const child = await assertChildOwnership(req.params.childId, req.user.id);
  if (!child) return res.status(403).json({ error: 'Not your child' });
  const [rows] = await pool.query(
    `SELECT cr.*, c.title, c.timing, c.end_timing, c.venue, c.price, IF(u.removed_at IS NULL, u.name, NULL) AS teacher_name, co.name AS course_name
     FROM class_registrations cr
     JOIN classes c ON c.id = cr.class_id
     JOIN courses co ON co.id = c.course_id
     JOIN users u ON u.id = c.teacher_id
     WHERE cr.child_id = ? AND cr.status = 'upcoming' AND c.status = 'scheduled'
       AND COALESCE(c.end_timing, c.timing + INTERVAL 90 MINUTE) > UTC_TIMESTAMP()
     ORDER BY c.timing ASC`,
    [req.params.childId]
  );
  res.json(rows);
});

router.get('/child/:childId/attended', requireAuth, requireRole('parent'), async (req, res) => {
  const child = await assertChildOwnership(req.params.childId, req.user.id);
  if (!child) return res.status(403).json({ error: 'Not your child' });
  const [rows] = await pool.query(
    `SELECT cr.*, c.title, c.timing, c.end_timing, c.venue, c.price, IF(u.removed_at IS NULL, u.name, NULL) AS teacher_name, co.name AS course_name
     FROM class_registrations cr
     JOIN classes c ON c.id = cr.class_id
     JOIN courses co ON co.id = c.course_id
     JOIN users u ON u.id = c.teacher_id
     WHERE cr.child_id = ? AND cr.status = 'attended' AND cr.present = 1
     ORDER BY c.timing DESC`,
    [req.params.childId]
  );
  res.json(rows);
});

// ---------------------------------------------------------------
// TEACHER: class roster - ALL children in this class's category,
// whether or not they're registered. Unregistered children still show up
// (as "not registered") so a teacher can mark a walk-in present, which
// auto-registers them below.
// ---------------------------------------------------------------
router.get('/class/:classId', requireAuth, requireRole('teacher', 'admin'), async (req, res) => {
  // Any teacher can open any class (view only); only the class's own teacher can change it
  const [rows] = await pool.query(
    `SELECT ch.id AS child_id, ch.name AS child_name, ch.category, ch.allergies, ch.dob, ch.target_exam, ch.school, ch.emergency_contact,
            u.name AS parent_name, cr.id AS registration_id, cr.status, cr.present, cr.walk_in
     FROM children ch
     LEFT JOIN users u ON u.id = ch.parent_id
     LEFT JOIN class_registrations cr
       ON cr.child_id = ch.id AND cr.class_id = ? AND cr.status != 'cancelled'
     WHERE ch.category IN (
       SELECT category FROM class_categories WHERE class_id = ?
     ) AND (ch.removed_at IS NULL OR cr.id IS NOT NULL)
     ORDER BY ch.name`,
    [req.params.classId, req.params.classId]
  );
  res.json(rows);
});

// ---------------------------------------------------------------
// TEACHER: mark attendance for the full roster.
// body: { attendance: [{ child_id, registration_id, present: true/false }, ...] }
// - registration_id present -> updates that registration's present flag
// - registration_id null + present=true -> auto-registers the child as a
//   walk-in (status 'upcoming', present=1) so it behaves identically to a
//   normally-registered child from here on (feedback, Complete Class, etc.)
// - registration_id null + present=false -> no-op, stays unregistered
// ---------------------------------------------------------------
router.post('/class/:classId/attendance', requireAuth, requireRole('teacher'), async (req, res) => {
  const [cls] = await pool.query('SELECT * FROM classes WHERE id = ? AND teacher_id = ?', [
    req.params.classId, req.user.id
  ]);
  if (!cls.length) return res.status(403).json({ error: 'Not your class' });
  if (cls[0].feedback_status !== 'none') return res.status(400).json({ error: 'This class has been completed, so the register can no longer be changed' });

  const { attendance } = req.body; // array
  for (const entry of attendance) {
    if (entry.registration_id) {
      const [[reg]] = await pool.query('SELECT id, walk_in FROM class_registrations WHERE id = ? AND class_id = ?', [entry.registration_id, req.params.classId]);
      if (!reg) continue;
      if (!entry.present && reg.walk_in) {
        // A child the teacher ticked who never booked: un-ticking takes them off the class again
        const [fb] = await pool.query('SELECT id FROM feedback WHERE registration_id = ? LIMIT 1', [reg.id]);
        if (!fb.length) {
          await pool.query('DELETE FROM class_registrations WHERE id = ?', [reg.id]);
          continue;
        }
      }
      await pool.query('UPDATE class_registrations SET present = ? WHERE id = ? AND class_id = ?', [
        entry.present ? 1 : 0, entry.registration_id, req.params.classId
      ]);
    } else if (entry.present) {
      const [[prev]] = await pool.query('SELECT status FROM class_registrations WHERE class_id = ? AND child_id = ?', [req.params.classId, entry.child_id]);
      await pool.query(
        `INSERT INTO class_registrations (class_id, child_id, status, present, walk_in)
         VALUES (?, ?, 'upcoming', 1, 1)
         ON DUPLICATE KEY UPDATE present = 1, walk_in = IF(status = 'cancelled', 1, walk_in), status = IF(status = 'cancelled', 'upcoming', status)`,
        [req.params.classId, entry.child_id]
      );
      // The parent is told a class has been added for their child
      if (!prev || prev.status === 'cancelled') {
        const [[kid]] = await pool.query('SELECT name, parent_id FROM children WHERE id = ?', [entry.child_id]);
        if (kid && kid.parent_id) {
          await notifyUser(kid.parent_id, {
            type: 'parent_booking',
            title: `${kid.name} was added to a class by the teacher`,
            body: cls[0].title,
            link: '/parent/upcoming'
          });
        }
      }
    }
  }
  res.json({ success: true });
});

// ---------------------------------------------------------------
// TEACHER: add feedback for a present student
// ---------------------------------------------------------------
router.post('/:registrationId/feedback', requireAuth, requireRole('teacher'), async (req, res) => {
  const { content, subject } = req.body;
  if (remarkTooShort(content)) return res.status(400).json({ error: remarkError(content) });
  const [rows] = await pool.query(
    `SELECT cr.*, c.teacher_id FROM class_registrations cr
     JOIN classes c ON c.id = cr.class_id WHERE cr.id = ?`,
    [req.params.registrationId]
  );
  if (!rows.length) return res.status(404).json({ error: 'Registration not found' });
  const reg = rows[0];
  if (reg.teacher_id !== req.user.id) return res.status(403).json({ error: 'Not your class' });
  if (!reg.present) return res.status(400).json({ error: 'Can only give feedback to students marked present' });
  const [lock] = await pool.query('SELECT feedback_status FROM classes WHERE id = ?', [reg.class_id]);
  if (lock[0].feedback_status !== 'none') return res.status(400).json({ error: 'This class has been completed, so remarks can no longer be added. Ask admin to change them.' });

  const [result] = await pool.query(
    'INSERT INTO feedback (registration_id, subject, teacher_id, content) VALUES (?,?,?,?)',
    [req.params.registrationId, subject || null, req.user.id, content]
  );
  const [row] = await pool.query('SELECT * FROM feedback WHERE id = ?', [result.insertId]);
  res.status(201).json(row[0]);
});

router.get('/class/:classId/feedback', requireAuth, requireRole('teacher', 'admin'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT f.*, cr.child_id, ch.name AS child_name
     FROM feedback f
     JOIN class_registrations cr ON cr.id = f.registration_id
     JOIN children ch ON ch.id = cr.child_id
     WHERE cr.class_id = ?`,
    [req.params.classId]
  );
  res.json(rows);
});

// ---------------------------------------------------------------
// TEACHER: "Complete Class" - marks class attended, reflects to parent/admin
// ---------------------------------------------------------------
router.post('/class/:classId/complete', requireAuth, requireRole('teacher'), async (req, res) => {
  const [cls] = await pool.query('SELECT * FROM classes WHERE id = ? AND teacher_id = ?', [
    req.params.classId, req.user.id
  ]);
  if (!cls.length) return res.status(403).json({ error: 'Not your class' });
  if (notStartedYet(cls[0])) return res.status(400).json({ error: NOT_STARTED });

  await pool.query('UPDATE classes SET status = \'completed\' WHERE id = ?', [req.params.classId]);
  // All non-cancelled registrations for this class flip to "attended" for the parent-facing tab
  await pool.query(
    `UPDATE class_registrations SET status = 'attended' WHERE class_id = ? AND status = 'upcoming'`,
    [req.params.classId]
  );
  res.json({ success: true });
});

// ---------------------------------------------------------------
// TEACHER: edit one of their remarks. Allowed until admin approves the class
// feedback (admin can still correct remarks from the approval screen).
// ---------------------------------------------------------------
router.put('/feedback/:id', requireAuth, requireRole('teacher'), async (req, res) => {
  const { content } = req.body;
  if (!content || !content.trim()) return res.status(400).json({ error: 'content is required' });
  if (remarkTooShort(content)) return res.status(400).json({ error: remarkError(content) });
  const [rows] = await pool.query(
    `SELECT f.id, f.teacher_id, c.feedback_status
     FROM feedback f
     JOIN class_registrations cr ON cr.id = f.registration_id
     JOIN classes c ON c.id = cr.class_id
     WHERE f.id = ?`,
    [req.params.id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Feedback not found' });
  if (rows[0].teacher_id !== req.user.id) return res.status(403).json({ error: 'Not your feedback' });
  if (rows[0].feedback_status !== 'none') {
    return res.status(400).json({ error: 'This class has been completed, so remarks can no longer be edited - ask admin to change them' });
  }
  await pool.query('UPDATE feedback SET content = ? WHERE id = ?', [content.trim(), req.params.id]);
  res.json({ success: true });
});

// ---------------------------------------------------------------
// PARENT: feedback for their child - only from classes where admin has approved it
// ---------------------------------------------------------------
router.get('/child/:childId/feedback', requireAuth, requireRole('parent'), async (req, res) => {
  try {
  const child = await assertChildOwnership(req.params.childId, req.user.id);
  if (!child) return res.status(403).json({ error: 'Not your child' });
  const [rows] = await pool.query(
    `SELECT f.id, f.subject, f.content, f.created_at,
            c.id AS class_id, c.title AS class_title, c.timing, u.name AS teacher_name
     FROM feedback f
     JOIN class_registrations cr ON cr.id = f.registration_id
     JOIN classes c ON c.id = cr.class_id
     JOIN users u ON u.id = f.teacher_id
     WHERE cr.child_id = ? AND c.feedback_status = 'approved'
     ORDER BY c.timing DESC, f.id ASC`,
    [req.params.childId]
  );
  res.json(rows);
  } catch (err) {
    console.error('[PARENT FEEDBACK]', err.message);
    res.status(500).json({ error: 'Could not load feedback', details: err.message });
  }
});

// ---------------------------------------------------------------
// TEACHER: "Complete class". Every present student needs at least one remark.
// The class is marked completed and goes to admin for approval - parents are
// only emailed a "class completed" note; they cannot see the feedback (and get
// the feedback email) until admin approves it.
// ---------------------------------------------------------------
router.post('/class/:classId/submit-feedback', requireAuth, requireRole('teacher'), async (req, res) => {
  const [cls] = await pool.query('SELECT * FROM classes WHERE id = ? AND teacher_id = ?', [
    req.params.classId, req.user.id
  ]);
  if (!cls.length) return res.status(403).json({ error: 'Not your class' });
  if (notStartedYet(cls[0])) return res.status(400).json({ error: NOT_STARTED });
  if (cls[0].feedback_status !== 'none') {
    return res.status(400).json({ error: 'This class has already been completed' });
  }

  const [present] = await pool.query(
    `SELECT cr.id AS registration_id, ch.name AS child_name, ch.parent_id,
            u.name AS parent_name, u.email AS parent_email
     FROM class_registrations cr
     JOIN children ch ON ch.id = cr.child_id
     LEFT JOIN users u ON u.id = ch.parent_id
     WHERE cr.class_id = ? AND cr.present = 1 AND cr.status <> 'cancelled'`,
    [req.params.classId]
  );
  if (!present.length) return res.status(400).json({ error: 'No students marked present' });

  const [feedbackRows] = await pool.query(
    `SELECT f.registration_id FROM feedback f
     JOIN class_registrations cr ON cr.id = f.registration_id
     WHERE cr.class_id = ?`,
    [req.params.classId]
  );
  const missing = present.filter((p) => !feedbackRows.some((f) => f.registration_id === p.registration_id));
  if (missing.length) {
    return res.status(400).json({
      error: 'Every present student needs at least one subject remark first',
      missing: missing.map((m) => m.child_name)
    });
  }

  const alreadyPending = cls[0].feedback_status === 'pending';
  await pool.query(`UPDATE classes SET status = 'completed', feedback_status = 'pending' WHERE id = ?`, [req.params.classId]);
  await pool.query(
    `UPDATE class_registrations SET status = 'attended' WHERE class_id = ? AND status = 'upcoming'`,
    [req.params.classId]
  );

  if (!alreadyPending) {
    await notifyAdmin({
      type: 'feedback_approval',
      title: `Feedback awaiting approval: ${cls[0].title}`,
      body: `${req.user.name} completed the class for ${present.length} student${present.length === 1 ? '' : 's'}.`,
      link: `/admin/approvals/${req.params.classId}`,
      refId: Number(req.params.classId)
    });
    // Email admin too, and start the 8h / 24h / daily reminders until it is approved
    try {
      const [t] = await pool.query('SELECT name FROM users WHERE id = ?', [req.user.id]);
      await startApprovalClock({ id: Number(req.params.classId), title: cls[0].title, teacher_name: t.length ? t[0].name : req.user.name });
    } catch (e) {
      console.error('[APPROVAL EMAIL FAILED]', e.message);
    }
  }

  // A child the teacher added (no parent yet) is reported to admin only once they have attended
  try {
    const [newKids] = await pool.query(
      `SELECT ch.id, ch.name, ch.category FROM class_registrations cr JOIN children ch ON ch.id = cr.child_id
       WHERE cr.class_id = ? AND cr.present = 1 AND cr.status <> 'cancelled' AND ch.parent_id IS NULL
         AND ch.added_by_teacher_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.type = 'new_child' AND n.ref_id = ch.id)`,
      [req.params.classId]
    );
    for (const k of newKids) {
      await notifyAdmin({
        type: 'new_child',
        title: `New student attended: ${k.name} (${k.category})`,
        body: `Added by ${req.user.name}. No parent is linked yet.`,
        link: '/admin/students?filter=new',
        refId: k.id
      });
    }
  } catch (e) {
    console.error('[NEW CHILD NOTIFY FAILED]', e.message);
  }

  // Homework becomes visible to parents now that the class is completed: tell the parents of
  // everyone booked in, the first time only.
  if (!alreadyPending) {
    try {
      const [hwRows] = await pool.query('SELECT title FROM homework WHERE class_id = ? ORDER BY id DESC LIMIT 1', [req.params.classId]);
      if (hwRows.length) {
        const [hwParents] = await pool.query(
          `SELECT DISTINCT ch.parent_id FROM class_registrations cr JOIN children ch ON ch.id = cr.child_id
           WHERE cr.class_id = ? AND cr.status <> 'cancelled' AND ch.parent_id IS NOT NULL`,
          [req.params.classId]
        );
        for (const p of hwParents) {
          await notifyUser(p.parent_id, { type: 'parent_homework', title: 'New homework', body: hwRows[0].title, link: '/parent/homework' });
        }
      }
    } catch (e) {
      console.error('[HOMEWORK NOTIFY FAILED]', e.message);
    }
  }

  // Tell each present child's parent straight away that the class is completed.
  // The feedback itself is emailed later, when admin approves it. Children with
  // no parent linked yet are skipped. Each child is emailed once ever: a ledger
  // row per registration (in system_meta) stops a re-submit from sending it again,
  // while still reaching children of a class that was completed before this existed.
  for (const p of present) {
    if (!p.parent_email) continue;
    const [claimed] = await pool.query(
      'INSERT IGNORE INTO system_meta (k, v) VALUES (?, ?)',
      [`class_done_email:${p.registration_id}`, new Date().toISOString()]
    );
    if (!claimed.affectedRows) continue;
    await sendClassCompletedEmail(p.parent_email, {
      parentName: p.parent_name,
      childName: p.child_name,
      className: cls[0].title
    });
    await notifyUser(p.parent_id, {
      type: 'parent_class_completed',
      title: `${p.child_name}'s class is completed`,
      body: `${cls[0].title} - feedback will follow once it has been reviewed.`,
      link: '/parent/attended'
    });
  }
  res.json({ success: true });
});

module.exports = router;
