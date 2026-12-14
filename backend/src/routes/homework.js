const express = require('express');
const fs = require('fs');
const path = require('path');
const pool = require('../config/db');
const { notifyUser } = require('../utils/notifications');
const { requireAuth, requireRole } = require('../middleware/auth');
const { uploadHomework, homeworkDir } = require('../middleware/uploadHomework');
const { ensureFilesTable, ensureHomeworkSchema, keepCopy, resolveQuestions } = require('../utils/homeworkFiles');
const { notifyAdmin } = require('../utils/notifications');

const router = express.Router();

// ADMIN: upload homework (+ optional answer PDF) for a class
router.post('/', requireAuth, requireRole('admin'), (req, res) => {
  uploadHomework(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message });
    try {
      const { class_id, title } = req.body;
      const { total: totalQuestions, questions: questionsJson } = resolveQuestions(req.body);
      if (!totalQuestions) {
        return res.status(400).json({ error: 'Enter the total number of questions in the homework (a whole number, 1 or more)' });
      }
      const hw = req.files?.homework?.[0];
      const ans = req.files?.answer?.[0];
      if (!class_id || !title || !hw) {
        return res.status(400).json({ error: 'class_id, title and the homework PDF are required' });
      }
      await ensureHomeworkSchema();
      const [result] = await pool.query(
        `INSERT INTO homework (class_id, title, file_name, file_path, answer_file_name, answer_file_path, total_questions, questions)
         VALUES (?,?,?,?,?,?,?,?)`,
        [class_id, title, hw.originalname, hw.filename, ans ? ans.originalname : null, ans ? ans.filename : null, totalQuestions, questionsJson]
      );
      // Parents only see homework once the class is completed. If it already is, tell them now;
      // otherwise they are told when the teacher completes the class.
      try {
        const [done] = await pool.query("SELECT id FROM classes WHERE id = ? AND status = 'completed'", [class_id]);
        const [parents] = !done.length ? [[]] : await pool.query(
          `SELECT DISTINCT ch.parent_id FROM class_registrations cr
           JOIN children ch ON ch.id = cr.child_id
           WHERE cr.class_id = ? AND cr.status <> 'cancelled' AND ch.parent_id IS NOT NULL`,
          [class_id]
        );
        for (const p of parents) {
          await notifyUser(p.parent_id, { type: 'parent_homework', title: 'New homework', body: title, link: '/parent/homework' });
        }
      } catch (e) {
        console.error('[HOMEWORK NOTIFY FAILED]', e.message);
      }
      res.status(201).json({ id: result.insertId });
      // Database backup copy runs after the response so a slow save can never hold the upload up
      keepCopy(result.insertId, 'homework', hw).then(() => (ans ? keepCopy(result.insertId, 'answer', ans) : null));
    } catch (e) {
      res.status(500).json({ error: 'Could not save homework', details: e.message });
    }
  });
});

// ADMIN: list everything
router.get('/all', requireAuth, requireRole('admin'), async (req, res) => {
  await ensureHomeworkSchema();
  const [rows] = await pool.query(
    `SELECT h.id, h.class_id, h.title, h.file_name, h.answer_file_name, h.created_at, h.total_questions, c.title AS class_title, c.timing
     FROM homework h JOIN classes c ON c.id = h.class_id
     ORDER BY h.created_at DESC, h.id DESC`
  );
  res.json(rows);
});

router.delete('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM homework WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Homework not found' });
  for (const f of [rows[0].file_path, rows[0].answer_file_path]) {
    if (f) fs.unlink(path.join(homeworkDir, path.basename(f)), () => {});
  }
  await pool.query('DELETE FROM homework WHERE id = ?', [req.params.id]);
  try { await ensureFilesTable(); await pool.query('DELETE FROM homework_files WHERE homework_id = ?', [req.params.id]); } catch (e) { /* nothing to remove */ }
  res.json({ success: true });
});

// ADMIN / the class's TEACHER: the homework set for one class
router.get('/class/:classId', requireAuth, requireRole('admin', 'teacher'), async (req, res) => {
  await ensureHomeworkSchema();
  if (req.user.role === 'teacher') {
    const [own] = await pool.query('SELECT id FROM classes WHERE id = ? AND teacher_id = ?', [req.params.classId, req.user.id]);
    if (!own.length) return res.status(403).json({ error: 'Not your class' });
  }
  const [rows] = await pool.query(
    `SELECT id, title, total_questions, (answer_file_path IS NOT NULL) AS has_answer FROM homework WHERE class_id = ? ORDER BY id DESC`,
    [req.params.classId]
  );
  res.json(rows.map((r) => ({ ...r, has_answer: !!r.has_answer })));
});

// ADMIN: replace the homework PDF and/or the answers PDF
router.put('/:id/files', requireAuth, requireRole('admin'), (req, res) => {
  uploadHomework(req, res, async (err) => {
    if (err) return res.status(400).json({ error: err.message });
    try {
      await ensureHomeworkSchema();
      const [rows] = await pool.query('SELECT * FROM homework WHERE id = ?', [req.params.id]);
      if (!rows.length) return res.status(404).json({ error: 'Homework not found' });
      const hw = req.files?.homework?.[0];
      const ans = req.files?.answer?.[0];
      if (!hw && !ans) return res.status(400).json({ error: 'Choose a PDF to upload' });
      const drop = (f) => { if (f) fs.unlink(path.join(homeworkDir, path.basename(f)), () => {}); };
      if (hw) {
        // The question texts came from the old PDF, so they are cleared
        await pool.query('UPDATE homework SET file_name = ?, file_path = ?, questions = NULL WHERE id = ?', [hw.originalname, hw.filename, req.params.id]);
        await keepCopy(Number(req.params.id), 'homework', hw);
        drop(rows[0].file_path);
      }
      if (ans) {
        await pool.query('UPDATE homework SET answer_file_name = ?, answer_file_path = ? WHERE id = ?', [ans.originalname, ans.filename, req.params.id]);
        await keepCopy(Number(req.params.id), 'answer', ans);
        drop(rows[0].answer_file_path);
      }
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: 'Could not replace the file', details: e.message });
    }
  });
});

// PARENT: homework for the classes a child is registered in, newest first
router.get('/', requireAuth, requireRole('parent'), async (req, res) => {
  const { child_id } = req.query;
  await ensureHomeworkSchema();
  const [child] = await pool.query('SELECT id FROM children WHERE id = ? AND parent_id = ?', [child_id, req.user.id]);
  if (!child.length) return res.status(403).json({ error: 'Not your child' });
  const [rows] = await pool.query(
    `SELECT h.id, h.title, h.created_at, h.total_questions, h.questions, (h.answer_file_path IS NOT NULL) AS has_answer,
            c.title AS class_title, c.timing
     FROM homework h
     JOIN classes c ON c.id = h.class_id
     JOIN class_registrations cr ON cr.class_id = c.id
     WHERE cr.child_id = ? AND cr.status IN ('upcoming','attended') AND c.status = 'completed'
     ORDER BY h.created_at DESC, h.id DESC`,
    [child_id]
  );
  res.json(rows.map((r) => {
    let questions = null;
    try { questions = r.questions ? JSON.parse(r.questions) : null; } catch (e) { /* none */ }
    return { ...r, questions, has_answer: !!r.has_answer };
  }));
});

// ADMIN: change a homework's title or question count
router.put('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  await ensureHomeworkSchema();
  const [rows] = await pool.query('SELECT * FROM homework WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Homework not found' });
  const title = req.body.title === undefined ? rows[0].title : String(req.body.title).trim();
  const total = req.body.total_questions === undefined ? rows[0].total_questions : Number(req.body.total_questions);
  if (!title) return res.status(400).json({ error: 'Title is required' });
  if (!Number.isInteger(total) || total < 1) return res.status(400).json({ error: 'Enter the total number of questions (a whole number, 1 or more)' });
  await pool.query('UPDATE homework SET title = ?, total_questions = ? WHERE id = ?', [title, total, req.params.id]);
  res.json({ success: true });
});

// ADMIN: the feedback parents left on this homework's questions, as a CSV file
const csvCell = (v) => {
  const t = String(v === null || v === undefined ? '' : v).replace(/\r?\n/g, ' ');
  return /[",]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
// UK time as text like "18 Nov 2026 05:52 UK". The "UK" on the end keeps Excel from turning it into a
// date, which showed as ##### in a narrow column.
const ukStamp = (d) => {
  const p = {};
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(d)).forEach((x) => { p[x.type] = x.value; });
  return `${p.day} ${p.month} ${p.year} ${p.hour}:${p.minute} UK`;
};
router.get('/:id/feedback.csv', requireAuth, requireRole('admin'), async (req, res) => {
  await ensureHomeworkSchema();
  const [hw] = await pool.query(
    'SELECT h.title, c.title AS class_title FROM homework h JOIN classes c ON c.id = h.class_id WHERE h.id = ?',
    [req.params.id]
  );
  if (!hw.length) return res.status(404).json({ error: 'Homework not found' });
  const [rows] = await pool.query(
    `SELECT ch.name AS student, ch.category, u.name AS parent, f.question_no, f.feedback, f.created_at
     FROM homework_feedback f
     JOIN children ch ON ch.id = f.child_id
     JOIN users u ON u.id = f.parent_id
     WHERE f.homework_id = ?
     ORDER BY ch.name, f.question_no`,
    [req.params.id]
  );
  const header = ['Homework', 'Class', 'Student', 'Age group', 'Parent', 'Question', 'Feedback', 'Date'];
  const lines = rows.map((r) => [hw[0].title, hw[0].class_title, r.student, r.category, r.parent, 'Question ' + r.question_no, r.feedback, ukStamp(r.created_at)].map(csvCell).join(','));
  const name = String(hw[0].title).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'homework';
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}-feedback.csv"` });
  res.send('\uFEFF' + [header.map(csvCell).join(','), ...lines].join('\r\n') + '\r\n');
});

// ADMIN: feedback parents have left on homework questions, newest first
router.get('/feedback', requireAuth, requireRole('admin'), async (req, res) => {
  await ensureHomeworkSchema();
  const [rows] = await pool.query(
    `SELECT f.id, f.question_no, f.feedback, f.created_at, h.id AS homework_id, h.title AS homework_title,
            ch.name AS child_name, u.name AS parent_name
     FROM homework_feedback f
     JOIN homework h ON h.id = f.homework_id
     JOIN children ch ON ch.id = f.child_id
     JOIN users u ON u.id = f.parent_id
     ORDER BY f.created_at DESC, f.id DESC LIMIT 200`
  );
  res.json(rows);
});

// PARENT: feedback on specific questions of a homework.
// body: { child_id, items: [{ question: 3, feedback: '...' }, ...] }
router.post('/:id/feedback', requireAuth, requireRole('parent'), async (req, res) => {
  await ensureHomeworkSchema();
  const { child_id, items } = req.body;
  const [child] = await pool.query('SELECT id, name FROM children WHERE id = ? AND parent_id = ?', [child_id, req.user.id]);
  if (!child.length) return res.status(403).json({ error: 'Not your child' });

  const [rows] = await pool.query('SELECT * FROM homework WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Homework not found' });
  const hw = rows[0];
  const [booked] = await pool.query(
    `SELECT cr.id FROM class_registrations cr JOIN classes c ON c.id = cr.class_id
     WHERE cr.class_id = ? AND cr.child_id = ? AND cr.status IN ('upcoming','attended') AND c.status = 'completed' LIMIT 1`,
    [hw.class_id, child_id]
  );
  if (!booked.length) return res.status(403).json({ error: 'This homework is not for your child' });

  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: 'Choose at least one question' });
  const clean = [];
  for (const it of items) {
    const q = Number(it.question);
    const text = String(it.feedback || '').trim();
    if (!Number.isInteger(q) || q < 1 || (hw.total_questions && q > hw.total_questions)) {
      return res.status(400).json({ error: 'Invalid question number' });
    }
    if (!text) return res.status(400).json({ error: `Write your feedback for question ${q}` });
    clean.push([q, text.slice(0, 2000)]);
  }
  for (const [q, text] of clean) {
    await pool.query(
      'INSERT INTO homework_feedback (homework_id, child_id, parent_id, question_no, feedback) VALUES (?,?,?,?,?)',
      [hw.id, child_id, req.user.id, q, text]
    );
  }
  try {
    await notifyAdmin({
      type: 'homework_feedback',
      title: `Homework feedback: ${hw.title}`,
      body: `${req.user.name} left feedback on ${clean.length} question${clean.length === 1 ? '' : 's'} for ${child[0].name}.`,
      link: '/admin/homework',
      refId: hw.id
    });
  } catch (e) {
    console.error('[HOMEWORK FEEDBACK NOTIFY FAILED]', e.message);
  }
  res.status(201).json({ success: true, saved: clean.length });
});

// View-only PDF stream. kind = 'homework' | 'answer'.
// Sent inline with no-store so the browser never offers it as a download.
router.get('/:id/file/:kind', requireAuth, requireRole('parent', 'admin', 'teacher'), async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM homework WHERE id = ?', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Homework not found' });
  const hw = rows[0];

  if (req.user.role === 'parent') {
    const [allowed] = await pool.query(
      `SELECT cr.id FROM class_registrations cr
       JOIN children ch ON ch.id = cr.child_id
       JOIN classes c ON c.id = cr.class_id
       WHERE cr.class_id = ? AND ch.parent_id = ? AND cr.status IN ('upcoming','attended') AND c.status = 'completed' LIMIT 1`,
      [hw.class_id, req.user.id]
    );
    if (!allowed.length) return res.status(403).json({ error: 'Forbidden' });
  }
  if (req.user.role === 'teacher') {
    const [own] = await pool.query('SELECT id FROM classes WHERE id = ? AND teacher_id = ?', [hw.class_id, req.user.id]);
    if (!own.length) return res.status(403).json({ error: 'Not your class' });
  }

  const stored = req.params.kind === 'answer' ? hw.answer_file_path : req.params.kind === 'homework' ? hw.file_path : null;
  if (!stored) return res.status(404).json({ error: 'File not found' });
  const full = path.join(homeworkDir, path.basename(stored));
  const headers = {
    'Content-Type': 'application/pdf',
    'Content-Disposition': req.query.download ? 'attachment; filename="homework.pdf"' : 'inline',
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff'
  };
  if (fs.existsSync(full)) {
    res.set(headers);
    return fs.createReadStream(full).pipe(res);
  }
  // Not on disk (e.g. wiped by a redeploy): serve the database copy and restore the file
  try {
    await ensureFilesTable();
    const [copy] = await pool.query('SELECT data FROM homework_files WHERE homework_id = ? AND kind = ?', [hw.id, req.params.kind]);
    if (copy.length) {
      fs.mkdirSync(homeworkDir, { recursive: true });
      fs.writeFile(full, copy[0].data, () => {});
      res.set(headers);
      return res.send(copy[0].data);
    }
  } catch (e) {
    console.error('[HOMEWORK COPY READ FAILED]', e.message);
  }
  res.status(404).json({ error: 'File missing on server - please ask admin to upload it again' });
});

module.exports = router;
