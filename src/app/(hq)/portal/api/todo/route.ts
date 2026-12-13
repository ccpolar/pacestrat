import { after } from 'next/server'
import { headers } from 'next/headers'

import { json, writeDoc } from '@/lib/hq'
import { clientPeople, deliver } from '@/lib/hq-notify'
import { portalSession, todoView } from '@/lib/hq-portal'

export const dynamic = 'force-dynamic'

/** { id, done } checks off (or reopens) one of the client's to-dos. Only a client login, only its own client's to-dos,
    and only that: the team writes the to-dos in Pace HQ. The people on the client, and whoever added it, hear about it. */
export async function POST(req: Request) {
  const s = await portalSession(await headers())
  if (!s.who) return json({ code: s.why === 'signed_out' ? 'unauthenticated' : 'blocked_by_policy' }, s.why === 'signed_out' ? 401 : 403)
  if (s.who.preview) return json({ code: 'blocked_by_policy', message: 'This is a preview. Only the client can check off their to-dos.' }, 403)
  const body = await req.json().catch(() => null) as { id?: unknown; done?: unknown } | null
  const id = typeof body?.id === 'string' && /^[\w.@+-]{1,100}$/.test(body.id) ? body.id : ''
  if (!id || typeof body?.done !== 'boolean') return json({ code: 'invalid_argument' }, 400)
  const { payload, docs, user } = s, cid = s.who.cid, path = 'ctodo/' + id
  const before = docs.get(path)?.data
  if (!before || before.cid !== cid) return json({ code: 'not_found', message: 'That to-do isn’t here any more.' }, 404)
  if (!!before.done === body.done) return json({ ok: true, todo: todoView(id, before) })
  const who = (user.name || '').trim() || user.email
  const data = body.done ? { ...before, done: true, doneAt: new Date().toISOString(), doneBy: who } : { ...before, done: false, doneAt: '', doneBy: '' }
  await writeDoc(payload, docs, path, data)
  if (body.done) {
    const cname = String(docs.get('clients/' + cid)?.data.name || 'A client'), to = [...new Set([...clientPeople(docs, cid), ...(typeof before.by === 'string' && docs.has('team/' + before.by) ? [before.by] : [])])]
    const run = () => deliver(payload, to.map(t => ({ to: t, kind: 'client', title: `${cname} checked off: ${String(before.title || 'a to-do').slice(0, 120)}`, sub: `Client to-do · ${who}`, href: '#client-' + cid, about: [t] })), docs).catch(e => console.error('[portal todo]', e))
    try { after(run) } catch { void run() }
  }
  return json({ ok: true, todo: todoView(id, data) })
}
