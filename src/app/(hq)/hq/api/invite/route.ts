import { randomBytes } from 'crypto'
import { headers } from 'next/headers'

import { hqSession, isOwner, json } from '@/lib/hq'
import { inviteEmail, mailReady, makeInvite, sendMail } from '@/lib/hq-mail'

export const dynamic = 'force-dynamic'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

async function find(payload: Awaited<ReturnType<typeof hqSession>>['payload'], email: string) {
  const res = await payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1, depth: 0, overrideAccess: true })
  return res.docs[0] as unknown as { id: number | string; accountType?: string | null } | undefined
}

/** Owner only. ?email= says whether that email already has a login, and whether invites can be emailed. */
export async function GET(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user || !isOwner(user)) return json({ code: 'invalid_argument' }, 403)
  const email = (new URL(req.url).searchParams.get('email') || '').trim().toLowerCase()
  if (!EMAIL.test(email)) return json({ exists: false, mail: mailReady() })
  const u = await find(payload, email)
  return json({ exists: !!u, admin: !!u && u.accountType !== 'team' && u.accountType !== 'client', client: u?.accountType === 'client', mail: mailReady() })
}

/**
 * Owner only. { email, name } makes sure there is a Team login (Pace HQ only)
 * for that email, then makes a one-time link where they choose their own
 * password. It is emailed to them when email is set up (see hq-mail.ts), and
 * otherwise returned for the owner to pass on. For an existing Team login it
 * is a new-password link. Admin logins are never touched here, and no
 * password is ever sent or shown.
 */
export async function POST(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user || !isOwner(user)) return json({ code: 'invalid_argument', message: 'Owner only' }, 403)
  const body = await req.json().catch(() => null)
  const email = String(body?.email || '').trim().toLowerCase()
  const name = String(body?.name || '').trim().slice(0, 60) || email.split('@')[0]
  if (!EMAIL.test(email)) return json({ code: 'invalid_argument', message: 'Bad email' }, 400)

  const existing = await find(payload, email)
  if (existing?.accountType === 'client') return json({ code: 'client', message: 'That email is a client portal login. Use another email for the teammate.' }, 409)
  if (existing && existing.accountType !== 'team') return json({ code: 'admin', message: 'That email is an admin login. Change it in /admin.' }, 409)
  if (!existing) {
    // A long random password nobody knows; they choose their own from the link.
    await payload.create({ collection: 'users', data: { email, password: randomBytes(24).toString('base64url'), name, accountType: 'team', role: 'Pace HQ' }, overrideAccess: true })
  }
  const token = await makeInvite(payload, email, name, String(user.id))
  const link = new URL('/hq/welcome?t=' + token, new URL(req.url).origin).toString()
  if (!mailReady()) return json({ ok: true, created: !existing, email, sent: false, link })
  const from = (user.name || '').trim() || 'Pace'
  const r = await sendMail({ to: email, ...inviteEmail({ first: name.split(' ')[0], from, link, reset: !!existing }) })
  // If sending fails the link still works, so hand it back to be passed on another way.
  return json({ ok: true, created: !existing, email, sent: r.ok, ...(r.ok ? {} : { link, mailError: r.error }) })
}
