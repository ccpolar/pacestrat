import { randomBytes } from 'node:crypto'

import { after } from 'next/server'
import type { Payload } from 'payload'

import { loadDocs, writeDoc } from './hq'
import { postDiscord } from './hq-discord'
import { pushNotes, type PushNote } from './hq-push'

/* Notifications: the bell in Pace HQ's top left.
   Each one is a document, inbox/<id> = { to, kind, title, sub, href, at, by, about, read },
   for one team seat. Only that seat reads it (readable in hq.ts) and only that seat
   marks it read or clears it (canWrite in hq.ts, and /hq/api/inbox).

   Everyone on the team hears about everything. Each event is written once per
   seat, worded for that person ("assigned you"). Whoever made the change gets it
   already read, so it's in their list but never counts as new, unless they gave the
   work to themselves (an assignment, a to-do, a client): then it's new and pushed like anyone's. `about` lists the
   people the event concerns, and `by` who made it; the panel's person filter uses both.

   They are made here, on the server, after a change is saved (the db route and
   Claude's tools call notifyChange), after the hourly Windsor sync (notifyRoas) and
   after a report goes out (notifyReport). Each event is also posted once to Discord
   when DISCORD_WEBHOOK_URL is set (hq-discord.ts), worded for the team as a whole.
   Keep the rules in step with hq/CURSOR.md. */

type Json = Record<string, unknown>
type Docs = Awaited<ReturnType<typeof loadDocs>>
export type Note = { to: string; kind: string; title: string; sub?: string; href?: string; by?: string | null; about?: string[]; read?: boolean }
/** One event, before it's written for each person: title and sub may depend on who reads them. */
/** assign: this event gives someone work. Then whoever made it hears it too, as new, if they gave it to themselves. */
type Ev = { kind: string; about: string[]; assign?: boolean; href?: string; title: (to: string) => string; sub?: (to: string) => string }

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
/** The people on a client: its lead and team. */
export function clientPeople(docs: Docs, cid: string) {
  const c = dataOf(docs, 'clients/' + cid)
  return [...new Set([...ids(c?.lead), ...ids(c?.team)])].filter(s => docs.has('team/' + s))
}
/** "you", "Sam", "you and Kai", "Sam, Kai and Olive", as read by `to`; "yourself" when `to` made the change. */
function people(docs: Docs, list: string[], to: string, actor?: string | null) {
  const n = [...new Set(list)].sort((a, b) => (a === to ? -1 : b === to ? 1 : 0)).map(s => (s === to ? (actor && to === actor ? 'yourself' : 'you') : first(nameOf(docs, s)) || 'someone'))
  return n.length < 2 ? n[0] || '' : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1]
}

/** Writes one event for every seat on the team: unread, except for the person who made it. */
function expand(docs: Docs, evs: Ev[], actor: string | null): Note[] {
  const all = seats(docs)
  return evs.flatMap(e => all.map(to => ({ to, kind: e.kind, title: e.title(to), sub: e.sub?.(to), href: e.href, by: actor, about: [...new Set(e.about)], read: !!actor && to === actor && !(e.assign && e.about.includes(actor)) })))
}

/** Writes notifications, then trims each person's list to the newest KEEP and the last DAYS days. */
export async function deliver(payload: Payload, notes: Note[], docs0?: Docs) {
  const list = notes.filter(n => n.to && n.title)
  if (!list.length) return 0
  const docs = docs0 || (await loadDocs(payload)), at = new Date().toISOString(), push: PushNote[] = []
  for (const n of list) {
    const id = randomBytes(8).toString('hex')
    const doc: Json = { to: n.to, kind: n.kind, title: n.title.slice(0, 200), at, read: !!n.read }
    if (n.sub) doc.sub = n.sub.slice(0, 300)
    if (n.href) doc.href = n.href
    if (n.by) doc.by = n.by
    if (n.about?.length) doc.about = n.about
    await writeDoc(payload, docs, 'inbox/' + id, doc)
    if (!n.read) push.push({ to: n.to, title: String(doc.title), sub: n.sub, href: n.href, kind: n.kind, id })
  }
  // Phones and desktops with notifications turned on (hq-push.ts)
  await pushNotes(payload, push)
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

/** The events a saved change makes. before is the document as it was (null: new), after as saved (null: deleted). */
function eventsFor(docs: Docs, path: string, before: Json | null, after: Json | null, actor: string | null): Ev[] {
  const [col, id] = path.split('/'), evs: Ev[] = []
  if (!before && !after) return []
  const byName = first(nameOf(docs, actor)) || 'Someone'
  const W = (to: string) => (actor && to === actor ? 'You' : byName)
  const P = (list: string[], to: string) => people(docs, list, to, actor)
  // Someone giving work to only themselves, read by anyone else: "Olive took on", not "Olive assigned Olive".
  const solo = (list: string[], to: string) => !!actor && to !== actor && list.length === 1 && list[0] === actor
  const ev = (e: Ev) => evs.push({ ...e, about: e.about.filter(s => docs.has('team/' + s)) })

  if (col === 'tasks') {
    const d = (after || before)!, title = str(d.title) || 'An assignment', cn = clientName(docs, d.client)
    const where = [cn, fmtDay(d.date)].filter(Boolean).join(' · ')
    const href = d.client && after ? '#client-' + d.client : '#calendar'
    const wA = ids(after?.who), wB = ids(before?.who)
    if (!before) ev({ kind: 'task', assign: true, about: wA, href, title: to => solo(wA, to) ? `${byName} took on ${title}` : wA.length ? `${W(to)} assigned ${P(wA, to)}: ${title}` : `${W(to)} added ${title}`, sub: () => where })
    else if (!after) ev({ kind: 'task', about: wB, href: '#calendar', title: to => `${W(to)} removed ${title}`, sub: () => where })
    else {
      const added = wA.filter(x => !wB.includes(x))
      if (added.length) ev({ kind: 'task', assign: true, about: added, href, title: to => solo(added, to) ? `${byName} joined ${title}` : `${W(to)} added ${P(added, to)} to ${title}`, sub: () => where })
      if (str(before.date) !== str(after.date) && isDate(after.date)) ev({ kind: 'task', about: wA, href, title: () => `${title} moved to ${fmtDay(after.date)}`, sub: to => [cn, isDate(before.date) ? 'was ' + fmtDay(before.date) : '', 'by ' + (W(to) === 'You' ? 'you' : byName)].filter(Boolean).join(' · ') })
      if (str(before.status) !== str(after.status) && after.status === 'review') {
        const lead = ids(dataOf(docs, 'clients/' + String(after.client || ''))?.lead)
        ev({ kind: 'task', about: [...wA, ...lead], href, title: () => `${title} is ready for review`, sub: to => [cn, 'by ' + (W(to) === 'You' ? 'you' : byName)].filter(Boolean).join(' · ') })
      } else if (str(before.status) !== str(after.status) && after.status === 'done') ev({ kind: 'task', about: wA, href, title: to => `${W(to)} finished ${title}`, sub: () => where })
    }
  }

  if (col === 'kill') {
    const d = (after || before)!, text = str(d.text) || 'a to-do', wA = ids(after?.who), wB = ids(before?.who)
    if (!before) ev({ kind: 'kill', assign: true, about: wA, href: '#kill', title: to => `${W(to)} added ${text} to the Kill List`, sub: to => [wA.length ? 'For ' + P(wA, to) : 'For anyone', str(d.note).slice(0, 120)].filter(Boolean).join(' · ') })
    else if (after) {
      const added = wA.filter(x => !wB.includes(x))
      if (added.length) ev({ kind: 'kill', assign: true, about: added, href: '#kill', title: to => solo(added, to) ? `${byName} joined ${text}` : `${W(to)} added ${P(added, to)} to ${text}`, sub: () => 'Kill List' })
      if (after.done && !before.done) ev({ kind: 'kill', about: [...ids(after.by), ...wA], href: '#kill', title: () => `${text} is done`, sub: to => 'Kill List · checked off by ' + (W(to) === 'You' ? 'you' : byName) })
    }
  }

  if (col === 'clients' && after && !after.example) {
    const name = str(after.name) || 'A new client', href = '#client-' + id
    const lA = ids(after.lead), on = [...lA, ...ids(after.team)]
    if (!before) ev({ kind: 'client', about: on, href, title: () => after.isNew === false ? `Client added: ${name}` : `New client: ${name}`, sub: to => [`Added by ${W(to) === 'You' ? 'you' : byName}`, lA.length ? 'lead ' + P(lA, to) : ''].filter(Boolean).join(' · ') })
    else {
      const newLead = lA.filter(x => !ids(before.lead).includes(x))
      const joined = ids(after.team).filter(x => !ids(before.team).includes(x) && !lA.includes(x))
      if (newLead.length) ev({ kind: 'client', assign: true, about: newLead, href, title: to => solo(newLead, to) ? `${byName} took the lead on ${name}` : `${W(to)} made ${P(newLead, to)} the lead on ${name}`, sub: () => 'Client' })
      if (joined.length) ev({ kind: 'client', assign: true, about: joined, href, title: to => solo(joined, to) ? `${byName} joined ${name}` : `${W(to)} added ${P(joined, to)} to ${name}`, sub: () => 'Client team' })
    }
  }
  return evs
}
/** The same, written for each person on the team. */
export const notesFor = (docs: Docs, path: string, before: Json | null, after: Json | null, actor: string | null): Note[] => expand(docs, eventsFor(docs, path, before, after, actor), actor)

/** Posts events to Discord, worded for nobody in particular ("Olive assigned Sam"). */
export const announce = (evs: Ev[]) => postDiscord(evs.map(e => ({ kind: e.kind, title: e.title(''), sub: e.sub?.(''), href: e.href ?? '' })))

/** Called after a change is saved: works out what to tell the team, after the response goes out. */
export function notifyChange(payload: Payload, docs: Docs, path: string, after: Json | null, actor: string | null) {
  const before = (docs.get(path)?.data as Json | undefined) ?? null
  const evs = eventsFor(docs, path, before, after, actor)
  if (evs.length) later(() => Promise.all([deliver(payload, expand(docs, evs, actor)), announce(evs)]))
}

/* ── ROAS under the floor ───────────────────────────────────────────────
   Same test as the red alert in Needs attention (clientAlerts in hq/app.js):
   paid ROAS over the last 7 synced days under ROAS_FLOOR, on at least
   ROAS_MIN_SPEND. The team hears when a client drops under, and again when it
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
  const was = (row?.data?.low || {}) as Record<string, number>, low: Record<string, number> = {}, evs: Ev[] = []
  const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
  for (const [p, d] of docs) {
    if (!p.startsWith('clients/') || d.data.example || d.data.status === 'churned' || d.data.status === 'paused') continue
    const cid = p.slice(8), k = roas7(dataOf(docs, 'metrics/' + cid))
    if (!k) continue
    const name = str(d.data.name) || 'A client', href = '#client-' + cid, about = clientPeople(docs, cid)
    if (k.s >= ROAS_MIN_SPEND && k.roas < ROAS_FLOOR) {
      low[cid] = Math.round(k.roas * 100) / 100
      if (!(cid in was)) evs.push({ kind: 'roas', about, href, title: () => `${name} ROAS dropped to ${k.roas.toFixed(2)}x`, sub: () => `Under ${ROAS_FLOOR}x · last 7 days: ${usd(k.r)} revenue on ${usd(k.s)} spend` })
    } else if (cid in was && k.s >= ROAS_MIN_SPEND) {
      evs.push({ kind: 'roas-ok', about, href, title: () => `${name} ROAS is back to ${k.roas.toFixed(2)}x`, sub: () => `Over ${ROAS_FLOOR}x again over the last 7 days` })
    } else if (cid in was) low[cid] = was[cid] // too little spend to judge: no change
  }
  const data = { low, at: new Date().toISOString() }
  if (row) await payload.update({ collection: 'hq-docs', id: row.id, data: { data }, overrideAccess: true })
  else await payload.create({ collection: 'hq-docs', data: { path: ROAS_PATH, col: 'secret', data }, overrideAccess: true })
  const notes = expand(docs, evs, null)
  await deliver(payload, notes, docs)
  if (evs.length) await announce(evs)
  return { low: Object.keys(low).length, sent: notes.length }
}

/** After a report goes out, or fails to: the team hears about it. */
export async function notifyReport(payload: Payload, id: string, res: { ok: boolean; error?: string; to?: string[] }, scheduled: boolean, byName?: string) {
  const docs = await loadDocs(payload), r = dataOf(docs, 'reports/' + id)
  if (!r) return
  const cid = String(r.client || ''), cn = clientName(docs, cid), name = str(r.name) || 'Report'
  const actor = byName ? seats(docs).find(s => nameOf(docs, s) === byName || str(dataOf(docs, 'team/' + s)?.email).toLowerCase() === byName.toLowerCase()) ?? null : null
  const label = [cn, name].filter(Boolean).join(' · '), n = (res.to || []).length, about = cid ? clientPeople(docs, cid) : []
  const who = (to: string) => (actor && to === actor ? 'you' : actor ? first(nameOf(docs, actor)) : byName || 'someone')
  const ev: Ev = res.ok
    ? { kind: 'report', about, href: '#reports', title: () => `${label} sent`, sub: to => `${scheduled ? 'Scheduled send' : 'Sent by ' + who(to)} · to ${n} recipient${n === 1 ? '' : 's'}` }
    : { kind: 'report-fail', about, href: '#reports', title: () => `${label} didn't send`, sub: () => String(res.error || 'Unknown error').slice(0, 200) }
  // A failed send is news to whoever pressed the button too.
  await deliver(payload, expand(docs, [ev], res.ok ? actor : null), docs)
  await announce([ev])
}

