import { randomBytes } from 'crypto'
import type { Where } from 'payload'
import { headers } from 'next/headers'

import { hqSession, json, loadDocs, seatOf } from '@/lib/hq'
import { dropInvitesFor, inviteEmail, liveInviteEmails, mailReady, makeInvite, sendMail } from '@/lib/hq-mail'
import { allLinks, canManagePortal, dropLink, readLink, setLink } from '@/lib/hq-portal'

export const dynamic = 'force-dynamic'

/* Client logins, from Pace HQ (the Client logins page and each client's Client portal tab).
   For the owner and roles with the "Client logins" permission. See src/lib/hq-portal.ts. */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
type U = { id: number | string; email: string; name?: string; accountType?: string | null }

async function gate() {
  const { payload, user } = await hqSession(await headers())
  if (!user) return { err: json({ code: 'unauthenticated' }, 401) }
  const docs = await loadDocs(payload)
  if (!canManagePortal(user, docs)) return { err: json({ code: 'blocked_by_policy', message: "Your role can't manage client logins." }, 403) }
  return { payload, user, docs }
}
async function userBy(payload: Awaited<ReturnType<typeof hqSession>>['payload'], where: Where) {
  const r = await payload.find({ collection: 'users', where, limit: 1, depth: 0, overrideAccess: true })
  return r.docs[0] as unknown as U | undefined
}

/** Every client login: who, which client, and whether they've set a password yet. */
export async function GET() {
  const g = await gate()
  if (g.err) return g.err
  const live = await liveInviteEmails(g.payload)
  const logins = (await allLinks(g.payload)).map(l => ({
    uid: l.uid, cid: l.cid, email: l.email, name: l.name, at: l.at, joined: l.joined || '', seen: l.seen || '',
    // joined: they chose a password. Otherwise their link is waiting, or it ran out and needs sending again.
    status: l.joined ? 'active' : live.has(l.email) ? 'invited' : 'expired',
  }))
  return json({ mail: mailReady(), logins })
}

/**
 * { cid, email, name, send? } gives that email a login to this client's portal (made if it doesn't exist),
 * and makes a one-time link where they choose their password: emailed to them when email is set up and
 * send isn't false, otherwise handed back to pass on. For a login that already exists it's a new-password link.
 * An email that is a Pace HQ or admin login, or already a login for another client, is refused.
 */
export async function POST(req: Request) {
  const g = await gate()
  if (g.err) return g.err
  const { payload, user, docs } = g
  const body = await req.json().catch(() => null)
  const cid = String(body?.cid || ''), email = String(body?.email || '').trim().toLowerCase()
  const client = docs.get('clients/' + cid)?.data
  if (!client) return json({ code: 'invalid_argument', message: 'That client isn’t in Pace HQ.' }, 400)
  if (!EMAIL.test(email) || email.length > 120) return json({ code: 'invalid_argument', message: 'Enter a valid email.' }, 400)
  const name = String(body?.name || '').trim().slice(0, 60) || email.split('@')[0]

  let u = await userBy(payload, { email: { equals: email } })
  if (u && u.accountType !== 'client') return json({ code: 'team_login', message: 'That email is a Pace team login. Use another email for the client.' }, 409)
  const cur = u ? await readLink(payload, u.id) : null
  if (cur && cur.data.cid !== cid) {
    const other = String(docs.get('clients/' + cur.data.cid)?.data.name || 'another client')
    return json({ code: 'other_client', message: `That email already has a portal login for ${other}. Remove it there first.` }, 409)
  }
  if (!u) {
    // A long random password nobody knows; they choose their own from the link.
    u = (await payload.create({ collection: 'users', data: { email, password: randomBytes(24).toString('base64url'), name, accountType: 'client', role: 'Client portal' } as never, overrideAccess: true })) as unknown as U
  }
  const by = seatOf(user, docs) || String(user.id)
  await setLink(payload, u.id, { cid, email, name: cur?.data.name || name, by: cur?.data.by || by, at: cur?.data.at || new Date().toISOString(), ...(cur?.data.joined ? { joined: cur.data.joined } : {}), ...(cur?.data.seen ? { seen: cur.data.seen } : {}) })

  const token = await makeInvite(payload, email, cur?.data.name || name, String(user.id), 'portal')
  const link = new URL('/portal/welcome?t=' + token, new URL(req.url).origin).toString()
  const reset = !!cur?.data.joined
  if (body?.send === false || !mailReady()) return json({ ok: true, uid: String(u.id), sent: false, link, reset })
  const from = (user.name || '').trim() || 'Pace'
  const r = await sendMail({ to: email, ...inviteEmail({ first: (cur?.data.name || name).split(' ')[0], from, link, reset, portal: String(client.name || 'your brand') }) })
  // If sending fails the link still works, so hand it back to be passed on another way.
  return json({ ok: true, uid: String(u.id), sent: r.ok, reset, ...(r.ok ? {} : { link, mailError: r.error }) })
}

/** ?uid= removes a client login for good: the account, its link to the client, and any link waiting to be used. */
export async function DELETE(req: Request) {
  const g = await gate()
  if (g.err) return g.err
  const uid = new URL(req.url).searchParams.get('uid') || ''
  if (!/^[\w-]{1,64}$/.test(uid)) return json({ code: 'invalid_argument' }, 400)
  const u = await userBy(g.payload, { id: { equals: uid } })
  // Only client logins are ever removed from here.
  if (!u || u.accountType !== 'client') {
    await dropLink(g.payload, uid)
    return json({ ok: true, gone: true })
  }
  await dropInvitesFor(g.payload, u.email)
  await dropLink(g.payload, u.id)
  await g.payload.delete({ collection: 'users', id: u.id, overrideAccess: true })
  return json({ ok: true })
}
