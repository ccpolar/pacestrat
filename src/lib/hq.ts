/* Pace HQ server side: who is asking, what they can read, and whether a
   write is allowed. Used by the routes under src/app/(hq)/hq. The browser app
   (hq/app.js) hides what a role can't do; this is where it's enforced. */
import config from '@payload-config'
import { getPayload, type Payload } from 'payload'

import { isAdminUser, isHqUser } from './access'

export const HQ_COLS = ['team', 'roles', 'claims', 'people', 'clients', 'tasks', 'reports', 'integrations', 'metrics', 'kill', 'inbox', 'ctodo'] as const
export type HqCol = (typeof HQ_COLS)[number]
type Json = Record<string, unknown>
export type HqUser = { id: number | string; email: string; name?: string | null; accountType?: string | null; collection?: string }

const PATH_RE = new RegExp(`^(${HQ_COLS.join('|')})/([\\w.@+-]{1,100})$`)
export const parsePath = (path: unknown) => {
  const m = typeof path === 'string' ? PATH_RE.exec(path) : null
  return m ? { col: m[1] as HqCol, id: m[2] } : null
}

export async function hqSession(headers: Headers) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers })
  return { payload, user: isHqUser(user as never) ? (user as unknown as HqUser) : null }
}

export const isOwner = (u: HqUser) => isAdminUser(u as never)

/** Every HQ document, keyed by path. The workspace is small (tens of KB). */
export async function loadDocs(payload: Payload) {
  // Only workspace collections: the same table also keeps Claude connections (col "oauth"), which no one reads through here.
  const res = await payload.find({ collection: 'hq-docs', where: { col: { in: [...HQ_COLS] } }, pagination: false, depth: 0, overrideAccess: true })
  const docs = new Map<string, { id: number | string; data: Json; updatedAt: string }>()
  for (const d of res.docs as unknown as { id: number | string; path: string; data: Json; updatedAt: string }[]) {
    docs.set(d.path, { id: d.id, data: d.data, updatedAt: d.updatedAt })
  }
  return docs
}
type Docs = Awaited<ReturnType<typeof loadDocs>>

const sameEmail = (a: unknown, b: unknown) =>
  typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase()

/** The team seat this account holds: linked by account id, or by invite email. */
export function seatOf(user: HqUser, docs: Docs) {
  const uid = String(user.id)
  let byEmail: string | null = null
  for (const [path, d] of docs) {
    if (!path.startsWith('team/')) continue
    if (d.data.uid != null && String(d.data.uid) === uid) return path.slice(5)
    if (!byEmail && d.data.uid == null && sameEmail(d.data.email, user.email)) byEmail = path.slice(5)
  }
  return byEmail
}

export function permsOf(user: HqUser, docs: Docs): Record<string, boolean> | 'all' | null {
  if (isOwner(user)) return 'all'
  const seat = seatOf(user, docs)
  if (!seat) return null
  const hasRoles = [...docs.keys()].some(p => p.startsWith('roles/'))
  if (!hasRoles) return 'all' // same as the app: no roles yet means every teammate can do everything
  const roleId = docs.get('team/' + seat)?.data.roleId
  const perms = roleId ? docs.get('roles/' + roleId)?.data.perms : null
  return perms && typeof perms === 'object' ? (perms as Record<string, boolean>) : {}
}

/** Whether this account may hold a permission: the owner always, a linked teammate per their role. */
export function hasPerm(user: HqUser, docs: Docs, key: string) {
  const p = permsOf(user, docs)
  return p === 'all' || (!!p && p[key] === true)
}

/** Why this account can't use HQ from Claude, or null if it can: it needs a team seat and the Ask Claude permission. */
export function claudeBlock(user: HqUser, docs: Docs): string | null {
  if (isOwner(user)) return null
  if (seatOf(user, docs) === null)
    return "Your login isn't linked to a seat on the team yet. Open Pace HQ, pick your name, and connect Claude once it's confirmed."
  if (!hasPerm(user, docs, 'ai')) return "Your role doesn't include Ask Claude. Ask whoever runs Pace HQ to turn it on for your role in Settings."
  return null
}

/** What this account may read. Accounts not yet on the team only see enough to pick their seat. */
export function readable(user: HqUser, docs: Docs) {
  const out: Record<string, Json> = {}
  const linked = isOwner(user) || seatOf(user, docs) !== null
  const uid = String(user.id), seat = seatOf(user, docs)
  for (const [path, d] of docs) {
    if (!linked && !(path.startsWith('team/') || path.startsWith('roles/') || path === 'claims/' + uid)) continue
    // Notifications: each person sees only their own, owners included.
    if (path.startsWith('inbox/') && (!seat || d.data.to !== seat)) continue
    out[path] = d.data
  }
  return out
}

const without = (o: Json | null | undefined, keys: string[]) => {
  const c = { ...(o || {}) }
  keys.forEach(k => delete c[k])
  return JSON.stringify(c)
}
/** Who has checked off a Kill List to-do. One person: done says it. Several: doneWho, or everyone for an older item marked done. */
function killParts(d: Json, who: string[]) {
  if (who.length < 2) return d.done ? [...who] : []
  const dw = d.doneWho && typeof d.doneWho === 'object' && !Array.isArray(d.doneWho) ? Object.keys(d.doneWho as Json) : d.done ? who : []
  return who.filter(x => dw.includes(x)).sort()
}
const ids = (v: unknown) => (Array.isArray(v) ? v.map(String) : [])

/** Can this account set (after != null) or delete (after == null) this document? */
export function canWrite(user: HqUser, docs: Docs, path: string, after: Json | null): boolean {
  const p = parsePath(path)
  if (!p) return false
  const before0 = docs.get(path)?.data ?? null
  // Kill List: only the people a to-do is for may check it off or reopen it (anyone, if it's for no one). Owners too.
  // With several people, each checks off their own part (doneWho); it's done once everyone has.
  // Editing who it's for may carry marks over, but never adds or removes anyone else's.
  // Notifications are made by the server. Their person may mark one read or unread, or clear it; nothing else.
  if (p.col === 'inbox') {
    const seat = seatOf(user, docs)
    if (!before0 || !seat || before0.to !== seat) return false
    return after === null || (typeof after.read === 'boolean' && without(before0, ['read']) === without(after, ['read']))
  }
  if (p.col === 'kill' && before0 && after) {
    const whoOf = (d: Json) => (Array.isArray(d.who) ? d.who : [d.who]).filter(Boolean).map(String)
    const whoB = whoOf(before0), whoA = whoOf(after), seat = seatOf(user, docs) ?? ''
    const mB = killParts(before0, whoB), mA = killParts(after, whoA)
    if (mA.some(x => !mB.includes(x) && x !== seat)) return false
    if (mB.some(x => whoA.includes(x) && !mA.includes(x) && x !== seat)) return false
    if (whoA.length > 1 && !!after.done !== (mA.length === whoA.length)) return false
  }
  if (isOwner(user)) return true
  const uid = String(user.id)
  const before = docs.get(path)?.data ?? null

  // Your own seat request and profile, and only yours.
  if (p.col === 'claims') return p.id === uid
  if (p.col === 'people') return p.id === uid && seatOf(user, docs) !== null
  if (p.col === 'team' || p.col === 'roles') return false

  const perms = permsOf(user, docs)
  if (!perms) return false
  const can = (k: string) => perms === 'all' || perms[k] === true

  switch (p.col) {
    case 'clients':
      if (after === null) return can('removeClients')
      if (can('clients')) return true
      // Assets only: may change the client's assets list and nothing else.
      return can('assets') && !!before && without(before, ['assets']) === without(after, ['assets'])
    case 'tasks': {
      if (can('tasks')) return true
      if (!can('ownTasks') || !before || after === null) return false
      const seat = seatOf(user, docs)!
      return ids(before.who).includes(seat) && JSON.stringify(ids(before.who)) === JSON.stringify(ids(after.who))
    }
    case 'kill':
      // The Kill List: any teammate with a seat adds and deletes items; checking off is limited above.
      return true
    case 'ctodo':
      // Client to-dos (the client checks them off in their portal, /portal/api/todo): whoever edits clients.
      return can('clients')
    case 'reports':
      return can('reports')
    case 'integrations':
    case 'metrics':
      return can('integrations')
  }
  return false
}

export async function writeDoc(payload: Payload, docs: Docs, path: string, data: Json | null) {
  const existing = docs.get(path)
  if (data === null) {
    if (existing) await payload.delete({ collection: 'hq-docs', id: existing.id, overrideAccess: true })
    return
  }
  const col = path.split('/')[0]
  if (existing) await payload.update({ collection: 'hq-docs', id: existing.id, data: { data }, overrideAccess: true })
  else await payload.create({ collection: 'hq-docs', data: { path, col, data }, overrideAccess: true })
}

/** A cheap fingerprint of what the reader can see, so polls can answer "nothing changed". */
/** The workspace's version for this account, without loading it: how many workspace documents
    there are and when the latest changed (any add, edit or delete moves one of them), plus who is
    asking and when their account last changed. The app checks it every few seconds; only when it
    moves is the whole workspace loaded again. */
export async function quickRev(payload: Payload, user: HqUser) {
  const r = await payload.find({ collection: 'hq-docs', where: { col: { in: [...HQ_COLS] } }, sort: '-updatedAt', limit: 1, depth: 0, overrideAccess: true, select: { updatedAt: true } })
  const latest = (r.docs[0] as { updatedAt?: string } | undefined)?.updatedAt || ''
  return `${r.totalDocs}.${latest}.${user.id}.${(user as { updatedAt?: string }).updatedAt || ''}`
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  })
