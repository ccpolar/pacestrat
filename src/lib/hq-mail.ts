import { createHash, randomBytes } from 'crypto'
import type { Payload } from 'payload'

/* Email from Pace HQ, through Resend (resend.com). Needs two settings on the
   server: RESEND_API_KEY, and HQ_MAIL_FROM, a sender on a domain verified in
   Resend, e.g. "Pace HQ <hq@pacestrat.com>". Without them nothing is sent and
   the page offers the link to copy instead. */

// RESEND_API_BASE points tests at a stand-in Resend; ignored in production.
const MAIL_BASE = (process.env.NODE_ENV !== 'production' && process.env.RESEND_API_BASE) || 'https://api.resend.com'

export const mailReady = () => !!(process.env.RESEND_API_KEY || '').trim() && !!(process.env.HQ_MAIL_FROM || '').trim()

export async function sendMail(m: { to: string | string[]; subject: string; html: string; text: string; replyTo?: string }) {
  if (!mailReady()) return { ok: false as const, error: 'not_configured' }
  try {
    const res = await fetch(MAIL_BASE + '/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY!.trim(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.HQ_MAIL_FROM!.trim(), to: Array.isArray(m.to) ? m.to : [m.to], subject: m.subject, html: m.html, text: m.text, ...(m.replyTo ? { reply_to: m.replyTo } : {}) }),
      signal: AbortSignal.timeout(15000),
    })
    if (res.ok) return { ok: true as const }
    const b = await res.json().catch(() => null) as { message?: string } | null
    console.error('[hq mail]', res.status, b?.message)
    return { ok: false as const, error: String(b?.message || 'HTTP ' + res.status).slice(0, 200) }
  } catch (e) {
    console.error('[hq mail]', e)
    return { ok: false as const, error: 'The email service could not be reached.' }
  }
}

/* One-time sign-in links. The link carries a random token; only its SHA-256 is
   kept, in hq-docs at invite/<hash> (col "secret", which the workspace never
   loads). Using it, or making a newer one, ends it. */
export const INVITE_DAYS = 7
// kind 'portal': a client portal login (src/lib/hq-portal.ts); otherwise a Pace HQ team login.
type Invite = { email: string; name: string; exp: string; by: string; kind?: 'portal' }
const hashOf = (t: string) => createHash('sha256').update(t).digest('base64url')
const PATH = (t: string) => 'invite/' + hashOf(t).slice(0, 43)

async function invitesFor(payload: Payload, email: string) {
  const r = await payload.find({ collection: 'hq-docs', where: { and: [{ col: { equals: 'secret' } }, { path: { like: 'invite/' } }] }, pagination: false, depth: 0, overrideAccess: true })
  return (r.docs as unknown as { id: number | string; path: string; data: Invite }[]).filter(d => d.path.startsWith('invite/') && d.data?.email === email)
}

export async function makeInvite(payload: Payload, email: string, name: string, by: string, kind?: 'portal') {
  for (const d of await invitesFor(payload, email)) await payload.delete({ collection: 'hq-docs', id: d.id, overrideAccess: true })
  const token = randomBytes(32).toString('base64url')
  const data: Invite = { email, name, exp: new Date(Date.now() + INVITE_DAYS * 864e5).toISOString(), by, ...(kind ? { kind } : {}) }
  await payload.create({ collection: 'hq-docs', data: { path: PATH(token), col: 'secret', data }, overrideAccess: true })
  return token
}

/** The invite behind a token, if it's still good. */
export async function readInvite(payload: Payload, token: unknown) {
  if (typeof token !== 'string' || !/^[\w-]{30,60}$/.test(token)) return null
  const r = await payload.find({ collection: 'hq-docs', where: { path: { equals: PATH(token) } }, limit: 1, depth: 0, overrideAccess: true })
  const d = r.docs[0] as unknown as { id: number | string; data: Invite } | undefined
  if (!d) return null
  if (Date.parse(d.data.exp) < Date.now()) { await payload.delete({ collection: 'hq-docs', id: d.id, overrideAccess: true }); return null }
  return { id: d.id, ...d.data }
}

/** Ends every link made for this email (a login being removed). */
export async function dropInvitesFor(payload: Payload, email: string) {
  for (const d of await invitesFor(payload, email)) await payload.delete({ collection: 'hq-docs', id: d.id, overrideAccess: true })
}

/** The emails that have an unused, unexpired link waiting. */
export async function liveInviteEmails(payload: Payload) {
  const r = await payload.find({ collection: 'hq-docs', where: { and: [{ col: { equals: 'secret' } }, { path: { like: 'invite/' } }] }, pagination: false, depth: 0, overrideAccess: true })
  const now = Date.now()
  return new Set((r.docs as unknown as { path: string; data: Invite }[]).filter(d => d.path.startsWith('invite/') && Date.parse(d.data?.exp) > now).map(d => d.data.email))
}

export const dropInvite = (payload: Payload, id: number | string) => payload.delete({ collection: 'hq-docs', id, overrideAccess: true })

const escHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

/** The invite or new-password email. With portal (the client's name) it's for a client portal login instead of Pace HQ. */
export function inviteEmail(o: { first: string; from: string; link: string; reset: boolean; portal?: string }) {
  const where = o.portal ? 'your Pace client portal' : 'Pace HQ'
  const subject = o.portal
    ? o.reset ? 'Set a new password for your Pace client portal' : `Your Pace client portal for ${o.portal}`
    : o.reset ? 'Set a new password for Pace HQ' : `${o.from} added you to Pace HQ`
  const lead = o.portal
    ? o.reset
      ? `Here's a link to set a new password for ${where}, where you can see ${o.portal}'s results, top ads and to-dos.`
      : `${o.from} at Pace set up ${where} for ${o.portal}: your results, top performing ads, brand assets and the to-dos we need from you, in one place.`
    : o.reset
      ? `Here's a link to set a new password for Pace HQ, the Pace team workspace.`
      : `${o.from} added you to Pace HQ, the Pace team workspace for clients, assignments and reports.`
  const text = `Hi ${o.first},\n\n${lead}\n\nChoose your password here (the link works once, for ${INVITE_DAYS} days):\n${o.link}\n\nIf you weren't expecting this, you can ignore it.\n\nPace`
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#EDEDEB;font-family:Helvetica,Arial,sans-serif;color:#171717">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EDEDEB;padding:32px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:20px">
<tr><td style="background:#171717;border-radius:20px 20px 0 0;padding:22px 28px;color:#EDEDEB;font-size:15px;font-weight:bold;letter-spacing:2px">PACE <span style="color:#8C8C8C;font-weight:normal;font-size:12px;letter-spacing:1px">${o.portal ? 'CLIENT PORTAL' : 'HQ'}</span></td></tr>
<tr><td style="padding:30px 28px 8px;font-size:22px;line-height:1.2;font-weight:bold">${o.reset ? 'Set a new password' : o.portal ? 'Welcome to your client portal' : 'Welcome to Pace HQ'}</td></tr>
<tr><td style="padding:8px 28px;font-size:15px;line-height:1.55;color:#3a3a3a">Hi ${escHtml(o.first)}, ${escHtml(lead.charAt(0).toLowerCase() + lead.slice(1))}</td></tr>
<tr><td style="padding:18px 28px 8px"><a href="${escHtml(o.link)}" style="display:inline-block;background:#171717;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:14px 26px;border-radius:999px">${o.reset ? 'Set my password' : 'Choose my password'} <span style="color:#EF4136">&#9679;</span></a></td></tr>
<tr><td style="padding:14px 28px 28px;font-size:12.5px;line-height:1.5;color:#8C8C8C">The link works once, for ${INVITE_DAYS} days. If the button doesn't open, paste this into your browser:<br><a href="${escHtml(o.link)}" style="color:#5E5E5E;word-break:break-all">${escHtml(o.link)}</a><br><br>If you weren't expecting this, you can ignore it.</td></tr>
</table></td></tr></table></body></html>`
  return { subject, html, text }
}
