import { getPayload } from 'payload'
import config from '@payload-config'

import { json } from '@/lib/hq'
import { dropInvite, readInvite } from '@/lib/hq-mail'
import { readLink, setLink } from '@/lib/hq-portal'

export const dynamic = 'force-dynamic'

/* The welcome page's side of an invite link. No session needed: the link's
   token is the proof, it works once, and it expires (see hq-mail.ts). */

/** ?t=<token> → who it's for, so the page can greet them. */
export async function GET(req: Request) {
  const payload = await getPayload({ config })
  const inv = await readInvite(payload, new URL(req.url).searchParams.get('t'))
  if (!inv) return json({ code: 'expired', message: 'This link has expired or was already used.' }, 410)
  return json({ ok: true, email: inv.email, name: inv.name, kind: inv.kind === 'portal' ? 'portal' : 'team' })
}

/** { t, password } sets their password and ends the link. The page then signs in with it. */
export async function POST(req: Request) {
  const payload = await getPayload({ config })
  const body = await req.json().catch(() => null) as { t?: unknown; password?: unknown } | null
  const password = typeof body?.password === 'string' ? body.password : ''
  if (password.length < 10 || password.length > 128) return json({ code: 'weak', message: 'Use at least 10 characters.' }, 400)
  const inv = await readInvite(payload, body?.t)
  if (!inv) return json({ code: 'expired', message: 'This link has expired or was already used.' }, 410)
  const r = await payload.find({ collection: 'users', where: { email: { equals: inv.email } }, limit: 1, depth: 0, overrideAccess: true })
  const u = r.docs[0] as unknown as { id: number | string; accountType?: string | null } | undefined
  // Invites make Team logins, and client portal logins (kind 'portal'); each link only ever sets a password
  // for its own kind of login, and an admin login is never changed from here.
  const portal = inv.kind === 'portal'
  const link = portal && u?.accountType === 'client' ? await readLink(payload, u.id) : null
  if (!u || (portal ? !link : u.accountType !== 'team')) { await dropInvite(payload, inv.id); return json({ code: 'expired', message: 'This link no longer works. Ask for a new one.' }, 410) }
  await payload.update({ collection: 'users', id: u.id, data: { password, loginAttempts: 0, lockUntil: null } as never, overrideAccess: true })
  await dropInvite(payload, inv.id)
  if (link && !link.data.joined) await setLink(payload, u.id, { ...link.data, joined: new Date().toISOString() })
  return json({ ok: true, email: inv.email, kind: portal ? 'portal' : 'team' })
}
