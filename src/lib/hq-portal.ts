/* The client portal (/portal): a client's own view of their account with Pace.

   A client login is a `users` account with accountType 'client' (src/lib/access.ts).
   It is never a Pace HQ user: every /hq page and API, uploads and the Claude
   connector refuse it. Which client it sees is kept server-side, in hq-docs at
   portal/<user id> = { cid, email, name, by, at, joined, seen } (col "secret", so
   the workspace never loads it and no one can edit it through /hq/api/db).
   Team members with the "Client logins" permission make and remove these in
   Pace HQ (/hq/api/portal); the login's owner chooses their password from a
   one-time link (hq-mail.ts, kind 'portal').

   What a client sees is built here, field by field (portalView): their client's
   name, channels, ROAS goal, brand brief, assets and links, their numbers, and
   the to-dos the team set for them (ctodo/<id>). Never the team's working notes,
   budget, fee, ad account IDs, contacts, onboarding, assignments, other clients,
   or anything about the team beyond the names on the account. */
import config from '@payload-config'
import { getPayload, type Payload } from 'payload'

import { isClientUser, isHqUser } from './access'
import { hasPerm, loadDocs, type HqUser } from './hq'
import { metaAccount } from './hq-meta-ads'

type Json = Record<string, unknown>
type Docs = Awaited<ReturnType<typeof loadDocs>>
export type PortalLink = { cid: string; email: string; name: string; by: string; at: string; joined?: string; seen?: string }

type Who = { cid: string; preview: boolean; link: { id: number | string; data: PortalLink } | null }
export type PortalSession =
  | { payload: Payload; who: Who; docs: Docs; user: HqUser; why?: undefined }
  | { payload: Payload; who: null; why: 'signed_out' | 'unlinked' | 'team'; docs?: undefined; user?: HqUser }

const PATH = (uid: number | string) => 'portal/' + String(uid)

export async function readLink(payload: Payload, uid: number | string) {
  const r = await payload.find({ collection: 'hq-docs', where: { path: { equals: PATH(uid) } }, limit: 1, depth: 0, overrideAccess: true })
  const d = r.docs[0] as unknown as { id: number | string; data: PortalLink } | undefined
  return d && typeof d.data?.cid === 'string' ? d : null
}

export async function setLink(payload: Payload, uid: number | string, data: PortalLink) {
  const cur = await readLink(payload, uid)
  if (cur) await payload.update({ collection: 'hq-docs', id: cur.id, data: { data }, overrideAccess: true })
  else await payload.create({ collection: 'hq-docs', data: { path: PATH(uid), col: 'secret', data }, overrideAccess: true })
}

export async function dropLink(payload: Payload, uid: number | string) {
  const cur = await readLink(payload, uid)
  if (cur) await payload.delete({ collection: 'hq-docs', id: cur.id, overrideAccess: true })
}

/** Every client login there is, with the user id it belongs to. */
export async function allLinks(payload: Payload) {
  const r = await payload.find({ collection: 'hq-docs', where: { and: [{ col: { equals: 'secret' } }, { path: { like: 'portal/' } }] }, pagination: false, depth: 0, overrideAccess: true })
  return (r.docs as unknown as { path: string; data: PortalLink }[])
    .filter(d => d.path.startsWith('portal/') && typeof d.data?.cid === 'string')
    .map(d => ({ uid: d.path.slice(7), ...d.data }))
}

/** May this Pace HQ account manage client logins? The owner, or a role with "Client logins". */
export const canManagePortal = (user: HqUser, docs: Docs) => hasPerm(user, docs, 'portal')

/**
 * Who is asking for the portal, and which client they get.
 * - A client login whose client still exists: that client.
 * - A Pace HQ account that can see performance, asking with ?as=<client id>: a read-only preview of that client's portal.
 * Anyone else gets who: null, with why (signed out, a client login with no client, or a team account).
 */
export async function portalSession(headers: Headers, as?: string | null): Promise<PortalSession> {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers })
  const u = user as unknown as (HqUser & { collection?: string }) | null
  if (!u || u.collection !== 'users') return { payload, who: null, why: 'signed_out' }
  if (isClientUser(u as never)) {
    const link = await readLink(payload, u.id)
    const docs = link ? await loadDocs(payload) : null
    if (!link || !docs?.has('clients/' + link.data.cid)) return { payload, who: null, why: 'unlinked', user: u }
    return { payload, docs: docs!, user: u, who: { cid: link.data.cid, preview: false, link } }
  }
  if (isHqUser(u as never) && as) {
    const docs = await loadDocs(payload)
    if (docs.has('clients/' + as) && hasPerm(u, docs, 'perf')) return { payload, docs, user: u, who: { cid: as, preview: true, link: null } }
  }
  return { payload, who: null, why: 'team', user: u }
}

/** Notes that the client opened the portal, at most once an hour (shown on the team's Client logins page). */
export async function markSeen(payload: Payload, uid: number | string, link: { id: number | string; data: PortalLink }) {
  if (link.data.seen && Date.now() - Date.parse(link.data.seen) < 3600e3) return
  await payload.update({ collection: 'hq-docs', id: link.id, data: { data: { ...link.data, seen: new Date().toISOString() } }, overrideAccess: true })
}

const str = (v: unknown, n = 2000) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
const arr = (v: unknown) => (Array.isArray(v) ? v : []) as unknown[]
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const https = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v.trim()) ? v.trim().slice(0, 2000) : '')
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const nums = (v: unknown) => arr(v).map(x => (typeof x === 'number' && isFinite(x) ? x : +String(x ?? 0) || 0))

/** A teammate's name as the app shows it (their profile name, else the seat's). */
function teamName(docs: Docs, seat: unknown) {
  const t = docs.get('team/' + String(seat || ''))?.data
  if (!t) return ''
  const p = t.uid != null ? docs.get('people/' + String(t.uid))?.data : undefined
  return str(p?.name, 80) || str(t.name, 80)
}

/** The client's numbers, the parts the charts need. Sample numbers are never shown to a client. */
function metricsView(m: Json | undefined) {
  if (!m || m.example || !m.syncedAt || !isDate(m.start) || !(+String(m.days) > 0)) return null
  const ch: Record<string, { s: number[]; r: number[]; o: number[] }> = {}
  for (const [k, v] of Object.entries(obj(m.ch))) if (/^[a-z]{2,20}$/.test(k)) ch[k] = { s: nums(obj(v).s), r: nums(obj(v).r), o: nums(obj(v).o) }
  return { start: m.start, days: +String(m.days), ch, syncedAt: str(m.syncedAt, 40) }
}

/** A client to-do as the portal shows it. */
export function todoView(id: string, d: Json) {
  return { id, title: str(d.title, 200), note: str(d.note, 1500), due: isDate(d.due) ? d.due : '', done: !!d.done, doneAt: str(d.doneAt, 40), doneBy: str(d.doneBy, 80), at: str(d.at, 40) }
}

/** Everything the portal shows for one client, and nothing else. */
export function portalView(docs: Docs, cid: string) {
  const c = docs.get('clients/' + cid)!.data
  const b = obj(c.brief)
  const team = [...new Set([str(c.lead, 100), ...arr(c.team).map(x => str(x, 100))])].filter(Boolean)
  return {
    client: {
      id: cid,
      name: str(c.name, 120),
      industry: str(c.industry, 120),
      since: str(c.since, 10),
      channels: arr(c.channels).map(x => str(x, 20)).filter(Boolean),
      goalRoas: +String(c.goalRoas ?? '') || null,
      brief: { voice: str(b.voice), audience: str(b.audience), offers: str(b.offers), donts: str(b.donts) },
      assets: arr(c.assets).map(a0 => {
        const a = obj(a0), assetId = /^[\w-]{1,64}$/.test(String(a.assetId ?? '')) ? String(a.assetId) : ''
        return { id: str(a.id, 40), name: str(a.name, 120), kind: str(a.kind, 30), url: https(a.url), assetId, img: !!a.img && !!assetId, added: isDate(a.added) ? a.added : '' }
      }).filter(a => a.name && (a.url || a.assetId)),
      links: arr(c.links).map(l0 => { const l = obj(l0); return { label: str(l.label, 120), url: https(l.url), cat: str(l.cat, 40) || 'Other' } }).filter(l => l.label && l.url),
    },
    team: { lead: teamName(docs, c.lead), people: team.map(s => teamName(docs, s)).filter(Boolean) },
    metrics: metricsView(docs.get('metrics/' + cid)?.data),
    meta: !!metaAccount(docs, cid),
    todos: [...docs].filter(([p, d]) => p.startsWith('ctodo/') && d.data.cid === cid).map(([p, d]) => todoView(p.slice(6), d.data)),
  }
}
