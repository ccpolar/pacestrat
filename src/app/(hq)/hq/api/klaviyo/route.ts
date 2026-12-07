import { headers } from 'next/headers'

import { hasPerm, hqSession, json, loadDocs } from '@/lib/hq'
import { allKeys, attributed, CLIENT, DAYS_MAX, isDate, KlaviyoError, open, PATH, placedOrder, rowOf, seal, TZ, type Saved } from '@/lib/hq-klaviyo'

export const dynamic = 'force-dynamic'

/* Klaviyo for Pace HQ: the page's side. The keys and requests are in src/lib/hq-klaviyo.ts. */

/* ── Routes ── */
async function gate() {
  const { payload, user } = await hqSession(await headers())
  if (!user) return { res: json({ code: 'unauthenticated' }, 401) }
  const canRun = hasPerm(user, await loadDocs(payload), 'integrations')
  return { payload, user, canRun }
}

/** Which clients have a key (last four characters only, for those who manage them), and whether this account may manage them. */
export async function GET() {
  const g = await gate()
  if (g.res) return g.res
  const keys = await allKeys(g.payload!)
  // linked: which clients have Klaviyo connected (no key details), for every signed-in account.
  return json({ canRun: g.canRun, keys: g.canRun ? keys : {}, linked: Object.keys(keys) })
}

/** { action: 'save', client, key } | { action: 'remove', client } | { action: 'sync', client, from, to, tz } */
export async function POST(req: Request) {
  const g = await gate()
  if (g.res) return g.res
  if (!g.canRun) return json({ code: 'blocked_by_policy', message: "Your role can't run integrations." }, 403)
  const payload = g.payload!
  const b = await req.json().catch(() => null) as Record<string, unknown> | null
  const client = typeof b?.client === 'string' && CLIENT.test(b.client) ? b.client : null
  if (!b || !client) return json({ code: 'invalid_argument', message: 'bad request' }, 400)
  try {
    if (b.action === 'save') {
      // Pasted keys can carry spaces, line breaks, invisible characters or quotes: keep only what a key can hold. Klaviyo decides if it works.
      const key = typeof b.key === 'string' ? b.key.replace(/[^!-~]/g, '').replace(/^.*?(?=pk_)/, '').replace(/^['"`]+|['"`]+$/g, '') : '' // also drops anything in front of the key, like an autofilled password
      if (!/^pk_[!-~]{8,200}$/i.test(key)) return json({ code: 'bad_key', message: /^pk_/i.test(key) ? 'That key looks too short. Copy the whole key from Klaviyo.' : `That isn’t a Klaviyo private API key. Private keys start with pk_${/^[A-Za-z0-9]{6}$/.test(key) ? ' (this looks like the public site ID)' : ''}.` }, 400)
      const metricId = await placedOrder(key) // proves the key works before it's kept
      const data: Saved = { ...seal(key), last4: key.slice(-4), metricId, addedAt: new Date().toISOString(), by: String(g.user!.id) }
      const row = await rowOf(payload, client)
      if (row) await payload.update({ collection: 'hq-docs', id: row.id, data: { data }, overrideAccess: true })
      else await payload.create({ collection: 'hq-docs', data: { path: PATH(client), col: 'secret', data }, overrideAccess: true })
      return json({ ok: true, last4: data.last4, addedAt: data.addedAt })
    }
    if (b.action === 'remove') {
      const row = await rowOf(payload, client)
      if (row) await payload.delete({ collection: 'hq-docs', id: row.id, overrideAccess: true })
      return json({ ok: true })
    }
    if (b.action === 'sync') {
      const { from, to } = b
      const tz = typeof b.tz === 'string' && TZ.test(b.tz) ? b.tz : 'UTC'
      if (!isDate(from) || !isDate(to) || from > to) return json({ code: 'invalid_argument', message: 'bad dates' }, 400)
      if ((Date.parse(to) - Date.parse(from)) / 864e5 > DAYS_MAX) return json({ code: 'invalid_argument', message: 'range too long' }, 400)
      const row = await rowOf(payload, client)
      if (!row) return json({ code: 'no_key', message: 'No Klaviyo key saved for this client.' }, 404)
      const key = open(row.data)
      let metricId = row.data.metricId
      try {
        return json({ ok: true, from, ...(await attributed(key, metricId, from, to, tz)) })
      } catch (e) {
        // The metric can change if the store is reconnected: look it up once more.
        if (!(e instanceof KlaviyoError) || e.code !== 'tool_error') throw e
        metricId = await placedOrder(key)
        await payload.update({ collection: 'hq-docs', id: row.id, data: { data: { ...row.data, metricId } }, overrideAccess: true })
        return json({ ok: true, from, ...(await attributed(key, metricId, from, to, tz)) })
      }
    }
    return json({ code: 'invalid_argument', message: 'unknown action' }, 400)
  } catch (e) {
    if (e instanceof KlaviyoError) return json({ code: e.code, message: e.message }, e.status)
    console.error('[hq klaviyo]', e)
    return json({ code: 'tool_error', message: 'something went wrong on the server' }, 500)
  }
}
