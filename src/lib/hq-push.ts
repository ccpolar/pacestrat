import { createHash } from 'node:crypto'

import type { Payload } from 'payload'
import { generateRequestDetails, generateVAPIDKeys } from 'web-push'

import { open, seal } from './hq-klaviyo'

/* Push notifications: Pace HQ notifications on phones (Android; iPhone once HQ is
   on the Home Screen) and on desktop, even with the app closed.

   - The VAPID key pair (what identifies Pace HQ to the push services) is made on
     first use and kept at push/vapid (col: secret, private key sealed). Nothing to
     set up on Netlify.
   - Each device that turns notifications on stores its subscription at
     push/sub/<sha256 of endpoint> = { seat, uid, sub (sealed), at, ua }.
   - deliver() in hq-notify.ts calls pushNotes() with every new unread notification;
     each goes to the devices of the seat it's for. Gone subscriptions (404/410) are deleted.
   Requests are built with web-push and sent with fetch. */

type Json = Record<string, unknown>
type Sub = { endpoint: string; keys: { p256dh: string; auth: string } }
type Row = { id: number | string; path: string; data: Json }

const TEST = process.env.NODE_ENV !== 'production'
const SUBJECT = 'https://www.pacestrat.com'
const VAPID = 'push/vapid', SUB = 'push/sub/'
// Only the browsers' own push services, so the server never posts to an address someone made up.
const PUSH_HOST = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com|web\.push\.apple\.com)$/

async function find(payload: Payload, path: string) {
  const r = await payload.find({ collection: 'hq-docs', where: { path: { equals: path } }, limit: 1, depth: 0, overrideAccess: true })
  return (r.docs[0] as unknown as Row | undefined) || null
}

/** The VAPID keys, made once and kept in the database. */
export async function vapid(payload: Payload) {
  const row = await find(payload, VAPID)
  if (row) return { publicKey: String(row.data.pub), privateKey: open(row.data.priv as never) }
  const k = generateVAPIDKeys()
  try { await payload.create({ collection: 'hq-docs', data: { path: VAPID, col: 'secret', data: { pub: k.publicKey, priv: seal(k.privateKey), at: new Date().toISOString() } }, overrideAccess: true }) }
  catch { const again = await find(payload, VAPID); if (again) return { publicKey: String(again.data.pub), privateKey: open(again.data.priv as never) } } // made at the same moment elsewhere
  return k
}

export function validSub(v: unknown): Sub | null {
  const s = v as Sub
  if (!s || typeof s.endpoint !== 'string' || !s.keys || typeof s.keys.p256dh !== 'string' || typeof s.keys.auth !== 'string') return null
  let u: URL
  try { u = new URL(s.endpoint) } catch { return null }
  const ok = (u.protocol === 'https:' && PUSH_HOST.test(u.hostname)) || (TEST && u.protocol === 'http:' && u.hostname === 'localhost')
  return ok && s.endpoint.length < 1000 ? { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh.slice(0, 200), auth: s.keys.auth.slice(0, 100) } } : null
}
const subPath = (endpoint: string) => SUB + createHash('sha256').update(endpoint).digest('hex').slice(0, 32)

export async function subscribe(payload: Payload, seat: string, uid: string, sub: Sub, ua: string) {
  const path = subPath(sub.endpoint), data = { seat, uid, sub: seal(JSON.stringify(sub)), at: new Date().toISOString(), ua: ua.slice(0, 160) }
  const row = await find(payload, path)
  if (row) await payload.update({ collection: 'hq-docs', id: row.id, data: { data }, overrideAccess: true })
  else await payload.create({ collection: 'hq-docs', data: { path, col: 'secret', data }, overrideAccess: true })
}
/** Removes a device. Only its own account may (uid), unless force. */
export async function unsubscribe(payload: Payload, endpoint: string, uid?: string) {
  const row = await find(payload, subPath(endpoint))
  if (row && (!uid || String(row.data.uid) === uid)) await payload.delete({ collection: 'hq-docs', id: row.id, overrideAccess: true })
}
async function subsOf(payload: Payload, seats: string[]) {
  const r = await payload.find({ collection: 'hq-docs', where: { and: [{ col: { equals: 'secret' } }, { path: { like: SUB } }] }, pagination: false, depth: 0, overrideAccess: true })
  return (r.docs as unknown as Row[]).filter(d => d.path.startsWith(SUB) && seats.includes(String(d.data.seat)))
}
/** Devices this account has turned on. */
export async function countFor(payload: Payload, seat: string, uid: string) {
  return (await subsOf(payload, [seat])).filter(d => String(d.data.uid) === uid).length
}

export type PushNote = { to: string; title: string; sub?: string; href?: string; kind?: string; id?: string }

/** Sends each note to every device of the seat it's for. Never throws. */
export async function pushNotes(payload: Payload, notes: PushNote[]) {
  try {
    if (!notes.length) return { sent: 0 }
    const rows = await subsOf(payload, [...new Set(notes.map(n => n.to))])
    if (!rows.length) return { sent: 0 }
    const k = await vapid(payload)
    let sent = 0
    for (const row of rows) {
      let sub: Sub
      try { sub = JSON.parse(open(row.data.sub as never)) } catch { continue }
      for (const n of notes.filter(x => x.to === String(row.data.seat))) {
        const body = JSON.stringify({ title: n.title, body: n.sub || '', href: n.href || '', tag: n.id ? 'hq-' + n.id : undefined, kind: n.kind || '' })
        const req = generateRequestDetails(sub, body, { vapidDetails: { subject: SUBJECT, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 86400, urgency: n.kind === 'roas' || n.kind === 'report-fail' ? 'high' : 'normal' })
        try {
          const res = await fetch(req.endpoint, { method: 'POST', headers: req.headers as Record<string, string>, body: req.body ? new Uint8Array(req.body) : undefined, signal: AbortSignal.timeout(8000) })
          if (res.status === 404 || res.status === 410) { await payload.delete({ collection: 'hq-docs', id: row.id, overrideAccess: true }); break }
          if (res.ok) sent++
          else console.error('[hq push]', res.status, await res.text().catch(() => ''))
        } catch (e) { console.error('[hq push]', (e as Error).message) }
      }
    }
    return { sent }
  } catch (e) {
    console.error('[hq push]', e)
    return { sent: 0 }
  }
}
