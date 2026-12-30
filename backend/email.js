/* Sending email through Resend (https://resend.com).
   Without RESEND_API_KEY (local development) emails are printed in the terminal and kept in a small
   in-memory outbox that the tests read. In production a missing key is an error in the server log. */
const { isProd } = require('./http');

const outbox = [];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function appUrl() {
  const u = process.env.APP_URL
    || (process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL && 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL)
    || (process.env.VERCEL_URL && 'https://' + process.env.VERCEL_URL)
    || 'http://localhost:8787';
  return u.replace(/\/$/, '');
}

async function send({ to, subject, text, html }) {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (isProd()) { console.error('[email] RESEND_API_KEY is not set; email not sent:', subject); return false; }
    outbox.push({ to, subject, text, html, at: Date.now() }); if (outbox.length > 50) outbox.shift();
    if (!process.env.QUIET_EMAIL) console.log(`\n[email to ${to}] ${subject}\n${text}\n`);
    return true;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM || 'the Board <onboarding@resend.dev>', to: [to], subject, text, html })
  }).catch(e => ({ ok: false, status: 0, text: async () => e.message }));
  if (!res.ok) { console.error('[email] send failed', res.status, (await res.text()).slice(0, 200)); return false; }
  return true;
}

/* Links carry the token in the #fragment: browsers never send that part to a server or in a Referer header. */
const layout = (title, body, link, button, foot) => `<!doctype html><html><body style="font-family:system-ui,sans-serif;background:#f4f2fb;padding:24px;color:#17131f">
<div style="max-width:480px;margin:auto;background:#fff;border:2px solid #17131f;border-radius:20px;padding:28px">
<p style="font-weight:800;font-size:18px;margin:0 0 16px">the Board</p><h1 style="font-size:22px;margin:0 0 12px">${esc(title)}</h1>
<p style="font-size:15px;line-height:1.5">${body}</p>
${link ? `<p style="margin:24px 0"><a href="${esc(link)}" style="background:#ff4f8b;color:#17131f;font-weight:700;text-decoration:none;padding:12px 20px;border:2px solid #17131f;border-radius:999px;display:inline-block">${esc(button)}</a></p>
<p style="font-size:12px;color:#615a72">Or paste this into your browser: ${esc(link)}</p>` : ''}
<p style="font-size:12px;color:#615a72">${esc(foot || "If you didn't ask for this, you can ignore this email.")}</p></div></body></html>`;

const emails = {
  verify: (to, name, tok) => {
    const link = `${appUrl()}/verify.html#token=${tok}`;
    return send({ to, subject: 'Confirm your email for the Board',
      text: `Hi ${name},\n\nConfirm your email to finish signing up to the Board:\n${link}\n\nThis link works once and expires in 24 hours. If you didn't sign up, ignore this email.`,
      html: layout('Confirm your email', `Hi ${esc(name)}, confirm your email to finish signing up. This link works once and expires in 24 hours.`, link, 'Confirm my email') });
  },
  reset: (to, name, tok) => {
    const link = `${appUrl()}/reset.html#token=${tok}`;
    return send({ to, subject: 'Reset your password for the Board',
      text: `Hi ${name},\n\nSomeone asked to reset the password for this email on the Board. If it was you, choose a new password here:\n${link}\n\nThis link works once and expires in 30 minutes. If it wasn't you, ignore this email: your password hasn't changed.`,
      html: layout('Reset your password', `Hi ${esc(name)}, use this button to choose a new password. It works once and expires in 30 minutes. If it wasn't you, ignore this email: your password hasn't changed.`, link, 'Choose a new password') });
  },
  alreadyRegistered: (to, name) => {
    const link = `${appUrl()}/index.html#login`;
    return send({ to, subject: 'You already have an account on the Board',
      text: `Hi ${name},\n\nSomeone tried to sign up to the Board with this email, but you already have an account. If it was you, log in, or use "Forgot password?" if you can't remember it:\n${link}\n\nIf it wasn't you, you can ignore this email.`,
      html: layout('You already have an account', `Hi ${esc(name)}, someone tried to sign up with this email, but you already have an account. If it was you, log in, or use "Forgot password?".`, link, 'Log in') });
  },
  /* To a listing's owner, when an admin warns them, takes the page down, turns it down or puts it back. */
  notice: (to, name, listing, kind, text) => {
    const rules = `${appUrl()}/rules.html`;
    const [subject, line] = {
      warning: [`A warning about ${listing}`, `The people who run the Board have sent you a warning about "${listing}". Your page is still up.`],
      takedown: [`${listing} was taken down`, `"${listing}" was taken down from the Board, so students can't see it any more.`],
      declined: [`${listing} wasn't approved`, `"${listing}" wasn't approved, so it won't show on the Board.`],
      approved: [`${listing} is live on the Board`, `"${listing}" has been approved. Students can find it now.`],
      edit_approved: [`Your changes to ${listing} are live`, `Your changes to "${listing}" have been approved, so students can see them now.`],
      edit_declined: [`Your changes to ${listing} weren't approved`, `Your changes to "${listing}" weren't approved, so your page stays as it was. Open your dashboard to fix them and send them again.`],
      restored: [`${listing} is back on the Board`, `"${listing}" is back on the Board and students can see it again.`]
    }[kind];
    return send({ to, subject,
      text: `Hi ${name},\n\n${line}${text ? `\n\nWhat they said:\n${text}` : ''}\n\nThe rules: ${rules}`,
      html: layout(subject, `Hi ${esc(name)}, ${esc(line)}${text ? `<br><br><b>What they said:</b><br>${esc(text).replace(/\n/g, '<br>')}` : ''}`, rules, 'Read the rules', 'You got this because you listed a business or society on the Board.') });
  },
  /* A new message is waiting. listing: only when the reader is the business. Says who it's from, never what it says. */
  message: (to, name, from, listing, link) => {
    const line = `${from} sent you a message on the Board${listing ? ` about "${listing}"` : ''}.`;
    return send({ to, subject: listing ? `New message about ${listing}` : `New message from ${from}`,
      text: `Hi ${name},\n\n${line}\n\nRead it and reply: ${link}\n\nYou won't get another email about this chat until you've opened it. To turn these emails off, go to your profile on the Board and press Edit profile.`,
      html: layout('You have a new message', `Hi ${esc(name)}, ${esc(line)}`, link, 'Read and reply', "You won't get another email about this chat until you've opened it. To turn these emails off, go to your profile on the Board and press Edit profile.") });
  },
  /* To the site owner (ADMIN_EMAIL) when someone reports a conversation or adds a listing that needs approval. */
  admin: (subject, lines) => process.env.ADMIN_EMAIL ? send({ to: process.env.ADMIN_EMAIL, subject: '[the Board] ' + subject,
    text: lines.join('\n'), html: layout(subject, lines.map(esc).join('<br>')) }) : Promise.resolve(false),
  accountDeleted: (to, name) => send({ to, subject: 'Your account on the Board was deleted',
    text: `Hi ${name},\n\nYour account on the Board and everything in it has been deleted, as you asked. If this wasn't you, contact us straight away.`,
    html: layout('Your account was deleted', `Hi ${esc(name)}, your account on the Board and everything in it has been deleted, as you asked. If this wasn't you, contact us straight away.`) }),
  passwordChanged: (to, name) => send({ to, subject: 'Your password on the Board was changed',
    text: `Hi ${name},\n\nYour password on the Board was just changed and you were logged out everywhere else. If this wasn't you, reset your password straight away and contact us.`,
    html: layout('Your password was changed', `Hi ${esc(name)}, your password was just changed and you were logged out everywhere else. If this wasn't you, reset your password straight away.`) })
};

module.exports = { emails, outbox, appUrl };
