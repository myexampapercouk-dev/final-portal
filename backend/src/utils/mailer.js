const nodemailer = require('nodemailer');
require('dotenv').config();
const { layout, p, pill, detailsCard, codeBox, button, note, escapeHtml } = require('./emailTemplate');

const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);

let transporter = null;
if (smtpConfigured) {
    transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: Number(process.env.SMTP_PORT) === 465,
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
        }
    });
}

// Sends a 6-digit OTP email. If no SMTP credentials are configured (local dev),
// it logs the code to the server console instead of failing, so signup still works.
async function sendOtpEmail(toEmail, otpCode) {
    if (!transporter) {
        console.log(`[DEV - no SMTP configured] OTP for ${toEmail}: ${otpCode}`);
        return { delivered: false };
    }

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: toEmail,
            subject: 'Your Edu Portal verification code',
            text: `Your verification code is ${otpCode}. It expires in 10 minutes.`,
            html: layout({
                preheader: `Your verification code is ${otpCode}`,
                icon: '&#128274;', pillHtml: pill('Verification', '#E8F0FE', '#1A4FA3'),
                title: 'Your verification code',
                bodyHtml: p('Enter this code to finish signing in:') + codeBox('Verification code', otpCode) + p('It expires in <b>10 minutes</b>.') + note('If you did not ask for this code, you can safely ignore this email.')
            })
        });
        return { delivered: true };
    } catch (err) {
        // SMTP is configured but the provider rejected the send (bad/expired
        // credentials, quota, etc). Don't let a broken mail provider break
        // login — fall back to the same dev-mode behavior as "not configured".
        console.error('[OTP EMAIL FAILED]', err.code || '', err.message);
        console.log(`[FALLBACK - SMTP send failed] OTP for ${toEmail}: ${otpCode}`);
        return { delivered: false };
    }
}

// Password reset link. Valid for 1 hour and usable once.
async function sendPasswordResetEmail(toEmail, { name, link }) {
    if (!transporter) {
        console.log(`[DEV - no SMTP configured] Password reset link for ${toEmail}: ${link}`);
        return { delivered: false };
    }

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: toEmail,
            subject: 'Reset your MyExamPapers password',
            text: `Hi ${name},\n\nWe received a request to reset your password. Use this link within 1 hour:\n${link}\n\nIf you did not ask for this, you can ignore this email - your password will not change.`,
            html: layout({
                preheader: 'Choose a new password - the link works once and expires in 1 hour',
                icon: '&#128273;', pillHtml: pill('Password reset', '#FDECEA', '#B4433A'),
                title: 'Reset your password',
                bodyHtml: p(`Hi ${escapeHtml(name)},`) + p('We received a request to reset your password. The button below works <b>once</b> and expires in <b>1 hour</b>.') + button('Choose a new password', link) + note('If you did not ask for this, you can ignore this email - your password will not change.')
            })
        });
        return { delivered: true };
    } catch (err) {
        console.error('[PASSWORD RESET EMAIL FAILED]', err.code || '', err.message);
        return { delivered: false };
    }
}

// Sent when the admin creates a brand-new parent account for a child. It carries
// the temporary password the admin set, so the parent can sign in straight away.
async function sendParentCreatedEmail(toEmail, { parentName, childName, category, password, children = [], setPasswordLink }) {
    const portalUrl = process.env.PORTAL_URL || 'https://portal.myexampapers.co.uk';
    const link = `${portalUrl}/login`;

    if (!transporter) {
        console.log(`[DEV - no SMTP configured] Parent-account-created email for ${toEmail} (${childName} ${category})`);
        return { delivered: false };
    }

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: toEmail,
            subject: childName ? `Your parent account is ready - ${childName} has been added` : 'Your MyExamPapers parent account is ready',
            text: `Hi ${parentName},\n\nA parent account has been created for you.\nChildren on your account: ${childList(children, childName, category)}\n\nSign in with:\nEmail: ${toEmail}${password ? `\nTemporary password: ${password}` : ''}\n\nSign in here: ${link}${setPasswordLink ? `\nOr choose your own password (link valid for 7 days): ${setPasswordLink}` : ''}`,
            html: layout({
                preheader: childName ? `${childName} has been added to your new parent account` : 'Choose your password to get started',
                icon: '&#127881;', pillHtml: pill('Account ready', '#E6F4EA', '#1E7B3A'),
                title: 'Your parent account is ready',
                bodyHtml: p(`Hi ${escapeHtml(parentName)},`) + p('A parent account has been created for you. Sign in with these details:') + detailsCard([['Email', escapeHtml(toEmail)], ...(password ? [['Temporary password', `<span style="font-family:Consolas,'Courier New',monospace;background:#fff;border:1px dashed #C9A227;padding:3px 10px;border-radius:6px">${escapeHtml(password)}</span>`]] : []), ['Your children', escapeHtml(childList(children, childName, category))]]) + (setPasswordLink ? button('Create your own password', setPasswordLink) + note(`This link works once and is valid for 7 days. You can also <a href="${link}">sign in</a> with the temporary password.`) : button('Sign in to the portal', link))
            })
        });
        return { delivered: true };
    } catch (err) {
        console.error('[PARENT CREATED EMAIL FAILED]', err.code || '', err.message);
        return { delivered: false };
    }
}

// Sent when the admin links a child to an existing parent's account.
async function sendChildLinkedEmail(toEmail, { parentName, childName, category, children = [] }) {
    const portalUrl = process.env.PORTAL_URL || 'https://portal.myexampapers.co.uk';
    const link = `${portalUrl}/parent`;

    if (!transporter) {
        console.log(`[DEV - no SMTP configured] Child-linked email for ${toEmail} (${childName} ${category})`);
        return { delivered: false };
    }

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: toEmail,
            subject: `${childName} has been added to your account`,
            text: `Hi ${parentName},\n\n${childName} (${category}) has been added to your parent account. You can now see their classes, feedback and homework in the portal.\n\nOpen the portal: ${link}`,
            html: layout({
                preheader: `${childName} (${category}) is now on your parent account`,
                icon: '&#127891;', pillHtml: pill('Child added', '#E6F4EA', '#1E7B3A'),
                title: `${childName} has been added`,
                bodyHtml: p(`Hi ${escapeHtml(parentName)},`) + p(`<b>${escapeHtml(childName)}</b> (${escapeHtml(category)}) has been added to your parent account. You can now see their classes, feedback and homework in the portal.`) + detailsCard([['Your children', escapeHtml(childList(children, childName, category))]]) + button('Open the portal', link)
            })
        });
        return { delivered: true };
    } catch (err) {
        console.error('[CHILD LINKED EMAIL FAILED]', err.code || '', err.message);
        return { delivered: false };
    }
}

// Sent as soon as the teacher completes a class: tells the parent THIS child's
// class is done. It carries no feedback - that follows once admin approves it.
async function sendClassCompletedEmail(toEmail, { parentName, childName, className }) {
    const portalUrl = process.env.PORTAL_URL || 'https://portal.myexampapers.co.uk';
    const link = `${portalUrl}/parent`;

    if (!transporter) {
        console.log(`[DEV - no SMTP configured] Class-completed email for ${toEmail} (${childName} - ${className})`);
        return { delivered: false };
    }

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: toEmail,
            subject: `${className} completed for ${childName}`,
            text: `Hi ${parentName},\n\n${className} has been completed for ${childName}. The teacher's feedback is being reviewed and you will get another email as soon as it is available.\n\nPortal: ${link}`,
            html: layout({
                preheader: `${className} is done - feedback is being reviewed`,
                icon: '&#9989;', pillHtml: pill('Class completed', '#E6F4EA', '#1E7B3A'),
                title: 'Class completed',
                bodyHtml: p(`Hi ${escapeHtml(parentName)},`) + p(`<b>${escapeHtml(className)}</b> has been completed for <b>${escapeHtml(childName)}</b>.`) + detailsCard([['Student', escapeHtml(childName)], ['Class', escapeHtml(className)], ['Feedback', 'Being reviewed']]) + p("You will receive another email as soon as the teacher's feedback is available.") + button('Open the portal', link, { bg: '#16243D', color: '#ffffff' })
            })
        });
        return { delivered: true };
    } catch (err) {
        console.error('[CLASS COMPLETED EMAIL FAILED]', err.code || '', err.message);
        return { delivered: false };
    }
}

// Tells a parent that admin has approved the feedback for their child's class.
// Only a short message and a button - the feedback itself is read in the portal.
async function sendFeedbackReadyEmail(toEmail, { parentName, childName, className }) {
    const portalUrl = process.env.PORTAL_URL || 'https://portal.myexampapers.co.uk';
    const link = `${portalUrl}/parent`;

    if (!transporter) {
        console.log(`[DEV - no SMTP configured] Feedback-ready email for ${toEmail} (${childName} - ${className}) -> ${link}`);
        return { delivered: false };
    }

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: toEmail,
            subject: `Feedback for ${childName} from ${className} is now available`,
            text: `Hi ${parentName},\n\nThe teacher's feedback for ${childName} from ${className} is now available.\n\nView it in the portal: ${link}`,
            html: layout({
                preheader: `${childName}'s feedback from ${className} is ready to read`,
                icon: '&#128221;', pillHtml: pill('Feedback ready', '#FFF3CD', '#8A6A00'),
                title: 'Feedback is now available',
                bodyHtml: p(`Hi ${escapeHtml(parentName)},`) + p(`The teacher's feedback for <b>${escapeHtml(childName)}</b> from <b>${escapeHtml(className)}</b> is now available.`) + detailsCard([['Student', escapeHtml(childName)], ['Class', escapeHtml(className)]]) + button('View feedback', link)
            })
        });
        return { delivered: true };
    } catch (err) {
        console.error('[FEEDBACK EMAIL FAILED]', err.code || '', err.message);
        return { delivered: false };
    }
}

// Tells admin a teacher has completed a class and the feedback needs approving.
// reminder = 0 for the first email, 1+ for the follow-ups.
async function sendFeedbackApprovalEmail(toEmail, { adminName, className, teacherName, classId, reminder = 0 }) {
    const portalUrl = process.env.PORTAL_URL || 'https://portal.myexampapers.co.uk';
    const link = `${portalUrl}/admin/approvals/${classId}`;
    const subject = reminder
        ? `Reminder: feedback for ${className} is still waiting for approval`
        : `Feedback for ${className} is waiting for your approval`;
    const lead = reminder
        ? `This is reminder ${reminder}: the feedback for ${className} (completed by ${teacherName || 'the teacher'}) has still not been approved.`
        : `${teacherName || 'A teacher'} has completed ${className}. The feedback is waiting for your approval before parents can see it.`;

    if (!transporter) {
        console.log(`[DEV - no SMTP configured] Feedback-approval email${reminder ? ` (reminder ${reminder})` : ''} for ${toEmail} (${className}) -> ${link}`);
        return { delivered: false };
    }

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: toEmail,
            subject,
            text: `Hi ${adminName || 'Admin'},\n\n${lead}\n\nReview and approve it: ${link}`,
            html: layout({
                preheader: lead,
                icon: reminder ? '&#9200;' : '&#128203;',
                pillHtml: reminder ? pill(`Reminder ${reminder}`, '#FDECEA', '#B4433A') : pill('Needs approval', '#FFF3CD', '#8A6A00'),
                title: reminder ? 'Feedback still waiting' : 'Feedback waiting for approval',
                bodyHtml: p(`Hi ${escapeHtml(adminName || 'Admin')},`) + p(escapeHtml(lead)) + detailsCard([['Class', escapeHtml(className)], ['Teacher', escapeHtml(teacherName || 'Not named')]]) + button('Review feedback', link)
            })
        });
        return { delivered: true };
    } catch (err) {
        console.error('[FEEDBACK APPROVAL EMAIL FAILED]', err.code || '', err.message);
        return { delivered: false };
    }
}

// "Aarav (7+), Anaya (10+)"
function childList(children, childName, category) {
    if (!children.length && !childName) return 'None yet - add them after you sign in';
    const list = children.length ? children : [{ name: childName, category }];
    return list.map((c) => `${c.name} (${c.category})`).join(', ');
}

// Sent when admin adds a teacher: username, temporary password and a set-your-own-password link
async function sendTeacherCreatedEmail(toEmail, { name, password, setPasswordLink }) {
    const portalUrl = process.env.PORTAL_URL || 'https://portal.myexampapers.co.uk';
    const link = `${portalUrl}/login`;

    if (!transporter) {
        console.log(`[DEV - no SMTP configured] Teacher welcome email for ${toEmail}`);
        return { delivered: false };
    }

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: toEmail,
            subject: 'Your MyExamPapers teacher account is ready',
            text: `Hi ${name},\n\nA teacher account has been created for you.\n\nUsername: ${toEmail}${password ? `\nTemporary password: ${password}` : ''}\n\nSign in: ${link}\nChoose your own password (link valid for 7 days): ${setPasswordLink}`,
            html: layout({
                preheader: 'Your login details and a link to choose your own password',
                icon: '&#127891;', pillHtml: pill('Teacher account', '#E6F4EA', '#1E7B3A'),
                title: 'Welcome to MyExamPapers',
                bodyHtml: p(`Hi ${escapeHtml(name)},`) + p('A teacher account has been created for you.') + detailsCard([['Username', escapeHtml(toEmail)], ...(password ? [['Temporary password', `<span style="font-family:Consolas,'Courier New',monospace">${escapeHtml(password)}</span>`]] : [])]) + button('Create your own password', setPasswordLink) + note(password ? `This link works once and is valid for 7 days. You can also <a href="${link}">sign in</a> with the temporary password.` : `This link works once and is valid for 7 days. After choosing your password, <a href="${link}">sign in here</a>.`)
            })
        });
        return { delivered: true };
    } catch (err) {
        console.error('[TEACHER CREATED EMAIL FAILED]', err.code || '', err.message);
        return { delivered: false };
    }
}

// Invitation for a new admin: a one-time link to choose their password
async function sendAdminCreatedEmail(toEmail, { name, addedBy, setPasswordLink }) {
    const portalUrl = process.env.PORTAL_URL || 'https://portal.myexampapers.co.uk';
    const link = `${portalUrl}/admin/login`;

    if (!transporter) {
        console.log(`[DEV - no SMTP configured] Admin invitation for ${toEmail}`);
        return { delivered: false };
    }

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: toEmail,
            subject: 'You have been given admin access to MyExamPapers',
            text: `Hi ${name},\n\n${addedBy} has given you admin access.\n\nChoose your password (link works once, valid 24 hours):\n${setPasswordLink}\n\nThen sign in at: ${link}\n\nIf you were not expecting this, ignore this email.`,
            html: layout({
                preheader: 'Choose your password to start using the admin portal',
                icon: '&#128273;', pillHtml: pill('Admin access', '#FFF3CD', '#8A6A00'),
                title: 'You are now an admin',
                bodyHtml: p(`Hi ${escapeHtml(name)},`) + p(`${escapeHtml(addedBy)} has given you admin access. Choose your password, then sign in with this email address.`) + detailsCard([['Username', escapeHtml(toEmail)], ['Admin sign-in', `<a href="${link}">${escapeHtml(link)}</a>`]]) + button('Choose your password', setPasswordLink) + note('This link works once and is valid for 24 hours. If you were not expecting this, ignore this email.')
            })
        });
        return { delivered: true };
    } catch (err) {
        console.error('[ADMIN INVITE EMAIL FAILED]', err.code || '', err.message);
        return { delivered: false };
    }
}

// Sent when a parent signs themselves up. It never contains their password.
async function sendParentWelcomeEmail(toEmail, { name }) {
    const portalUrl = process.env.PORTAL_URL || 'https://portal.myexampapers.co.uk';
    const link = `${portalUrl}/login`;

    if (!transporter) {
        console.log(`[DEV - no SMTP configured] Parent welcome email for ${toEmail}`);
        return { delivered: false };
    }

    try {
        await transporter.sendMail({
            from: process.env.SMTP_FROM || process.env.SMTP_USER,
            to: toEmail,
            subject: 'Welcome to MyExamPapers',
            text: `Hi ${name},\n\nYour parent account is ready. Sign in with ${toEmail} and the password you chose: ${link}\n\nNext: add your child, then register them for classes.\n\nIf you did not create this account, reply to this email.`,
            html: layout({
                preheader: 'Your parent account is ready - add your child to get started',
                icon: '&#127881;', pillHtml: pill('Account created', '#E6F4EA', '#1E7B3A'),
                title: 'Welcome to MyExamPapers',
                bodyHtml: p(`Hi ${escapeHtml(name)},`) + p('Your parent account is ready. Add your child, then register them for classes.') + detailsCard([['Username', escapeHtml(toEmail)], ['Password', 'The one you chose when signing up']]) + button('Sign in to the portal', link) + note('If you did not create this account, reply to this email and we will remove it.')
            })
        });
        return { delivered: true };
    } catch (err) {
        console.error('[PARENT WELCOME EMAIL FAILED]', err.code || '', err.message);
        return { delivered: false };
    }
}

module.exports = { sendParentWelcomeEmail, sendAdminCreatedEmail, sendTeacherCreatedEmail, sendFeedbackApprovalEmail, sendOtpEmail, sendPasswordResetEmail, sendParentCreatedEmail, sendChildLinkedEmail, sendClassCompletedEmail, sendFeedbackReadyEmail, smtpConfigured };
