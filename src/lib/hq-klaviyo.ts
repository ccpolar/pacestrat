import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'
import type { Payload } from 'payload'

/* Klaviyo for Pace HQ, straight from each client's own Klaviyo account.
   Each client has its own private API key (read-only, metrics:read). Keys are
   kept encrypted in hq-docs at klaviyo/<clientId> (col "secret"), which the
   workspace never loads, so no page and no Claude connector ever sees them.
   The page only gets back the last four characters and the daily numbers. */

// KLAVIYO_API_BASE points tests at a stand-in Klaviyo; ignored in production.
export const BASE = (process.env.NODE_ENV !== 'production' && process.env.KLAVIYO_API_BASE) || 'https://a.klaviyo.com/api'
const REVISION = '2025-01-15'
export const DAYS_MAX = 366
export const CLIENT = /^[\w.@+-]{1,100}$/
export const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
export const TZ = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/

export type Saved = { enc: string; iv: string; tag: string; last4: string; metricId: string; addedAt: string; by?: string }

export class KlaviyoError extends Error {
  constructor(public code: string, message: string, public status = 502) { super(message) }
}

/* ── Keys, encrypted with a key derived from PAYLOAD_SECRET ── */
function cipherKey() {
  const s = process.env.PAYLOAD_SECRET
  if (!s) throw new Error('PAYLOAD_SECRET is not set')
  return createHash('sha256').update('pace-hq-klaviyo:' + s).digest()
}
export function seal(plain: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', cipherKey(), iv)
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return { enc: enc.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64') }
}
export function open(s: Saved) {
  const d = createDecipheriv('aes-256-gcm', cipherKey(), Buffer.from(s.iv, 'base64'))
  d.setAuthTag(Buffer.from(s.tag, 'base64'))
  return Buffer.concat([d.update(Buffer.from(s.enc, 'base64')), d.final()]).toString('utf8')
}

export const PATH = (client: string) => 'klaviyo/' + client
export async function rowOf(payload: Payload, client: string) {
  const r = await payload.find({ collection: 'hq-docs', where: { path: { equals: PATH(client) } }, limit: 1, depth: 0, overrideAccess: true })
  return (r.docs[0] as unknown as { id: number | string; data: Saved } | undefined) || null
}
export async function allKeys(payload: Payload) {
  const r = await payload.find({ collection: 'hq-docs', where: { col: { equals: 'secret' } }, pagination: false, depth: 0, overrideAccess: true })
  const out: Record<string, { last4: string; addedAt: string }> = {}
  for (const d of r.docs as unknown as { path: string; data: Saved }[]) {
    if (d.path.startsWith('klaviyo/')) out[d.path.slice(8)] = { last4: d.data.last4, addedAt: d.data.addedAt }
  }
  return out
}

/* ── Klaviyo requests ── */
async function klaviyo(key: string, path: string, init: { method?: string; body?: unknown } = {}) {
  let res: Response
  try {
    res = await fetch(BASE + path, {
      method: init.method || 'GET',
      headers: {
        Authorization: 'Klaviyo-API-Key ' + key,
        revision: REVISION,
        accept: 'application/vnd.api+json',
        ...(init.body ? { 'content-type': 'application/vnd.api+json' } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(20000),
      cache: 'no-store',
    })
  } catch {
    throw new KlaviyoError('server_unavailable', 'Klaviyo could not be reached.')
  }
  const body = await res.json().catch(() => null) as { errors?: { detail?: string; title?: string }[] } & Record<string, unknown> | null
  if (res.status === 401) throw new KlaviyoError('bad_key', 'Klaviyo refused this API key. Check it was copied in full.', 400)
  if (res.status === 403) throw new KlaviyoError('bad_key', 'This key can’t read metrics. Give it read access to Metrics in Klaviyo.', 400)
  if (res.status === 429) throw new KlaviyoError('rate_limited', 'Klaviyo is limiting requests. Try again in a minute.')
  if (!res.ok) {
    const e = body?.errors?.[0]
    throw new KlaviyoError(res.status >= 500 ? 'server_unavailable' : 'tool_error', String(e?.detail || e?.title || `HTTP ${res.status}`).slice(0, 240))
  }
  return body || {}
}

type Metric = { id: string; attributes?: { name?: string; integration?: { name?: string; key?: string } } }
/** The store's "Placed Order" metric. Shopify's first if there are several. */
export async function placedOrder(key: string) {
  // Klaviyo can't filter metrics by name (only by integration), so read the list and pick it out.
  const list: Metric[] = []
  let path: string | null = '/metrics'
  for (let page = 0; path && page < 10; page++) {
    const b = await klaviyo(key, path)
    for (const x of (Array.isArray(b.data) ? b.data : []) as Metric[]) if ((x.attributes?.name || '').trim().toLowerCase() === 'placed order') list.push(x)
    const next = (b.links as { next?: string } | undefined)?.next
    path = next && next.startsWith(BASE) ? next.slice(BASE.length) : null
  }
  const m = list.find(x => /shopify/i.test(x.attributes?.integration?.key || x.attributes?.integration?.name || '')) || list[0]
  if (!m) throw new KlaviyoError('no_metric', 'This Klaviyo account has no “Placed Order” metric yet, so there is no revenue to read. Is the store connected to Klaviyo?', 400)
  return m.id
}

/** Daily orders and revenue credited to Klaviyo emails and texts (campaigns and flows), from..to inclusive. */
export async function attributed(key: string, metricId: string, from: string, to: string, tz: string) {
  const end = new Date(to + 'T00:00:00Z'); end.setUTCDate(end.getUTCDate() + 1)
  const n = Math.round((end.getTime() - new Date(from + 'T00:00:00Z').getTime()) / 864e5)
  const r = Array(n).fill(0), o = Array(n).fill(0)
  const index = (d: string) => Math.round((new Date(String(d).slice(0, 10) + 'T00:00:00Z').getTime() - new Date(from + 'T00:00:00Z').getTime()) / 864e5)
  let cursor: string | null = null
  for (let page = 0; page < 20; page++) {
    const b = await klaviyo(key, '/metric-aggregates', {
      method: 'POST',
      body: { data: { type: 'metric-aggregate', attributes: {
        metric_id: metricId,
        measurements: ['sum_value', 'count'],
        interval: 'day',
        by: ['$attributed_message'],
        filter: [`greater-or-equal(datetime,${from}T00:00:00)`, `less-than(datetime,${end.toISOString().slice(0, 10)}T00:00:00)`],
        timezone: tz,
        page_size: 500,
        ...(cursor ? { page_cursor: cursor } : {}),
      } } },
    })
    const a = ((b.data || {}) as { attributes?: { dates?: string[]; data?: { dimensions?: string[]; measurements?: Record<string, number[]> }[] } }).attributes || {}
    const dates = (a.dates || []).map(index)
    for (const row of a.data || []) {
      // Orders not credited to any message come back with an empty dimension: leave those to the ads.
      const dim = String((row.dimensions || [])[0] ?? '').trim()
      if (!dim || /^(none|null|\(none\))$/i.test(dim)) continue
      const sv = row.measurements?.sum_value || [], ct = row.measurements?.count || []
      dates.forEach((i, j) => { if (i >= 0 && i < n) { r[i] += +sv[j] || 0; o[i] += +ct[j] || 0 } })
    }
    const next = (b.links as { next?: string } | undefined)?.next
    cursor = next ? new URL(next).searchParams.get('page[cursor]') : null
    if (!cursor) break
  }
  return { r: r.map(Math.round), o: o.map(Math.round) }
}


/** Attributed Klaviyo orders and revenue for one client over from..to, or null if it has no key. Looks the metric up again once if it moved. */
export async function klaviyoFor(payload: Payload, client: string, from: string, to: string, tz: string) {
  const row = await rowOf(payload, client)
  if (!row) return null
  const key = open(row.data)
  try { return await attributed(key, row.data.metricId, from, to, tz) }
  catch (e) {
    if (!(e instanceof KlaviyoError) || e.code !== 'tool_error') throw e
    const metricId = await placedOrder(key)
    await payload.update({ collection: 'hq-docs', id: row.id, data: { data: { ...row.data, metricId } }, overrideAccess: true })
    return attributed(key, metricId, from, to, tz)
  }
}
