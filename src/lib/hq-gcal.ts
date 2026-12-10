import { createHash } from 'crypto'
import { after } from 'next/server'
import type { Payload } from 'payload'

import { loadDocs, writeDoc } from './hq'
import { open, seal } from './hq-klaviyo'

/* Google Calendar for Pace HQ: every calendar item (tasks/<id>) is copied to a
   "Pace HQ" Google calendar, with the people assigned to it invited as guests so
   it shows on their own calendars too. One-way: HQ is the source of truth.

   - An owner connects once (/hq/api/gcal/connect → Google → /hq/api/gcal/callback).
     The refresh token is kept encrypted at hq-docs gcal/token (col "secret", never
     loaded into the workspace). integrations/gcal holds only status and the account.
   - Each saved task is pushed right after the save (syncSoon), and an hourly run
     (netlify/functions/hq-gcal.mts) catches anything missed.
   - Event ids come from the task id, so every push is a safe repeat. gcal/state
     remembers a fingerprint of each pushed task, to skip ones that didn't change.
   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are the OAuth client from Google Cloud.
   GOOGLE_OAUTH_BASE / GOOGLE_TOKEN_URL / GOOGLE_CALENDAR_BASE point tests at a
   stand-in Google, outside production only. */

type Json = Record<string, unknown>
type Docs = Awaited<ReturnType<typeof loadDocs>>

const TEST = process.env.NODE_ENV !== 'production'
export const AUTH_URL = (TEST && process.env.GOOGLE_OAUTH_BASE) || 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = (TEST && process.env.GOOGLE_TOKEN_URL) || 'https://oauth2.googleapis.com/token'
const REVOKE_URL = (TEST && process.env.GOOGLE_REVOKE_URL) || 'https://oauth2.googleapis.com/revoke'
const API = (TEST && process.env.GOOGLE_CALENDAR_BASE) || 'https://www.googleapis.com/calendar/v3'
// Only calendars this app creates: it can't see or touch anyone's other calendars.
export const SCOPE = 'openid email https://www.googleapis.com/auth/calendar.app.created'

export const clientId = () => (process.env.GOOGLE_CLIENT_ID || '').trim()
const clientSecret = () => (process.env.GOOGLE_CLIENT_SECRET || '').trim()
export const configured = () => !!(clientId() && clientSecret())
export const siteOrigin = (reqOrigin: string) => (TEST ? reqOrigin || 'http://localhost:3000' : (process.env.URL || 'https://www.pacestrat.com').replace(/\/$/, ''))
export const redirectUri = (reqOrigin: string) => siteOrigin(reqOrigin) + '/hq/api/gcal/callback'

export class GcalError extends Error {
  constructor(message: string, public status = 0) { super(message) }
}

/* ── Stored secrets ─────────────────────────────────────────────────── */
type Token = { enc: string; iv: string; tag: string; email: string; calendarId: string; at: string }
async function secretRow(payload: Payload, path: string) {
  const r = await payload.find({ collection: 'hq-docs', where: { path: { equals: path } }, limit: 1, depth: 0, overrideAccess: true })
  return (r.docs[0] as unknown as { id: number | string; data: Json } | undefined) || null
}
async function putSecret(payload: Payload, path: string, data: Json | null) {
  const row = await secretRow(payload, path)
  if (data === null) { if (row) await payload.delete({ collection: 'hq-docs', id: row.id, overrideAccess: true }); return }
  if (row) await payload.update({ collection: 'hq-docs', id: row.id, data: { data }, overrideAccess: true })
  else await payload.create({ collection: 'hq-docs', data: { path, col: 'secret', data }, overrideAccess: true })
}
export async function tokenOf(payload: Payload) {
  const row = await secretRow(payload, 'gcal/token')
  return row ? (row.data as unknown as Token) : null
}

/* ── Google requests ────────────────────────────────────────────────── */
async function tokenCall(params: Record<string, string>) {
  const res = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), ...params }), cache: 'no-store', signal: AbortSignal.timeout(10000) })
  const b = await res.json().catch(() => ({})) as Json
  if (!res.ok) throw new GcalError(b.error === 'invalid_grant' ? 'Google no longer accepts the connection. Connect Google Calendar again.' : 'Google sign-in failed: ' + String(b.error_description || b.error || res.status), res.status)
  return b
}

/** The code Google sent back → refresh token and the account's email. */
export async function exchange(code: string, reqOrigin: string) {
  const b = await tokenCall({ code, grant_type: 'authorization_code', redirect_uri: redirectUri(reqOrigin) })
  let email = ''
  try { email = String(JSON.parse(Buffer.from(String(b.id_token).split('.')[1], 'base64url').toString()).email || '') } catch { /* no email: fine */ }
  return { refresh: String(b.refresh_token || ''), access: String(b.access_token || ''), expires: Number(b.expires_in) || 3000, email }
}

let cached: { token: string; until: number; for: string } | null = null
async function accessToken(t: Token) {
  if (cached && cached.for === t.enc && cached.until > Date.now()) return cached.token
  const b = await tokenCall({ refresh_token: open(t as never), grant_type: 'refresh_token' })
  cached = { token: String(b.access_token), until: Date.now() + (Number(b.expires_in) || 3000) * 1000 - 120000, for: t.enc }
  return cached.token
}

async function api(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store', signal: AbortSignal.timeout(10000) })
  const b = res.status === 204 ? {} : await res.json().catch(() => ({})) as Json
  return { status: res.status, body: b }
}
const apiErr = (r: { status: number; body: Json }) => new GcalError('Google Calendar said ' + r.status + ': ' + String((r.body.error as Json)?.message || '').slice(0, 200), r.status)

/** Saves the connection; makes the Pace HQ calendar (or keeps the one already made for this account). */
export async function connect(payload: Payload, got: { refresh: string; access: string; email: string }, by: string, tz: string) {
  const old = await tokenOf(payload)
  let calendarId = old && old.email === got.email ? old.calendarId : ''
  if (calendarId && (await api(got.access, 'GET', '/calendars/' + encodeURIComponent(calendarId))).status !== 200) calendarId = ''
  if (!calendarId) {
    const r = await api(got.access, 'POST', '/calendars', { summary: 'Pace HQ', description: 'Calendar items from Pace HQ. Change them in Pace HQ: edits made here are replaced on the next sync.', timeZone: tz })
    if (r.status !== 200) throw apiErr(r)
    calendarId = String(r.body.id)
    await putSecret(payload, 'gcal/state', null)   // new calendar: push everything again
  }
  cached = null
  await putSecret(payload, 'gcal/token', { ...seal(got.refresh), email: got.email, calendarId, at: new Date().toISOString() })
  await setPublic(payload, { status: 'approved', email: got.email, connectedAt: new Date().toISOString(), by, lastResult: null })
  return { email: got.email, calendarId }
}

export async function disconnect(payload: Payload) {
  const t = await tokenOf(payload)
  if (t) await fetch(REVOKE_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: open(t as never) }), signal: AbortSignal.timeout(8000) }).catch(() => {})
  cached = null
  await putSecret(payload, 'gcal/token', null)
  await putSecret(payload, 'gcal/state', null)
  await setPublic(payload, { status: 'none', email: '', lastResult: null, lastSync: null })
}

/** integrations/gcal: what the Integrations page shows. Never holds a secret. */
async function setPublic(payload: Payload, patch: Json) {
  const docs = await loadDocs(payload), cur = (docs.get('integrations/gcal')?.data || {}) as Json
  const next: Json = { ...cur, ...patch }
  for (const k of Object.keys(next)) if (next[k] === null) delete next[k]
  delete next.example
  await writeDoc(payload, docs, 'integrations/gcal', next)
}

/* ── Tasks → events ─────────────────────────────────────────────────── */
const TYPES: Record<string, string> = { launch: 'Launch', creative: 'Creative', media: 'Media', email: 'Email & SMS', report: 'Report', meeting: 'Meeting', admin: 'Admin' }
// Google's event colors nearest to HQ's type colors (hq/app.js TCOL): Tomato, Grape, Blueberry, Peacock, Banana, Flamingo, Graphite.
const GCOLOR: Record<string, string> = { launch: '11', creative: '3', media: '9', email: '7', report: '5', meeting: '4', admin: '8' }
const STATUS: Record<string, string> = { todo: 'To do', doing: 'In progress', review: 'In review', done: 'Done' }
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/
export const eventId = (taskId: string) => 'hq' + createHash('sha256').update('pace-task:' + taskId).digest('hex').slice(0, 40)
const nextDay = (d: string) => new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10)

function eventFor(docs: Docs, id: string, t: Json, origin: string) {
  const name = (col: string, k: unknown) => String((docs.get(col + '/' + k)?.data as Json | undefined)?.name || '')
  const client = t.client ? name('clients', t.client) : ''
  const who = (Array.isArray(t.who) ? t.who : t.who ? [t.who] : []).map(String)
  const people = who.map(w => docs.get('team/' + w)?.data as Json | undefined).filter(Boolean) as Json[]
  const emails = [...new Set(people.map(p => String(p.email || '').trim().toLowerCase()).filter(e => EMAIL.test(e)))]
  const done = t.status === 'done'
  return {
    summary: (done ? '✓ ' : '') + (client ? client + ' · ' : '') + String(t.title || 'Untitled'),
    description: [
      [TYPES[String(t.type)] || 'Task', STATUS[String(t.status)] || 'To do'].join(' · '),
      people.length ? 'Assigned: ' + people.map(p => String(p.name || p.email || '')).join(', ') : 'Unassigned',
      t.note ? '\n' + String(t.note).slice(0, 4000) : '',
      '\nFrom Pace HQ: ' + origin + '/hq#calendar',
    ].filter(Boolean).join('\n'),
    start: { date: t.date }, end: { date: nextDay(String(t.date)) },
    colorId: GCOLOR[String(t.type)] || GCOLOR.admin,
    transparency: 'transparent',                 // all-day items don't block anyone's time
    attendees: emails.map(email => ({ email })),
    guestsCanModify: false, guestsCanInviteOthers: false,
    source: { title: 'Pace HQ', url: origin + '/hq#calendar' },
    status: 'confirmed',
  }
}
const print = (ev: unknown) => createHash('sha256').update(JSON.stringify(ev)).digest('hex').slice(0, 16)

/** Brings the Google calendar in line with HQ's tasks: all of them, or just `only`. */
export async function reconcile(payload: Payload, budgetMs = 15000, only?: string[], origin = siteOrigin('')) {
  const t0 = Date.now(), t = await tokenOf(payload)
  if (!t || !configured()) return { skipped: 'not connected' }
  const docs = await loadDocs(payload)
  const stateRow = await secretRow(payload, 'gcal/state'), state = { ...((stateRow?.data?.pushed || {}) as Record<string, string>) }
  // Items from the last 60 days on, plus anything already copied (so old ones aren't dropped as they age).
  const since = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10)
  const want = new Map<string, { ev: ReturnType<typeof eventFor>; h: string }>()
  for (const [p, d] of docs) {
    if (!p.startsWith('tasks/')) continue
    const id = p.slice(6), task = d.data as Json
    if (task.example || !isDate(task.date) || (task.date < since && !state[id])) continue
    const ev = eventFor(docs, id, task, origin)
    want.set(id, { ev, h: print(ev) })
  }
  const ids = only || [...new Set([...want.keys(), ...Object.keys(state)])]
  const token = await accessToken(t), cal = '/calendars/' + encodeURIComponent(t.calendarId) + '/events'
  let pushed = 0, removed = 0, left = 0
  const errors: string[] = []
  for (const id of ids) {
    const w = want.get(id)
    if (w ? state[id] === w.h : !state[id]) continue
    if (Date.now() - t0 > budgetMs) { left++; continue }
    const eid = eventId(id)
    try {
      if (w) {
        let r = await api(token, 'PUT', `${cal}/${eid}?sendUpdates=none`, w.ev)
        if (r.status === 404) r = await api(token, 'POST', `${cal}?sendUpdates=none`, { ...w.ev, id: eid })
        if (r.status === 409) r = await api(token, 'PUT', `${cal}/${eid}?sendUpdates=none`, w.ev)
        if (r.status === 404) {
          // The Pace HQ calendar was deleted in Google: say so rather than fail item by item.
          throw new GcalError('The Pace HQ calendar is gone from Google. Disconnect and connect again to make a new one.', 404)
        }
        if (r.status >= 300) throw apiErr(r)
        state[id] = w.h; pushed++
      } else {
        const r = await api(token, 'DELETE', `${cal}/${eid}?sendUpdates=none`)
        if (r.status >= 300 && r.status !== 404 && r.status !== 410) throw apiErr(r)
        delete state[id]; removed++
      }
    } catch (e) {
      errors.push((e as Error).message)
      if (e instanceof GcalError && (e.status === 401 || e.status === 400 || e.status === 404 || e.status === 0)) break
    }
  }
  if (pushed || removed) await putSecret(payload, 'gcal/state', { pushed: state })
  if (!only || errors.length) {
    await setPublic(payload, { lastSync: new Date().toISOString(), lastResult: { ok: !errors.length, pushed, removed, left, items: Object.keys(state).length, ...(errors.length ? { error: errors[0] } : {}) } })
  }
  return { pushed, removed, left, errors }
}

/** After a save: push the tasks it touched once the response has gone. The hourly run catches anything this misses. */
export function syncSoon(payload: Payload, paths: string[], origin?: string) {
  const ids = paths.filter(p => p.startsWith('tasks/')).map(p => p.slice(6))
  if (!ids.length || !configured()) return
  const job = () => reconcile(payload, 8000, ids, origin ? siteOrigin(origin) : undefined).catch(e => console.error('[hq gcal]', e))
  try { after(job) } catch { void job() }
}
