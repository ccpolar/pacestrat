import { headers } from 'next/headers'

import { hqSession, json, loadDocs, seatOf, writeDoc } from '@/lib/hq'

export const dynamic = 'force-dynamic'

/** Your notifications, all at once: { read: true } marks every one read, { clear: true } deletes the read ones.
    One at a time goes through /hq/api/db like any document (canWrite in hq.ts). */
export async function POST(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const body = await req.json().catch(() => null)
  const docs = await loadDocs(payload), seat = seatOf(user, docs)
  if (!seat) return json({ code: 'invalid_argument', message: 'No seat on the team' }, 403)
  const mine = [...docs].filter(([p, d]) => p.startsWith('inbox/') && d.data.to === seat)
  let n = 0
  if (body?.clear === true) {
    for (const [p, d] of mine) if (d.data.read) { await writeDoc(payload, docs, p, null); n++ }
  } else if (body?.read === true) {
    for (const [p, d] of mine) if (!d.data.read) { await writeDoc(payload, docs, p, { ...d.data, read: true }); n++ }
  } else return json({ code: 'invalid_argument', message: 'Expected { read: true } or { clear: true }' }, 400)
  return json({ ok: true, count: n })
}
