import { headers } from 'next/headers'

import { hasPerm, hqSession, json, loadDocs } from '@/lib/hq'
import { metaAccount, pullMetaAds, saveAds, savedAds } from '@/lib/hq-meta-ads'
import { isDate, key, WindsorError } from '@/lib/hq-windsor'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

/* Meta ads for one client's page: its ad sets and ads over a date range, with
   spend, revenue, purchases, impressions and clicks, through Windsor.ai.
   Revenue and purchases use the same Windsor fields as the daily sync
   (Integrations → Windsor), so the numbers agree with Performance.

   A saved pull (src/lib/hq-meta-ads.ts) answers at once, marked stale: true when it is
   over two hours old, and the page then asks again with fresh=1 in the background.
   A live pull waits on Windsor at most BUDGET (Netlify ends requests at 26 seconds),
   then answers 202 { pending: true } and the page asks again a few seconds later. */

const BUDGET = 19000
const STALE = 2 * 3600e3

export async function GET(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const docs = await loadDocs(payload)
  if (!hasPerm(user, docs, 'perf')) return json({ code: 'blocked_by_policy', message: "Your role can't see performance." }, 403)
  const q = new URL(req.url).searchParams, cid = q.get('client') || '', from = q.get('from') || '', to = q.get('to') || ''
  if (!isDate(from) || !isDate(to) || from > to) return json({ code: 'invalid_argument', message: 'bad dates' }, 400)
  const acc = metaAccount(docs, cid)
  if (!acc) return json({ code: 'no_account', message: 'No Meta ad account is mapped to this client.' }, 404)
  if (!key()) return json({ code: 'no_key', message: 'Windsor.ai isn’t connected on the server.' }, 503)
  const fresh = q.get('fresh') === '1'
  if (!fresh) {
    const saved = await savedAds(payload, cid, acc, from, to).catch(() => null)
    if (saved) return json({ ...saved, stale: Date.now() - Date.parse(saved.at) > STALE })
  }
  try {
    const body = await pullMetaAds(docs, acc, from, to, Date.now() + BUDGET)
    if (!body) return json({ ok: false, pending: true, message: 'Windsor.ai is still preparing this account’s ads.' }, 202)
    await saveAds(payload, cid, acc, body).catch(e => console.error('[hq meta] save', e))
    return json(body)
  } catch (e) {
    const msg = e instanceof WindsorError ? e.message : 'Windsor.ai didn’t answer. Try again in a minute.'
    return json({ code: 'windsor_failed', message: msg }, 502)
  }
}
