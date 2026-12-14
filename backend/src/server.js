const express = require('express');
const cors = require('cors');
const path = require('path');
require('dotenv').config();

const authRoutes = require('./routes/auth');
const childrenRoutes = require('./routes/children');
const coursesRoutes = require('./routes/courses');
const classesRoutes = require('./routes/classes');
const registrationsRoutes = require('./routes/registrations');
const oneOnOneRoutes = require('./routes/oneOnOne');
const mockExamsRoutes = require('./routes/mockExams');
const invoicesRoutes = require('./routes/invoices');
const adminRoutes = require('./routes/admin');
const homeworkRoutes = require('./routes/homework');
const { ensureUserSchema } = require('./utils/userSchema');
const notificationsRoutes = require('./routes/notifications');
const { ensureNotificationSchema } = require('./utils/notifications');
const { ensureHomeworkSchema } = require('./utils/homeworkFiles');
const { startFeedbackReminderJob } = require('./utils/feedbackReminders');
const { startCategoryUpgradeJob } = require('./utils/categoryUpgrade');

// Express 4 does not catch errors thrown inside async route handlers. Without
// these, one failed query crashes the process and every in-flight request
// (from every user) fails with a network error until the host restarts it.
process.on('unhandledRejection', (err) => console.error('[UNHANDLED REJECTION]', err));
process.on('uncaughtException', (err) => console.error('[UNCAUGHT EXCEPTION]', err));

const app = express();
app.use(cors());
app.use(express.json());

// Class materials are for teachers and admin only: they are opened through
// /api/classes/materials/:id/file, never by a public link
app.use('/uploads/materials', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

app.use('/api/auth', authRoutes);
app.use('/api/children', childrenRoutes);
app.use('/api/courses', coursesRoutes);
app.use('/api/classes', classesRoutes);
app.use('/api/registrations', registrationsRoutes);
app.use('/api/one-on-one', oneOnOneRoutes);
app.use('/api/mock-exams', mockExamsRoutes);
app.use('/api/invoices', invoicesRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/homework', homeworkRoutes);
app.use('/api/notifications', notificationsRoutes);

// Central error handler (fallback)
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Unexpected server error' });
});

// The sample-data SQL points its class materials at this file; put it in place if missing
function ensureSampleMaterial() {
  try {
    const dest = path.join(__dirname, '../uploads/materials/sample-material.pdf');
    const src = path.join(__dirname, '../seed/sample-material.pdf');
    if (!require('fs').existsSync(dest) && require('fs').existsSync(src)) {
      require('fs').mkdirSync(path.dirname(dest), { recursive: true });
      require('fs').copyFileSync(src, dest);
    }
  } catch (e) {
    console.error('[SAMPLE MATERIAL]', e.message);
  }
}

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Edu Portal API running on port ${PORT}`);
  ensureNotificationSchema();
  ensureUserSchema().catch(() => {});
  ensureHomeworkSchema().catch(() => {});
  ensureSampleMaterial();
  startCategoryUpgradeJob();
  startFeedbackReminderJob();
});
// Deploy check 2026-11-18: text-only change
