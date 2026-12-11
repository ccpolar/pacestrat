import { headers } from 'next/headers'

import { hasPerm, hqSession, json, loadDocs } from '@/lib/hq'
import { fieldsOf, isDate, key, rows, windsor, WindsorError } from '@/lib/hq-windsor'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

/* Meta ads for one client's page: its ad sets and ads over a date range, with
   spend, revenue, purchases, impressions and clicks, through Windsor.ai.
   Revenue and purchases use the same Windsor fields as the daily sync
   (Integrations → Windsor), so the numbers agree with Performance. */

type Row = Record<string, unknown>
const normId = (v: unknown) => String(v ?? '').toLowerCase().replace(/^act_/, '').replace(/[^a-z0-9]/g, '')
const list = (v: unknown) => String(v || '').split(',').map(x => x.trim()).filter(Boolean)
// Windsor's field names for a creative's picture and link vary by account setup; the first one offered wins.
const THUMBS = ['thumbnail_url', 'ad_creative_thumbnail_url', 'creative_thumbnail_url', 'image_url', 'ad_creative_image_url', 'creative_image_url']
const LINKS = ['ad_preview_shareable_link', 'preview_shareable_link', 'ad_creative_object_url', 'link_url', 'ad_creative_link_url']
const cache = new Map<string, { at: number; body: unknown }>()

/* Netlify ends a request at 26 seconds, and Windsor can take longer to prepare a big
   account's ad-level data (it answers "pending" and keeps working). So each request
   waits at most BUDGET, then answers 202 { pending: true }; the page asks again a few
   seconds later and Windsor, now ready, answers from its cache. */
const BUDGET = 19000
async function pullWithin(params: Record<string, string>, until: number): Promise<Row[] | null> {
  for (;;) {
    const left = until - Date.now()
    if (left < 2500) return null
    const b = await windsor('/facebook', params, Math.min(18000, left - 500))
    if ((b as { status?: string })?.status !== 'pending') return rows(b)
    if (until - Date.now() < 5000) return null
    await new Promise(r => setTimeout(r, 3000))
  }
}

export async function GET(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const docs = await loadDocs(payload)
  if (!hasPerm(user, docs, 'perf')) return json({ code: 'blocked_by_policy', message: "Your role can't see performance." }, 403)
  const q = new URL(req.url).searchParams, cid = q.get('client') || '', from = q.get('from') || '', to = q.get('to') || ''
  if (!isDate(from) || !isDate(to) || from > to) return json({ code: 'invalid_argument', message: 'bad dates' }, 400)
  const acc = String((docs.get('clients/' + cid)?.data as { accounts?: Record<string, string> } | undefined)?.accounts?.meta || '').trim()
  if (!acc) return json({ code: 'no_account', message: 'No Meta ad account is mapped to this client.' }, 404)
  if (!key()) return json({ code: 'no_key', message: 'Windsor.ai isn’t connected on the server.' }, 503)
  const ck = [cid, acc, from, to].join('|'), hit = cache.get(ck)
  if (hit && Date.now() - hit.at < 10 * 6e4 && q.get('fresh') !== '1') return json(hit.body)

  const f = ((docs.get('integrations/windsor')?.data as { fields?: Record<string, { o?: string; r?: string }> } | undefined)?.fields || {}).facebook || {}
  const os = list(f.o).length ? list(f.o) : ['actions_purchase'], rs = list(f.r).length ? list(f.r) : ['action_values_purchase']
  try {
    const until = Date.now() + BUDGET
    // Which picture and link fields exist: nice to have, so it gets 4 seconds (and keeps loading for next time).
    let have: Set<string> | null = null
    try { have = await Promise.race([fieldsOf('facebook'), new Promise<null>(r => setTimeout(() => r(null), 4000))]) } catch { /* optional extras only */ }
    const thumb = have ? THUMBS.find(x => have!.has(x)) : undefined, link = have ? LINKS.find(x => have!.has(x)) : undefined
    const base = { select_accounts: acc, date_from: from, date_to: to }
    const metrics = ['spend', 'impressions', 'clicks', ...os, ...rs]
    const pull = (dims: string[]) => pullWithin({ ...base, fields: ['account_id', ...dims, ...metrics].join(',') }, until)
    const [setRows, adRows] = await Promise.all([
      pull(['adset_id', 'adset_name', 'campaign']),
      pull(['ad_id', 'ad_name', 'adset_name', ...(thumb ? [thumb] : []), ...(link ? [link] : [])]),
    ])
    if (!setRows || !adRows) return json({ ok: false, pending: true, message: 'Windsor.ai is still preparing this account’s ads.' }, 202)
    const sum = (rows: Row[], idKey: string, extra: (r: Row) => Row) => {
      const m = new Map<string, Row & { s: number; r: number; o: number; i: number; c: number }>()
      for (const r of rows) {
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
    const adsets = sum(setRows, 'adset_id', r => ({ name: r.adset_name, campaign: r.campaign }))
    const ads = sum(adRows, 'ad_id', r => ({ name: r.ad_name, adset: r.adset_name, thumb: thumb ? safeUrl(r[thumb]) : undefined, link: link ? safeUrl(r[link]) : undefined }))
    const body = { ok: true, from, to, adsets, ads, thumbs: !!thumb, at: new Date().toISOString() }
    cache.set(ck, { at: Date.now(), body })
    if (cache.size > 200) cache.delete(cache.keys().next().value!)
    return json(body)
  } catch (e) {
    const msg = e instanceof WindsorError ? e.message : 'Windsor.ai didn’t answer. Try again in a minute.'
    return json({ code: 'windsor_failed', message: msg }, 502)
  }
}
