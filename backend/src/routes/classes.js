const express = require('express');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { notifyUser } = require('../utils/notifications');
const uploadMaterials = require('../middleware/uploadClass');
const { keepCopy, ensureHomeworkSchema, resolveQuestions } = require('../utils/homeworkFiles');
const { keepMaterialCopy, restoreMaterial, materialsDir } = require('../utils/materialFiles');
const fs = require('fs');
const path = require('path');

const router = express.Router();

// Attaches categories[], materials[] (uploaded files), and registered_count to each class row
async function attachExtras(classes) {
  if (!classes.length) return classes;
  const ids = classes.map(c => c.id);
  const placeholders = ids.map(() => '?').join(',');

  const [cats] = await pool.query(
    `SELECT class_id, category FROM class_categories WHERE class_id IN (${placeholders})`,
    ids
  );
  const [materials] = await pool.query(
    `SELECT id, class_id, file_name, file_path FROM class_materials WHERE class_id IN (${placeholders})`,
    ids
  );
  const [counts] = await pool.query(
    `SELECT class_id, COUNT(*) AS registered_count
     FROM class_registrations
     WHERE class_id IN (${placeholders}) AND status IN ('upcoming','attended')
     GROUP BY class_id`,
    ids
  );

  return classes.map(c => ({
    ...c,
    categories: cats.filter(x => x.class_id === c.id).map(x => x.category),
    materials: materials.filter(x => x.class_id === c.id),
    registered_count: (counts.find(x => x.class_id === c.id) || {}).registered_count || 0
  }));
}

// ---------------------------------------------------------------
// ADMIN: create a class under a course
// multipart/form-data fields: course_id, title, teacher_id, timing,
// categories (repeat the field for each selected category),
// materials (up to 4 files, optional)
// ---------------------------------------------------------------
router.post('/', requireAuth, requireRole('admin'), (req, res, next) => {
  uploadMaterials(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
}, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { course_id, title, teacher_id, timing, end_timing, venue, price, capacity } = req.body;
    let categories = req.body.categories || [];
    if (!Array.isArray(categories)) categories = [categories];

    if (end_timing && new Date(String(end_timing).replace(' ', 'T') + 'Z') <= new Date(String(timing).replace(' ', 'T') + 'Z')) {
      return res.status(400).json({ error: 'The end time must be after the start time' });
    }
    if (!course_id || !title || !teacher_id || !timing || !categories.length) {
      return res.status(400).json({
        error: 'course_id, title, teacher_id, timing and at least one category are required'
      });
    }

    const hwFile = req.files?.homework?.[0];
    const answerFile = req.files?.answer?.[0];
    if (!hwFile) return res.status(400).json({ error: 'The homework PDF is required when adding a class' });
    const { total: totalQuestions, questions: questionsJson } = resolveQuestions(req.body);
    if (!totalQuestions) {
      return res.status(400).json({ error: 'Enter the total number of questions in the homework (a whole number, 1 or more)' });
    }
    await ensureHomeworkSchema();

    await conn.beginTransaction();
    const [result] = await conn.query(
      `INSERT INTO classes (course_id, teacher_id, title, timing, end_timing, venue, price, capacity) VALUES (?,?,?,?,?,?,?,?)`,
      [course_id, teacher_id, title, timing, end_timing || null, venue || null, price === '' || price === undefined ? null : price, Number(capacity) > 0 ? Number(capacity) : null]
    );
    const classId = result.insertId;

    for (const cat of categories) {
      await conn.query('INSERT INTO class_categories (class_id, category) VALUES (?,?)', [classId, cat]);
    }

    for (const file of req.files?.materials || []) {
      await conn.query(
        'INSERT INTO class_materials (class_id, file_name, file_path) VALUES (?,?,?)',
        [classId, file.originalname, `/uploads/materials/${file.filename}`]
      );
    }

    const [hw] = await conn.query(
      `INSERT INTO homework (class_id, title, file_name, file_path, answer_file_name, answer_file_path, total_questions, questions)
       VALUES (?,?,?,?,?,?,?,?)`,
      [classId, (req.body.homework_title || '').trim() || `${title} homework`, hwFile.originalname, hwFile.filename,
       answerFile ? answerFile.originalname : null, answerFile ? answerFile.filename : null, totalQuestions,
       questionsJson]
    );

    await conn.commit();
    // Database backup copy of the PDFs, after the response is on its way
    setImmediate(() => (req.files?.materials || []).forEach((f) => keepMaterialCopy(f)));
    setImmediate(() => keepCopy(hw.insertId, 'homework', hwFile).then(() => (answerFile ? keepCopy(hw.insertId, 'answer', answerFile) : null)));
    const [row] = await pool.query('SELECT * FROM classes WHERE id = ?', [classId]);
    const withExtras = await attachExtras(row);
    res.status(201).json(withExtras[0]);
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: 'Could not create class', details: err.message });
  } finally {
    conn.release();
  }
});

// ---------------------------------------------------------------
// LIST classes - behavior depends on role:
//  - admin: all classes (with registered_count)
//  - teacher: only classes assigned to them (their dashboard list, with registered_count)
// ---------------------------------------------------------------
router.get('/', requireAuth, async (req, res) => {
  let rows;
  if (req.user.role === 'admin') {
    [rows] = await pool.query(
      `SELECT c.*, co.name AS course_name, IF(u.removed_at IS NULL, u.name, NULL) AS teacher_name
       FROM classes c
       JOIN courses co ON co.id = c.course_id
       JOIN users u ON u.id = c.teacher_id
       ORDER BY c.timing DESC`
    );
  } else if (req.user.role === 'teacher') {
    // Every teacher can see every class. Only the teacher of a class can open and run it.
    [rows] = await pool.query(
      `SELECT c.*, co.name AS course_name, IF(u.removed_at IS NULL, u.name, NULL) AS teacher_name, (c.teacher_id = ?) AS mine
       FROM classes c
       JOIN courses co ON co.id = c.course_id
       LEFT JOIN users u ON u.id = c.teacher_id
       ORDER BY c.timing ASC`,
      [req.user.id]
    );
    rows = rows.map((r) => ({ ...r, mine: !!r.mine }));
  } else {
    return res.status(403).json({ error: 'Use /classes/available for parent view' });
  }
  const withExtras = await attachExtras(rows);
  // Materials are only for the class's own teacher (and admin)
  res.json(withExtras);
});

// ---------------------------------------------------------------
// PARENT: classes available for a given child to register for
// (only classes matching the child's category, not already registered, not cancelled/completed)
// ---------------------------------------------------------------
router.get('/available', requireAuth, requireRole('parent'), async (req, res) => {
  const { child_id } = req.query;
  if (!child_id) return res.status(400).json({ error: 'child_id is required' });

  const [childRows] = await pool.query('SELECT * FROM children WHERE id = ? AND parent_id = ? AND removed_at IS NULL', [
    child_id, req.user.id
  ]);
  if (!childRows.length) return res.status(404).json({ error: 'Child not found' });
  const category = childRows[0].category;

  const [rows] = await pool.query(
    `SELECT c.*, co.name AS course_name, co.description AS course_description, IF(u.removed_at IS NULL, u.name, NULL) AS teacher_name
     FROM classes c
     JOIN class_categories cc ON cc.class_id = c.id
     JOIN courses co ON co.id = c.course_id
     JOIN users u ON u.id = c.teacher_id
     WHERE cc.category = ?
       AND c.status = 'scheduled'
       AND c.timing > UTC_TIMESTAMP()
       AND c.id NOT IN (
         SELECT class_id FROM class_registrations
         WHERE child_id = ? AND status IN ('upcoming','attended')
       )
     ORDER BY c.timing ASC`,
    [category, child_id]
  );
  // Class materials are for teachers only, so parents are never sent them
  res.json((await attachExtras(rows)).map((c) => ({ ...c, materials: [] })));
});

// ADMIN / the class's TEACHER: open a material file. There is no public link to these files.
router.get('/materials/:materialId/file', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT m.file_name, m.file_path, c.teacher_id FROM class_materials m JOIN classes c ON c.id = m.class_id WHERE m.id = ?`,
    [req.params.materialId]
  );
  if (!rows.length) return res.status(404).json({ error: 'File not found' });
  const name = path.basename(rows[0].file_path);
  await restoreMaterial(name);
  const full = path.join(materialsDir, name);
  if (!fs.existsSync(full)) return res.status(404).json({ error: 'File missing on server - please ask admin to upload it again' });
  res.type(path.extname(name) || 'application/octet-stream');
  res.set({ 'Content-Disposition': 'inline', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(full).pipe(res);
});

// Update a class (admin only) - details and categories; materials are managed via /:id/materials
router.put('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const { title, teacher_id, timing, end_timing, venue, price, capacity } = req.body;
  const [existing] = await pool.query('SELECT * FROM classes WHERE id = ?', [req.params.id]);
  if (!existing.length) return res.status(404).json({ error: 'Class not found' });
  const { categories } = req.body;
  if (end_timing !== undefined && !end_timing) return res.status(400).json({ error: 'Enter an end time' });
  if (price !== undefined && (price === '' || price === null)) return res.status(400).json({ error: 'Enter a price (0 if the class is free)' });
  const newStart = timing ?? existing[0].timing;
  const newEnd = end_timing === undefined ? existing[0].end_timing : end_timing;
  const asDate = (v) => (v instanceof Date ? v : new Date(String(v).replace(' ', 'T') + 'Z'));
  if (newEnd && asDate(newEnd) <= asDate(newStart)) return res.status(400).json({ error: 'The end time must be after the start time' });
  if (categories !== undefined && (!Array.isArray(categories) || !categories.length)) {
    return res.status(400).json({ error: 'Choose at least one category' });
  }
  if (categories) {
    await pool.query('DELETE FROM class_categories WHERE class_id = ?', [req.params.id]);
    for (const cat of [...new Set(categories)]) {
      await pool.query('INSERT INTO class_categories (class_id, category) VALUES (?,?)', [req.params.id, cat]);
    }
  }
  await pool.query(
    `UPDATE classes SET title=?, teacher_id=?, timing=?, end_timing=?, venue=?, price=?, capacity=? WHERE id=?`,
    [
      title ?? existing[0].title,
      teacher_id || existing[0].teacher_id,
      timing ?? existing[0].timing,
      end_timing === undefined ? existing[0].end_timing : (end_timing || null),
      venue === undefined ? existing[0].venue : (venue || null),
      price === undefined ? existing[0].price : (price === '' ? null : price),
      capacity === undefined ? existing[0].capacity : (Number(capacity) > 0 ? Number(capacity) : null),
      req.params.id
    ]
  );
  const [row] = await pool.query('SELECT * FROM classes WHERE id = ?', [req.params.id]);
  res.json((await attachExtras(row))[0]);
});

// ADMIN: add more material files to an existing class (still capped at 4 total)
router.post('/:id/materials', requireAuth, requireRole('admin'), (req, res, next) => {
  uploadMaterials(req, res, (err) => (err ? res.status(400).json({ error: err.message }) : next()));
}, async (req, res) => {
  const [existingFiles] = await pool.query('SELECT id FROM class_materials WHERE class_id = ?', [req.params.id]);
  const incoming = req.files?.materials || [];
  if (existingFiles.length + incoming.length > 4) {
    return res.status(400).json({ error: 'A class can have at most 4 material files' });
  }
  for (const file of incoming) {
    await pool.query(
      'INSERT INTO class_materials (class_id, file_name, file_path) VALUES (?,?,?)',
      [req.params.id, file.originalname, `/uploads/materials/${file.filename}`]
    );
    keepMaterialCopy(file);
  }
  const [row] = await pool.query('SELECT * FROM classes WHERE id = ?', [req.params.id]);
  res.json((await attachExtras(row))[0]);
});

// ADMIN: remove a single material file
router.delete('/materials/:materialId', requireAuth, requireRole('admin'), async (req, res) => {
  await pool.query('DELETE FROM class_materials WHERE id = ?', [req.params.materialId]);
  res.json({ success: true });
});

// ADMIN: call a class off. Its bookings are cancelled and the parents and the teacher are told.
router.post('/:id/cancel', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM classes WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Class not found' });
  if (rows[0].status !== 'scheduled') return res.status(400).json({ error: 'Only a class that has not been completed can be cancelled' });
  const [booked] = await pool.query(
    `SELECT DISTINCT ch.parent_id, ch.name AS child_name FROM class_registrations cr JOIN children ch ON ch.id = cr.child_id
     WHERE cr.class_id = ? AND cr.status = 'upcoming' AND ch.parent_id IS NOT NULL`,
    [req.params.id]
  );
  await pool.query(`UPDATE classes SET status = 'cancelled' WHERE id = ?`, [req.params.id]);
  await pool.query(`UPDATE class_registrations SET status = 'cancelled', cancelled_at = UTC_TIMESTAMP() WHERE class_id = ? AND status = 'upcoming'`, [req.params.id]);
  for (const b of booked) {
    await notifyUser(b.parent_id, { type: 'parent_booking_cancelled', title: `${rows[0].title} has been cancelled`, body: `${b.child_name}'s booking has been cancelled by the centre.`, link: '/parent/upcoming' });
  }
  await notifyUser(rows[0].teacher_id, { type: 'teacher_one_on_one', title: `Class cancelled: ${rows[0].title}`, body: null, link: '/teacher' });
  res.json({ success: true, notified: booked.length });
});

router.delete('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const [regs] = await pool.query('SELECT id FROM class_registrations WHERE class_id = ? LIMIT 1', [req.params.id]);
  if (regs.length) return res.status(400).json({ error: 'This class has bookings, so it cannot be deleted. Cancel it instead.' });
  await pool.query('DELETE FROM classes WHERE id = ?', [req.params.id]);
  res.json({ success: true });
});

module.exports = router;