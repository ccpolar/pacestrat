import { headers } from 'next/headers'

import { hqSession, isOwner, json } from '@/lib/hq'

export const dynamic = 'force-dynamic'

type U = { id: number | string; name?: string | null; email: string }
const card = (u: U) => ({ id: String(u.id), name: u.name || '', email: u.email, avatarUrl: '', color: '#888' })

/**
 * Account names for the app.
 *   ?ids=1,2   profiles by account id (the owner sees anyone; others only themselves)
 *   ?q=jo      owner only: search accounts by name or email, to link one to a teammate
 */
export async function GET(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const sp = new URL(req.url).searchParams
  const owner = isOwner(user)

  const q = sp.get('q')
  if (q !== null) {
    if (!owner || q.trim().length < 2) return json([])
    const res = await payload.find({
      collection: 'users',
      where: { or: [{ name: { like: q.trim() } }, { email: { like: q.trim() } }] },
      limit: 8,
      depth: 0,
      overrideAccess: true,
    })
    return json((res.docs as unknown as U[]).map(card))
  }

  const ids = (sp.get('ids') || '').split(',').filter(Boolean).slice(0, 50)
  const allowed = owner ? ids : ids.filter(id => id === String(user.id))
  const out: Record<string, ReturnType<typeof card> & { isMe: boolean }> = {}
  if (allowed.length) {
    const res = await payload.find({ collection: 'users', where: { id: { in: allowed } }, limit: 50, depth: 0, overrideAccess: true })
    for (const u of res.docs as unknown as U[]) out[String(u.id)] = { ...card(u), isMe: String(u.id) === String(user.id) }
  }
  return json(out)
}
