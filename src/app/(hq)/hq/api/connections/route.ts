import { headers } from 'next/headers'

import { hqSession, isOwner, json } from '@/lib/hq'
import { deleteGrant, getGrant, listGrants } from '@/lib/hq-oauth'

export const dynamic = 'force-dynamic'

/** The Claude apps connected to HQ: your own, or everyone's for the owner. */
export async function GET() {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const owner = isOwner(user)
  const all = (await listGrants(payload)).filter(g => owner || g.uid === String(user.id))
  const ids = [...new Set(all.map(g => g.uid))]
  const users = ids.length
    ? (await payload.find({ collection: 'users', where: { id: { in: ids } }, pagination: false, depth: 0, overrideAccess: true })).docs
    : []
  const who = Object.fromEntries(users.map(u => [String(u.id), { name: (u as { name?: string }).name || '', email: u.email }]))
  return json(
    all
      .sort((a, b) => b.used.localeCompare(a.used))
      .map(g => ({ id: g.id, client: g.client, host: g.host, created: g.created, used: g.used, mine: g.uid === String(user.id), user: who[g.uid] || null })),
  )
}

/** Disconnect one: ?id=… Yours, or anyone's for the owner. Claude is cut off at its next request. */
export async function DELETE(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const id = new URL(req.url).searchParams.get('id') || ''
  const g = await getGrant(payload, id)
  if (!g || (g.uid !== String(user.id) && !isOwner(user))) return json({ code: 'not_found', message: 'No such connection' }, 404)
  await deleteGrant(payload, id)
  return json({ ok: true })
}
