import { randomBytes } from 'node:crypto'

import { after } from 'next/server'
import type { Payload } from 'payload'

import { loadDocs, writeDoc } from './hq'

/* Notifications: the bell in Pace HQ's top left.
   Each one is a document, inbox/<id> = { to, kind, title, sub, href, at, by, read },
   for one team seat. Only that seat reads it (readable in hq.ts) and only that seat
   marks it read or clears it (canWrite in hq.ts, and /hq/api/inbox).

   They are made here, on the server, after a change is saved (the db route and
   Claude's tools call notifyChange), after the hourly Windsor sync (notifyRoas) and
   after a report goes out (notifyReport). The person who made a change is never
   told about it. Keep the rules in step with hq/CURSOR.md. */

type Json = Record<string, unknown>
type Docs = Awaited<ReturnType<typeof loadDocs>>
export type Note = { to: string; kind: string; title: string; sub?: string; href?: string; by?: string | null }

const KEEP = 150, DAYS = 60
const ids = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []).filter(Boolean).map(String)
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const seats = (docs: Docs) => [...docs.keys()].filter(p => p.startsWith('team/')).map(p => p.slice(5))
const dataOf = (docs: Docs, path: string) => docs.get(path)?.data as Json | undefined

/** A teammate's name, as the app shows it: their profile name, else the seat's. */
export function nameOf(docs: Docs, seat: string | null | undefined) {
  if (!seat) return ''
  const t = dataOf(docs, 'team/' + seat)
  const p = t?.uid != null ? dataOf(docs, 'people/' + String(t.uid)) : undefined
  return str(p?.name) || str(t?.name)
}
const first = (n: string) => n.split(/\s+/)[0] || n
const fmtDay = (d: unknown) => {
  if (!isDate(d)) return ''
  const [y, m, day] = String(d).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, day)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}
const clientName = (docs: Docs, id: unknown) => str(dataOf(docs, 'clients/' + String(id || ''))?.name)
/** The people on a client: its lead and team. Nobody set: the whole team. */
export function clientPeople(docs: Docs, cid: string) {
  const c = dataOf(docs, 'clients/' + cid)
  const who = [...new Set([...ids(c?.lead), ...ids(c?.team)])].filter(s => docs.has('team/' + s))
  return who.length ? who : seats(docs)
}

/** Writes notifications, then trims each person's list to the newest KEEP and the last DAYS days. */
export async function deliver(payload: Payload, notes: Note[], docs0?: Docs) {
  const list = notes.filter(n => n.to && n.title)
  if (!list.length) return 0
  const docs = docs0 || (await loadDocs(payload)), at = new Date().toISOString()
  for (const n of list) {
    const doc: Json = { to: n.to, kind: n.kind, title: n.title.slice(0, 200), at, read: false }
    if (n.sub) doc.sub = n.sub.slice(0, 300)
    if (n.href) doc.href = n.href
    if (n.by) doc.by = n.by
    await writeDoc(payload, docs, 'inbox/' + randomBytes(8).toString('hex'), doc)
  }
  const cut = new Date(Date.now() - DAYS * 864e5).toISOString()
  for (const to of new Set(list.map(n => n.to))) {
    const mine = [...docs].filter(([p, d]) => p.startsWith('inbox/') && d.data.to === to).sort((a, b) => String(b[1].data.at).localeCompare(String(a[1].data.at)))
    const extra = list.filter(n => n.to === to).length
    for (const [i, [p, d]] of mine.entries()) if (i + extra >= KEEP || String(d.data.at) < cut) await writeDoc(payload, docs, p, null)
  }
  return list.length
}

/** Runs after the response, so saving never waits on it and never fails because of it. */
function later(job: () => Promise<unknown>) {
  const run = () => job().catch(e => console.error('[hq notify]', e))
  try { after(run) } catch { void run() }
}

/** What a saved change should tell people. before is the document as it was (null: new), after as saved (null: deleted). */
export function notesFor(docs: Docs, path: string, before: Json | null, after: Json | null, actor: string | null): Note[] {
  const [col, id] = path.split('/'), out: Note[] = []
  const by = nameOf(docs, actor), who = by ? first(by) : 'Someone'
  const add = (to: string[], n: Omit<Note, 'to'>) => [...new Set(to)].filter(s => s !== actor && docs.has('team/' + s)).forEach(s => out.push({ ...n, to: s, by: actor }))
  if (!before && !after) return out

  if (col === 'tasks') {
    const d = (after || before)!, title = str(d.title) || 'An assignment', cn = clientName(docs, d.client)
    const where = [cn, fmtDay(d.date)].filter(Boolean).join(' · ')
    const href = d.client && after ? '#client-' + d.client : '#calendar'
    const wA = ids(after?.who), wB = ids(before?.who)
    if (!before) add(wA, { kind: 'task', title: `${who} assigned you: ${title}`, sub: where, href })
    else if (!after) add(wB, { kind: 'task', title: `${who} removed ${title}`, sub: where, href: '#calendar' })
    else {
      const added = wA.filter(x => !wB.includes(x)), stay = wA.filter(x => wB.includes(x))
      add(added, { kind: 'task', title: `${who} added you to ${title}`, sub: where, href })
      if (str(before.date) !== str(after.date) && isDate(after.date)) add(stay, { kind: 'task', title: `${title} moved to ${fmtDay(after.date)}`, sub: [cn, isDate(before.date) ? 'was ' + fmtDay(before.date) : ''].filter(Boolean).join(' · '), href })
      if (str(before.status) !== str(after.status) && after.status === 'review') {
        const lead = ids(dataOf(docs, 'clients/' + String(after.client || ''))?.lead)
        add([...stay, ...lead], { kind: 'task', title: `${title} is ready for review`, sub: [cn, 'by ' + who].filter(Boolean).join(' · '), href })
      } else if (str(before.status) !== str(after.status) && after.status === 'done') add(stay, { kind: 'task', title: `${who} finished ${title}`, sub: where, href })
    }
  }

  if (col === 'kill') {
    const d = (after || before)!, text = str(d.text) || 'a to-do', wA = ids(after?.who), wB = ids(before?.who)
    if (!before) add(wA, { kind: 'kill', title: `${who} put ${text} on your Kill List`, sub: str(d.note).slice(0, 140), href: '#kill' })
    else if (after) {
      add(wA.filter(x => !wB.includes(x)), { kind: 'kill', title: `${who} added you to ${text}`, sub: 'Kill List', href: '#kill' })
      if (after.done && !before.done) add(ids(after.by), { kind: 'kill', title: `${text} is done`, sub: 'Kill List · checked off by ' + who, href: '#kill' })
    }
  }

  if (col === 'clients' && after && !after.example) {
    const name = str(after.name) || 'A new client', href = '#client-' + id
    if (!before) add(seats(docs), { kind: 'client', title: `New client: ${name}`, sub: `Added by ${who}`, href })
    else {
      const lA = ids(after.lead), lB = ids(before.lead)
      add(lA.filter(x => !lB.includes(x)), { kind: 'client', title: `You're now the lead on ${name}`, sub: `Set by ${who}`, href })
      add(ids(after.team).filter(x => !ids(before.team).includes(x) && !lA.includes(x)), { kind: 'client', title: `You were added to ${name}`, sub: `By ${who}`, href })
    }
  }
  return out
}

/** Called after a change is saved: works out who to tell, after the response goes out. */
export function notifyChange(payload: Payload, docs: Docs, path: string, after: Json | null, actor: string | null) {
  const before = (docs.get(path)?.data as Json | undefined) ?? null
  const notes = notesFor(docs, path, before, after, actor)
  if (notes.length) later(() => deliver(payload, notes))
}

/* ── ROAS under the floor ───────────────────────────────────────────────
   Same test as the red alert in Needs attention (clientAlerts in hq/app.js):
   paid ROAS over the last 7 synced days under ROAS_FLOOR, on at least
   ROAS_MIN_SPEND. People hear when a client drops under, and again when it
   recovers; secret doc notify/roas remembers who is under. */
export const ROAS_FLOOR = 2.5, ROAS_MIN_SPEND = 100

export function roas7(m: Json | undefined) {
  if (!m || m.example || !m.ch || typeof m.ch !== 'object') return null
  const days = Number(m.days) || 0
  let s = 0, r = 0
  for (const [k, v] of Object.entries(m.ch as Record<string, { s?: number[]; r?: number[] }>)) {
    for (let i = Math.max(0, days - 7); i < days; i++) {
      s += +(v?.s?.[i] ?? 0) || 0
      if (k !== 'klaviyo') r += +(v?.r?.[i] ?? 0) || 0
    }
  }
  return { s, r, roas: s ? r / s : 0 }
}

const ROAS_PATH = 'notify/roas'
export async function notifyRoas(payload: Payload) {
  const docs = await loadDocs(payload)
  const found = await payload.find({ collection: 'hq-docs', where: { path: { equals: ROAS_PATH } }, limit: 1, depth: 0, overrideAccess: true })
  const row = found.docs[0] as unknown as { id: number | string; data?: Json } | undefined
  const was = (row?.data?.low || {}) as Record<string, number>, low: Record<string, number> = {}, notes: Note[] = []
  const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
  for (const [p, d] of docs) {
    if (!p.startsWith('clients/') || d.data.example || d.data.status === 'churned' || d.data.status === 'paused') continue
    const cid = p.slice(8), k = roas7(dataOf(docs, 'metrics/' + cid))
    if (!k) continue
    const name = str(d.data.name) || 'A client', href = '#client-' + cid
    if (k.s >= ROAS_MIN_SPEND && k.roas < ROAS_FLOOR) {
      low[cid] = Math.round(k.roas * 100) / 100
      if (!(cid in was)) clientPeople(docs, cid).forEach(to => notes.push({ to, kind: 'roas', title: `${name} ROAS dropped to ${k.roas.toFixed(2)}x`, sub: `Under ${ROAS_FLOOR}x · last 7 days: ${usd(k.r)} revenue on ${usd(k.s)} spend`, href }))
    } else if (cid in was && k.s >= ROAS_MIN_SPEND) {
      clientPeople(docs, cid).forEach(to => notes.push({ to, kind: 'roas-ok', title: `${name} ROAS is back to ${k.roas.toFixed(2)}x`, sub: `Over ${ROAS_FLOOR}x again over the last 7 days`, href }))
    } else if (cid in was) low[cid] = was[cid] // too little spend to judge: no change
  }
  const data = { low, at: new Date().toISOString() }
  if (row) await payload.update({ collection: 'hq-docs', id: row.id, data: { data }, overrideAccess: true })
  else await payload.create({ collection: 'hq-docs', data: { path: ROAS_PATH, col: 'secret', data }, overrideAccess: true })
  await deliver(payload, notes, docs)
  return { low: Object.keys(low).length, sent: notes.length }
}

/** After a report goes out, or fails to: the client's people hear about it. */
export async function notifyReport(payload: Payload, id: string, res: { ok: boolean; error?: string; to?: string[] }, scheduled: boolean, byName?: string) {
  const docs = await loadDocs(payload), r = dataOf(docs, 'reports/' + id)
  if (!r) return
  const cid = String(r.client || ''), cn = clientName(docs, cid), name = str(r.name) || 'Report'
  const actorSeat = byName ? seats(docs).find(s => nameOf(docs, s) === byName || str(dataOf(docs, 'team/' + s)?.email).toLowerCase() === byName.toLowerCase()) : undefined
  const to = (cid && docs.has('clients/' + cid) ? clientPeople(docs, cid) : seats(docs)).filter(s => s !== actorSeat)
  const label = [cn, name].filter(Boolean).join(' · ')
  await deliver(payload, to.map(s => res.ok
    ? { to: s, kind: 'report', title: `${label} sent`, sub: `${scheduled ? 'Scheduled send' : 'Sent by ' + (actorSeat ? nameOf(docs, actorSeat) : byName)} · to ${(res.to || []).length} recipient${(res.to || []).length === 1 ? '' : 's'}`, href: '#reports' }
    : { to: s, kind: 'report-fail', title: `${label} didn't send`, sub: String(res.error || 'Unknown error').slice(0, 200), href: '#reports' }), docs)
}
