// One shared, email-client-safe layout for every email the portal sends.
// Email clients (Gmail, Outlook, Apple Mail) ignore scripts and most modern CSS, so this is built
// from nested tables with inline styles. "Interactive" here means big tappable buttons, a copyable
// code box, a details card and a plain-link fallback - things that work in every inbox.
const NAVY = '#16243D';
const GOLD = '#C9A227';
const CREAM = '#FAF6EE';
const CANVAS = '#EEEAE0';
const INK = '#1D2433';
const META = '#66707F';
const LINE = '#E6E1D5';
const FONT = "'Poppins','Segoe UI',Helvetica,Arial,sans-serif";

// Escape text before it goes into the HTML body (names, passwords and class titles can contain < > &).
const escapeHtml = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const portalUrl = () => process.env.PORTAL_URL || 'https://portal.myexampapers.co.uk';

const p = (html) => `<p style="margin:0 0 14px;font-size:15.5px;line-height:1.65;color:${INK}">${html}</p>`;

// A rounded status pill above the title, e.g. "Class completed".
const pill = (text, bg, color) => `<span style="display:inline-block;background:${bg};color:${color};font-size:12px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;padding:6px 14px;border-radius:999px">${escapeHtml(text)}</span>`;

// Label / value rows in a cream card. rows = [['Class', 'Maths - Week 1'], ...]
const detailsCard = (rows) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 20px;background:${CREAM};border:1px solid ${LINE};border-radius:12px">
  <tr><td style="padding:6px 18px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      ${rows.map(([k, v], i) => `
      <tr>
        <td style="padding:12px 0;${i ? `border-top:1px solid ${LINE};` : ''}font-size:12px;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:${META};width:38%;vertical-align:top">${escapeHtml(k)}</td>
        <td style="padding:12px 0;${i ? `border-top:1px solid ${LINE};` : ''}font-size:15px;font-weight:600;color:${INK};vertical-align:top">${v}</td>
      </tr>`).join('')}
    </table>
  </td></tr>
</table>`;

// A big code / password box that is easy to read and to long-press and copy.
const codeBox = (label, value) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 20px">
  <tr><td align="center" style="background:${NAVY};border-radius:14px;padding:22px 16px">
    <div style="font-size:12px;font-weight:700;letter-spacing:.8px;text-transform:uppercase;color:#C9CFDB;margin-bottom:10px">${escapeHtml(label)}</div>
    <div style="font-family:'SFMono-Regular',Consolas,'Courier New',monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:${GOLD}">${escapeHtml(value)}</div>
  </td></tr>
</table>`;

// A "bulletproof" button: a table cell with the colour on it, so it also shows in Outlook.
const button = (label, url, { bg = GOLD, color = NAVY } = {}) => `
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 8px">
  <tr><td align="center" bgcolor="${bg}" style="border-radius:10px;background:${bg}">
    <a href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:15px 34px;font-family:${FONT};font-size:16px;font-weight:700;color:${color};text-decoration:none;border-radius:10px">${escapeHtml(label)} &rarr;</a>
  </td></tr>
</table>
<div style="font-size:12.5px;line-height:1.5;color:${META};margin:10px 0 0">Button not working? Copy this link into your browser:<br><a href="${escapeHtml(url)}" target="_blank" style="color:${NAVY};word-break:break-all">${escapeHtml(url)}</a></div>`;

// A soft coloured note, e.g. a security reminder.
const note = (html, { bg = '#FFF8E1', border = '#F0DFA0' } = {}) => `<div style="margin:18px 0 0;padding:12px 16px;background:${bg};border:1px solid ${border};border-radius:10px;font-size:13.5px;line-height:1.55;color:${INK}">${html}</div>`;

// Wraps the content in the branded shell: header, hero icon + title, white card, footer.
function layout({ preheader = '', icon = '', pillHtml = '', title, bodyHtml }) {
    const url = portalUrl();
    return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:${CANVAS};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preheader)}&#8199;&zwnj;&#8199;&zwnj;&#8199;&zwnj;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CANVAS}">
<tr><td align="center" style="padding:28px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;font-family:${FONT}">

    <tr><td style="background:${NAVY};border-radius:18px 18px 0 0;padding:22px 28px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="width:40px;height:40px;background:${GOLD};border-radius:10px;text-align:center;font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:700;color:${NAVY};line-height:40px">M</td>
        <td style="padding-left:12px;font-size:17px;font-weight:700;color:#ffffff;letter-spacing:.2px">MyExamPapers</td>
      </tr></table>
    </td></tr>
    <tr><td style="height:5px;line-height:5px;font-size:0;background:${GOLD}">&nbsp;</td></tr>

    <tr><td style="background:#ffffff;padding:34px 30px 30px">
      ${icon ? `<div style="width:64px;height:64px;line-height:64px;text-align:center;font-size:30px;background:${CREAM};border:2px solid ${GOLD};border-radius:50%;margin:0 0 18px">${icon}</div>` : ''}
      ${pillHtml ? `<div style="margin:0 0 12px">${pillHtml}</div>` : ''}
      <h1 style="margin:0 0 18px;font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:1.3;color:${NAVY}">${escapeHtml(title)}</h1>
      ${bodyHtml}
    </td></tr>

    <tr><td style="background:#ffffff;padding:0 30px 26px">
      <div style="border-top:1px solid ${LINE};padding-top:16px;font-size:13px;line-height:1.55;color:${META}">Need help? Just reply to this email and we will get back to you.</div>
    </td></tr>

    <tr><td style="background:${NAVY};border-radius:0 0 18px 18px;padding:20px 28px;text-align:center">
      <div style="font-size:13px;color:#C9CFDB;line-height:1.6">MyExamPapers &middot; Your child's progress, all in one place</div>
      <div style="margin-top:6px;font-size:12.5px"><a href="${escapeHtml(url)}" target="_blank" style="color:${GOLD};text-decoration:none;font-weight:600">${escapeHtml(url.replace(/^https?:\/\//, ''))}</a></div>
    </td></tr>

  </table>
</td></tr>
</table>
</body>
</html>`;
}

module.exports = { layout, p, pill, detailsCard, codeBox, button, note, escapeHtml, NAVY, GOLD };
