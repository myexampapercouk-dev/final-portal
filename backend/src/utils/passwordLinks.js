const crypto = require('crypto');
const pool = require('../config/db');

// Links for choosing a password. Only a fingerprint of the random token is stored
// (in system_meta); each link expires and works once.
const resetKey = (token) => 'pwreset:' + crypto.createHash('sha256').update(token).digest('hex').slice(0, 40);

async function createPasswordLink(userId, ttlMs, { admin = false } = {}) {
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query('INSERT INTO system_meta (k, v) VALUES (?, ?)', [resetKey(token), JSON.stringify({ uid: userId, exp: Date.now() + ttlMs, ...(admin ? { adm: 1 } : {}) })]);
  const portalUrl = process.env.PORTAL_URL || 'https://portal.myexampapers.co.uk';
  return `${portalUrl}/reset-password?token=${token}`;
}

module.exports = { resetKey, createPasswordLink };
