import type { Payload } from 'payload'

import { loadDocs } from './hq'
import { fieldsOf, rows, windsor } from './hq-windsor'

/* Meta ad sets and ads for one client over a date range, through Windsor.ai, for the
   client page's Meta ads tab and the top creatives PDF.

   Windsor can need a minute or more to prepare a big account's ad-level data (it answers
   "pending" and keeps working), longer than one Netlify request may run. So:
   - every finished pull is saved (hq-docs, col "secret", path metaads/<client>/<from>_<to>),
     shared by every server instance, and the page shows it at once;
   - a scheduled job (/hq/api/meta/warm, every 15 minutes) pulls each Meta client's
     last 30 days before anyone asks, so the tab is ready when opened. */

type Docs = Awaited<ReturnType<typeof loadDocs>>
type Row = Record<string, unknown>
export type AdsBody = { ok: true; from: string; to: string; adsets: Row[]; ads: Row[]; thumbs: boolean; at: string }

const normId = (v: unknown) => String(v ?? '').toLowerCase().replace(/^act_/, '').replace(/[^a-z0-9]/g, '')
const list = (v: unknown) => String(v || '').split(',').map(x => x.trim()).filter(Boolean)
// Windsor's field names for a creative's picture and link vary by account setup; the first one offered wins.
const THUMBS = ['thumbnail_url', 'ad_creative_thumbnail_url', 'creative_thumbnail_url', 'image_url', 'ad_creative_image_url', 'creative_image_url']
const LINKS = ['ad_preview_shareable_link', 'preview_shareable_link', 'ad_creative_object_url', 'link_url', 'ad_creative_link_url']

export const metaAccount = (docs: Docs, cid: string) =>
  String((docs.get('clients/' + cid)?.data as { accounts?: Record<string, string> } | undefined)?.accounts?.meta || '').trim()

/** One Windsor query, asked again while it answers "pending", until `until`. null if it ran out of time. */
async function pullWithin(params: Record<string, string>, until: number, once: boolean): Promise<Row[] | null> {
  for (;;) {
    const left = until - Date.now()
    if (left < 2500) return null
    const b = await windsor('/facebook', params, Math.min(18000, left - 500))
    if ((b as { status?: string })?.status !== 'pending') return rows(b)
    if (once || until - Date.now() < 5000) return null
    await new Promise(r => setTimeout(r, 3000))
  }
}

/** Pull from Windsor. null = Windsor is still preparing (ask again later). Throws WindsorError on a real failure.
    once: ask each query one time only (the scheduled job: it starts Windsor preparing and collects next run). */
export async function pullMetaAds(docs: Docs, acc: string, from: string, to: string, until: number, once = false): Promise<AdsBody | null> {
  const f = ((docs.get('integrations/windsor')?.data as { fields?: Record<string, { o?: string; r?: string }> } | undefined)?.fields || {}).facebook || {}
  const os = list(f.o).length ? list(f.o) : ['actions_purchase'], rs = list(f.r).length ? list(f.r) : ['action_values_purchase']
  // Which picture and link fields exist: nice to have, so it gets 4 seconds (and keeps loading for next time).
  let have: Set<string> | null = null
  try { have = await Promise.race([fieldsOf('facebook'), new Promise<null>(r => setTimeout(() => r(null), 4000))]) } catch { /* optional extras only */ }
  const thumb = have ? THUMBS.find(x => have!.has(x)) : undefined, link = have ? LINKS.find(x => have!.has(x)) : undefined
  const base = { select_accounts: acc, date_from: from, date_to: to }
  const metrics = ['spend', 'impressions', 'clicks', ...os, ...rs]
  const pull = (dims: string[]) => pullWithin({ ...base, fields: ['account_id', ...dims, ...metrics].join(',') }, until, once)
  const [setRows, adRows] = await Promise.all([
    pull(['adset_id', 'adset_name', 'campaign']),
    pull(['ad_id', 'ad_name', 'adset_name', ...(thumb ? [thumb] : []), ...(link ? [link] : [])]),
  ])
  if (!setRows || !adRows) return null
  const sum = (rs0: Row[], idKey: string, extra: (r: Row) => Row) => {
    const m = new Map<string, Row & { s: number; r: number; o: number; i: number; c: number }>()
    for (const r of rs0) {
      if (normId(r.account_id) !== normId(acc)) continue
      const id = String(r[idKey] ?? '') || String(r[idKey.replace('_id', '_name')] ?? '')
      if (!id) continue
      const cur = m.get(id) || { id, s: 0, r: 0, o: 0, i: 0, c: 0 }
      Object.assign(cur, Object.fromEntries(Object.entries(extra(r)).filter(([, v]) => v != null && v !== '')))
      cur.s += +(r.spend as number) || 0; cur.i += +(r.impressions as number) || 0; cur.c += +(r.clicks as number) || 0
      for (const k of os) cur.o += +(r[k] as number) || 0
      for (const k of rs) cur.r += +(r[k] as number) || 0
      m.set(id, cur)
    }
    return [...m.values()].filter(x => x.s > 0 || x.r > 0)
  }
  const safeUrl = (v: unknown) => { const s = String(v || ''); return /^https:\/\//i.test(s) ? s : undefined }
  return {
    ok: true, from, to,
    adsets: sum(setRows, 'adset_id', r => ({ name: r.adset_name, campaign: r.campaign })),
    ads: sum(adRows, 'ad_id', r => ({ name: r.ad_name, adset: r.adset_name, thumb: thumb ? safeUrl(r[thumb]) : undefined, link: link ? safeUrl(r[link]) : undefined })),
    thumbs: !!thumb,
    at: new Date().toISOString(),
  }
}

/* ── Saved pulls ─────────────────────────────────────────────────────── */
const PATH = (cid: string, from: string, to: string) => `metaads/${cid}/${from}_${to}`
type Saved = { acc: string; body: AdsBody }

export async function savedAds(payload: Payload, cid: string, acc: string, from: string, to: string): Promise<AdsBody | null> {
  const r = await payload.find({ collection: 'hq-docs', where: { path: { equals: PATH(cid, from, to) } }, limit: 1, depth: 0, overrideAccess: true })
  const d = r.docs[0]?.data as Saved | undefined
  return d && d.acc === acc && d.body?.ok ? d.body : null
}

export async function saveAds(payload: Payload, cid: string, acc: string, body: AdsBody) {
  const path = PATH(cid, body.from, body.to), data: Saved = { acc, body }
  const r = await payload.find({ collection: 'hq-docs', where: { path: { equals: path } }, limit: 1, depth: 0, overrideAccess: true })
  if (r.docs[0]) await payload.update({ collection: 'hq-docs', id: r.docs[0].id, data: { data }, overrideAccess: true })
  else await payload.create({ collection: 'hq-docs', data: { path, col: 'secret', data }, overrideAccess: true }).catch(() => {}) // two at once: the other one won
}

/** When each saved pull for these ranges was made, by client. Also drops pulls whose range ended over a week ago. */
export async function savedAges(payload: Payload, keep: (from: string, to: string) => boolean) {
  const r = await payload.find({ collection: 'hq-docs', where: { and: [{ col: { equals: 'secret' } }, { path: { like: 'metaads/' } }] }, pagination: false, depth: 0, overrideAccess: true })
  const ages = new Map<string, number>(), old: (string | number)[] = []
  const week = new Date(Date.now() - 8 * 864e5).toISOString().slice(0, 10)
  for (const d of r.docs as unknown as { id: string | number; path: string; data: Saved }[]) {
    const m = /^metaads\/(.+)\/(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/.exec(d.path)
    if (!m) continue
    if (m[3] < week) { old.push(d.id); continue }
    if (keep(m[2], m[3])) ages.set(m[1], Date.parse(d.data?.body?.at || '') || 0)
  }
  for (const id of old.slice(0, 50)) await payload.delete({ collection: 'hq-docs', id, overrideAccess: true }).catch(() => {})
  return ages
}
