const jwt = require('jsonwebtoken');
require('dotenv').config();
const pool = require('../config/db');
const { ensureUserSchema } = require('../utils/userSchema');

// Verifies the JWT and attaches { id, role, name, email } to req.user
async function requireAuth(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid Authorization header' });
  }
  const token = header.split(' ')[1];
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  // A token stays valid for days, so check the account still exists on every request
  try {
    await ensureUserSchema();
    const [rows] = await pool.query('SELECT id FROM users WHERE id = ? AND removed_at IS NULL', [payload.id]);
    if (!rows.length) return res.status(401).json({ error: 'This account no longer has access' });
  } catch (err) {
    console.error('[AUTH CHECK]', err.message);
    return res.status(503).json({ error: 'Could not check your account, please try again' });
  }
  req.user = payload;
  next();
}

// Restricts a route to specific roles, e.g. requireRole('admin')
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: insufficient role' });
    }
    next();
  };
}

module.exports = { requireAuth, requireRole };
