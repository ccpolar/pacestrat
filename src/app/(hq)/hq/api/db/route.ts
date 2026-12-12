import { headers } from 'next/headers'

import { canWrite, hqSession, isOwner, json, loadDocs, parsePath, quickRev, readable, seatOf, writeDoc } from '@/lib/hq'
import { notifyChange } from '@/lib/hq-notify'
import { syncSoon } from '@/lib/hq-gcal'

export const dynamic = 'force-dynamic'

const MAX_DOC = 512 * 1024
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Everything this account may read. ?rev=<last rev> answers {same:true} when nothing changed. */
export async function GET(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  // Checked first, cheaply: most checks find nothing new and never load the workspace.
  // Taken before the load, so a write landing in between only means one extra load next time.
  const rev = await quickRev(payload, user)
  if (new URL(req.url).searchParams.get('rev') === rev) return json({ rev, same: true })
  return json({ rev, docs: readable(user, await loadDocs(payload)) })
}

/** Write one document: { path: "clients/abc", data: {...} }. */
export async function PUT(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const body = await req.json().catch(() => null)
  if (!body || !parsePath(body.path) || !isObj(body.data)) return json({ code: 'invalid_argument', message: 'Bad document' }, 400)
  if (JSON.stringify(body.data).length > MAX_DOC) return json({ code: 'quota_exceeded', message: 'Document too large' }, 413)
  const docs = await loadDocs(payload)
  if (!canWrite(user, docs, body.path, body.data)) return json({ code: 'invalid_argument', message: 'Not allowed' }, 403)
  await writeDoc(payload, docs, body.path, body.data)
  notifyChange(payload, docs, body.path, body.data, seatOf(user, docs))
  syncSoon(payload, [body.path], new URL(req.url).origin)
  return json({ ok: true })
}

/** Delete one document: ?path=clients/abc */
export async function DELETE(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const path = new URL(req.url).searchParams.get('path')
  if (!parsePath(path)) return json({ code: 'invalid_argument', message: 'Bad path' }, 400)
  const docs = await loadDocs(payload)
  if (!canWrite(user, docs, path!, null)) return json({ code: 'invalid_argument', message: 'Not allowed' }, 403)
  await writeDoc(payload, docs, path!, null)
  notifyChange(payload, docs, path!, null, seatOf(user, docs))
  syncSoon(payload, [path!], new URL(req.url).origin)
  return json({ ok: true })
}

/** Owner only: load many documents at once, { docs: {path: data}, replace?: true }. Used for the starter data. */
export async function POST(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  if (!isOwner(user)) return json({ code: 'invalid_argument', message: 'Owner only' }, 403)
  const body = await req.json().catch(() => null)
  if (!body || !isObj(body.docs)) return json({ code: 'invalid_argument', message: 'Expected { docs }' }, 400)
  const entries = Object.entries(body.docs).filter(([p, d]) => parsePath(p) && isObj(d)) as [string, Record<string, unknown>][]
  const docs = await loadDocs(payload)
  if (body.replace) {
    // Everyone's notifications stay: they aren't part of the workspace being replaced.
    for (const path of docs.keys()) if (!(path in body.docs) && !path.startsWith('inbox/')) await writeDoc(payload, docs, path, null)
  }
  for (const [path, data] of entries) await writeDoc(payload, docs, path, data)
  syncSoon(payload, [...docs.keys(), ...entries.map(([p]) => p)], new URL(req.url).origin)
  return json({ ok: true, count: entries.length })
}
