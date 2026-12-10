import { headers } from 'next/headers'

import { hqSession, json, loadDocs, seatOf } from '@/lib/hq'
import { countFor, pushNotes, subscribe, unsubscribe, validSub, vapid } from '@/lib/hq-push'

export const dynamic = 'force-dynamic'

/* Push notifications for this device (src/lib/hq-push.ts).
   GET: the public key, and how many of your devices are on.
   POST { action: 'subscribe', sub } | { action: 'unsubscribe', endpoint } | { action: 'test' }. */

export async function GET() {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const seat = seatOf(user, await loadDocs(payload))
  return json({ publicKey: (await vapid(payload)).publicKey, seat: !!seat, devices: seat ? await countFor(payload, seat, String(user.id)) : 0 })
}

export async function POST(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const seat = seatOf(user, await loadDocs(payload))
  if (!seat) return json({ code: 'failed_precondition', message: 'Notifications go to a seat on the team. Link your login to yours first.' }, 403)
  const body = (await req.json().catch(() => null)) as { action?: string; sub?: unknown; endpoint?: unknown } | null
  if (body?.action === 'subscribe') {
    const sub = validSub(body.sub)
    if (!sub) return json({ code: 'invalid_argument', message: 'That device can’t take notifications.' }, 400)
    await subscribe(payload, seat, String(user.id), sub, req.headers.get('user-agent') || '')
    return json({ ok: true })
  }
  if (body?.action === 'unsubscribe' && typeof body.endpoint === 'string') {
    await unsubscribe(payload, body.endpoint, String(user.id))
    return json({ ok: true })
  }
  if (body?.action === 'test') {
    const r = await pushNotes(payload, [{ to: seat, title: 'Pace HQ notifications are on', sub: 'This is how new notifications show up on this device.', href: '', kind: 'test' }])
    return json({ ok: true, sent: r.sent })
  }
  return json({ code: 'invalid_argument', message: 'bad request' }, 400)
}
