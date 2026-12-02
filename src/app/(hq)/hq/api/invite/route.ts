import { randomInt } from 'crypto'
import { headers } from 'next/headers'

import { hqSession, isOwner, json } from '@/lib/hq'

export const dynamic = 'force-dynamic'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Easy to read out or paste: 3 groups of 4, no look-alike characters. */
function tempPassword() {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789'
  return Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => a[randomInt(a.length)]).join('')).join('-')
}

async function find(payload: Awaited<ReturnType<typeof hqSession>>['payload'], email: string) {
  const res = await payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1, depth: 0, overrideAccess: true })
  return res.docs[0] as unknown as { id: number | string; accountType?: string | null } | undefined
}

/** Owner only. ?email= says whether that email already has a login. */
export async function GET(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user || !isOwner(user)) return json({ code: 'invalid_argument' }, 403)
  const email = (new URL(req.url).searchParams.get('email') || '').trim().toLowerCase()
  if (!EMAIL.test(email)) return json({ exists: false })
  const u = await find(payload, email)
  return json({ exists: !!u, admin: !!u && u.accountType !== 'team' })
}

/**
 * Owner only. { email, name } creates a Team login (Pace HQ only) with a
 * temporary password, or sets a new temporary password on an existing Team
 * login. Admin logins are never touched here. The password is returned once,
 * for the owner to hand over; it isn't stored anywhere readable.
 */
export async function POST(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user || !isOwner(user)) return json({ code: 'invalid_argument', message: 'Owner only' }, 403)
  const body = await req.json().catch(() => null)
  const email = String(body?.email || '').trim().toLowerCase()
  const name = String(body?.name || '').trim().slice(0, 60) || email.split('@')[0]
  if (!EMAIL.test(email)) return json({ code: 'invalid_argument', message: 'Bad email' }, 400)

  const password = tempPassword()
  const existing = await find(payload, email)
  if (existing) {
    if (existing.accountType !== 'team') return json({ code: 'admin', message: 'That email is an admin login. Change it in /admin.' }, 409)
    await payload.update({ collection: 'users', id: existing.id, data: { password }, overrideAccess: true })
    return json({ ok: true, created: false, email, password })
  }
  await payload.create({
    collection: 'users',
    data: { email, password, name, accountType: 'team', role: 'Pace HQ' },
    overrideAccess: true,
  })
  return json({ ok: true, created: true, email, password })
}
