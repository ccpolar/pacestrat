import { headers } from 'next/headers'

import { json } from '@/lib/hq'
import { portalSession, portalView } from '@/lib/hq-portal'

export const dynamic = 'force-dynamic'

/** Everything the portal shows, for the client this login belongs to (?as=<client id>: a team preview). */
export async function GET(req: Request) {
  const s = await portalSession(await headers(), new URL(req.url).searchParams.get('as'))
  if (!s.who) return json({ code: s.why === 'signed_out' ? 'unauthenticated' : 'blocked_by_policy' }, s.why === 'signed_out' ? 401 : 403)
  return json({ ok: true, preview: s.who.preview, ...portalView(s.docs, s.who.cid) })
}
