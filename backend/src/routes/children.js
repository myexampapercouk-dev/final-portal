const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { notifyUser } = require('../utils/notifications');

const router = express.Router();

const VALID_CATEGORIES = ['7+', '8+', '9+', '10+', '11+', '13+'];

// A date of birth must be a real past date that makes the child between 3 and 19
function dobError(dob) {
  const d = new Date(`${String(dob).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return 'Enter a valid date of birth';
  const now = new Date();
  if (d.getTime() > now.getTime()) return 'The date of birth cannot be in the future';
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) age -= 1;
  if (age < 3 || age > 19) return 'The date of birth must make the child between 3 and 19 years old';
  return null;
}

// List children belonging to the logged-in parent
router.get('/', requireAuth, requireRole('parent'), async (req, res) => {
  const [rows] = await pool.query(
    'SELECT * FROM children WHERE parent_id = ? AND removed_at IS NULL ORDER BY created_at DESC',
    [req.user.id]
  );
  res.json(rows);
});

// ---- helpers --------------------------------------------------------
const ageOf = (dob) => {
  const d = new Date(`${String(dob).slice(0, 10)}T00:00:00Z`);
  const now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) age -= 1;
  return age;
};
// A category "N+" is normally for a child aged N-1 to N+1; anything else gets a warning
function categoryWarning(name, category, dob) {
  const n = Number(String(category).replace('+', ''));
  const age = ageOf(dob);
  if (age >= n - 1 && age <= n + 1) return null;
  return `${name} is ${age} years old, which does not usually fit the ${category} category.`;
}
const trimmed = (v) => String(v === undefined || v === null ? '' : v).trim();

// Future bookings for classes that are not open to the child's category any more
async function mismatchedBookings(childId, category) {
  const [rows] = await pool.query(
    `SELECT c.title FROM class_registrations cr JOIN classes c ON c.id = cr.class_id
     WHERE cr.child_id = ? AND cr.status = 'upcoming' AND c.timing > UTC_TIMESTAMP()
       AND NOT EXISTS (SELECT 1 FROM class_categories cc WHERE cc.class_id = c.id AND cc.category = ?)`,
    [childId, category]
  );
  return rows.map((r) => r.title);
}

// Add a child (popup form: Name, DOB, School, Emergency contact, Target Exam, Allergies, Category)
router.post('/', requireAuth, requireRole('parent'), async (req, res) => {
  try {
    const { name, dob, target_exam, allergies, category, confirm_category } = req.body;
    const school = trimmed(req.body.school);
    const emergency = trimmed(req.body.emergency_contact);
    if (!trimmed(name) || !dob || !category) {
      return res.status(400).json({ error: 'name, dob and category are required' });
    }
    if (!school) return res.status(400).json({ error: "Enter the child's school" });
    if (!emergency) return res.status(400).json({ error: 'Enter an emergency contact (name and phone number)' });
    if (!VALID_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Invalid category' });
    if (dobError(dob)) return res.status(400).json({ error: dobError(dob) });
    const warn = categoryWarning(trimmed(name), category, dob);
    if (warn && !confirm_category) return res.status(409).json({ error: warn, needs_confirm: true });
    const [result] = await pool.query(
      `INSERT INTO children (parent_id, name, dob, school, emergency_contact, target_exam, allergies, category)
       VALUES (?,?,?,?,?,?,?,?)`,
      [req.user.id, trimmed(name), dob, school, emergency, target_exam || null, allergies || null, category]
    );
    const [row] = await pool.query('SELECT * FROM children WHERE id = ?', [result.insertId]);
    res.status(201).json(row[0]);
  } catch (err) {
    res.status(500).json({ error: 'Could not add child', details: err.message });
  }
});

// TEACHER: add a child with just a name and a category. The child has no
// parent yet, so admin is notified and links one from the Students tab.
router.post('/teacher', requireAuth, requireRole('teacher'), async (req, res) => {
  try {
    const { name, category, confirm_duplicate } = req.body;
    if (!name || !category) return res.status(400).json({ error: 'name and category are required' });
    if (!VALID_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Invalid category' });
    if (!confirm_duplicate) {
      const [same] = await pool.query(
        `SELECT ch.name, ch.category, u.name AS parent_name FROM children ch LEFT JOIN users u ON u.id = ch.parent_id
         WHERE LOWER(ch.name) = LOWER(?) AND ch.category = ? AND ch.removed_at IS NULL LIMIT 1`,
        [name.trim(), category]
      );
      if (same.length) {
        return res.status(409).json({
          error: `A child called "${same[0].name}" (${same[0].category}) already exists${same[0].parent_name ? ` - parent: ${same[0].parent_name}` : ', with no parent linked'}. Look for them in the register first.`,
          duplicate: true
        });
      }
    }

    const [result] = await pool.query(
      'INSERT INTO children (parent_id, name, category, added_by_teacher_id) VALUES (NULL,?,?,?)',
      [name.trim(), category, req.user.id]
    );
    const [row] = await pool.query('SELECT * FROM children WHERE id = ?', [result.insertId]);
    res.status(201).json(row[0]);
  } catch (err) {
    res.status(500).json({ error: 'Could not add child', details: err.message });
  }
});

// TEACHER/ADMIN: search children by name (used to pick a child when scheduling a 1:1 class)
router.get('/search', requireAuth, requireRole('teacher', 'admin'), async (req, res) => {
  const q = `%${req.query.name || ''}%`;
  const [rows] = await pool.query(
    `SELECT ch.id, ch.name, ch.category, u.name AS parent_name
     FROM children ch LEFT JOIN users u ON u.id = ch.parent_id
     WHERE ch.name LIKE ? LIMIT 20`,
    [q]
  );
  res.json(rows);
});

// Get a single child (must belong to this parent, or be viewable by admin/teacher)
router.get('/:id', requireAuth, async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM children WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Child not found' });
  const child = rows[0];
  if (req.user.role === 'parent' && child.parent_id !== req.user.id) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  res.json(child);
});

// Update a child's details - parent only, own child
router.put('/:id', requireAuth, requireRole('parent'), async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM children WHERE id = ? AND removed_at IS NULL', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Child not found' });
  if (rows[0].parent_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
  const cur = rows[0];

  const { target_exam, allergies, confirm_category } = req.body;
  const name = req.body.name === undefined ? cur.name : trimmed(req.body.name);
  const dob = req.body.dob === undefined ? cur.dob : (req.body.dob || null);
  const school = req.body.school === undefined ? cur.school : trimmed(req.body.school);
  const emergency = req.body.emergency_contact === undefined ? cur.emergency_contact : trimmed(req.body.emergency_contact);
  const category = req.body.category || cur.category;
  if (!VALID_CATEGORIES.includes(category)) return res.status(400).json({ error: 'Invalid category' });
  if (!name) return res.status(400).json({ error: 'Name cannot be empty' });
  if (!dob) return res.status(400).json({ error: 'Enter your child\'s date of birth' });
  if (dobError(dob)) return res.status(400).json({ error: dobError(dob) });
  if (!school) return res.status(400).json({ error: "Enter the child's school" });
  if (!emergency) return res.status(400).json({ error: 'Enter an emergency contact (name and phone number)' });

  const changed = category !== cur.category || String(dob).slice(0, 10) !== String(cur.dob || '').slice(0, 10);
  const warn = changed ? categoryWarning(name, category, dob) : null;
  if (warn && !confirm_category) return res.status(409).json({ error: warn, needs_confirm: true });

  await pool.query(
    `UPDATE children SET name=?, dob=?, school=?, emergency_contact=?, target_exam=?, allergies=?, category=? WHERE id=?`,
    [
      name, dob, school, emergency,
      target_exam === undefined ? cur.target_exam : (target_exam || null),
      allergies === undefined ? cur.allergies : (allergies || null),
      category, req.params.id
    ]
  );
  const [updated] = await pool.query('SELECT * FROM children WHERE id = ?', [req.params.id]);
  const out = { ...updated[0], mismatched: [] };
  if (category !== cur.category) {
    out.mismatched = await mismatchedBookings(req.params.id, category);
    if (out.mismatched.length) {
      await notifyUser(req.user.id, {
        type: 'parent_category_mismatch',
        title: `${name}'s bookings no longer match their category`,
        body: `Not open to ${category}: ${out.mismatched.join(', ')}. Cancel them from Upcoming Classes if needed.`,
        link: '/parent/upcoming'
      });
    }
  }
  res.json(out);
});

// A parent removes a child from their account. Nothing is deleted: classes, feedback and
// invoices stay on record. The child disappears from the parent's pages and from class
// registers, and any booking for a class that has not happened yet is cancelled.
router.delete('/:id', requireAuth, requireRole('parent'), async (req, res) => {
  const [rows] = await pool.query('SELECT id FROM children WHERE id = ? AND parent_id = ? AND removed_at IS NULL', [req.params.id, req.user.id]);
  if (!rows.length) return res.status(404).json({ error: 'Child not found' });
  await pool.query(
    `UPDATE class_registrations cr JOIN classes c ON c.id = cr.class_id
     SET cr.status = 'cancelled', cr.cancelled_at = UTC_TIMESTAMP()
     WHERE cr.child_id = ? AND cr.status = 'upcoming' AND c.timing > UTC_TIMESTAMP()`,
    [req.params.id]
  );
  await pool.query(`UPDATE one_on_one_classes SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP() WHERE child_id = ? AND status = 'upcoming' AND timing > UTC_TIMESTAMP()`, [req.params.id]);
  await pool.query('UPDATE children SET removed_at = UTC_TIMESTAMP() WHERE id = ?', [req.params.id]);
  res.json({ success: true });
});

module.exports = router;
