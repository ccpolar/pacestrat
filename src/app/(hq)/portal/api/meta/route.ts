import { headers } from 'next/headers'

import { json } from '@/lib/hq'
import { metaAccount, pullMetaAds, saveAds, savedAds } from '@/lib/hq-meta-ads'
import { portalSession } from '@/lib/hq-portal'
import { isDate, key, WindsorError } from '@/lib/hq-windsor'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

/* The portal's Top ads page: the same Meta pull as HQ's client page (/hq/api/meta), for the
   client this login belongs to only. Saved pulls answer at once (stale: true past two hours,
   and the page asks again with fresh=1); a live pull answers 202 { pending } before Netlify's limit. */
const BUDGET = 19000
const STALE = 2 * 3600e3

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams
  const s = await portalSession(await headers(), q.get('as'))
  if (!s.who) return json({ code: s.why === 'signed_out' ? 'unauthenticated' : 'blocked_by_policy' }, s.why === 'signed_out' ? 401 : 403)
  const { payload, docs } = s, cid = s.who.cid, from = q.get('from') || '', to = q.get('to') || ''
  if (!isDate(from) || !isDate(to) || from > to) return json({ code: 'invalid_argument', message: 'bad dates' }, 400)
  const acc = metaAccount(docs, cid)
  if (!acc) return json({ code: 'no_account', message: 'Meta ads aren’t connected for your account yet.' }, 404)
  if (!key()) return json({ code: 'no_key', message: 'Ad data isn’t available right now.' }, 503)
  if (q.get('fresh') !== '1') {
    const saved = await savedAds(payload, cid, acc, from, to).catch(() => null)
    if (saved) return json({ ...saved, stale: Date.now() - Date.parse(saved.at) > STALE })
  }
  try {
    const body = await pullMetaAds(docs, acc, from, to, Date.now() + BUDGET)
    if (!body) return json({ ok: false, pending: true }, 202)
    await saveAds(payload, cid, acc, body).catch(e => console.error('[portal meta] save', e))
    return json(body)
  } catch (e) {
    console.error('[portal meta]', e instanceof WindsorError ? e.message : e)
    return json({ code: 'windsor_failed', message: 'Your ads couldn’t be loaded just now. Try again in a minute.' }, 502)
  }
}
