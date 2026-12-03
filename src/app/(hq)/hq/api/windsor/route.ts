import { headers } from 'next/headers'

import { hasPerm, hqSession, json, loadDocs } from '@/lib/hq'

export const dynamic = 'force-dynamic'

/* Windsor.ai for Pace HQ. The API key stays here, in WINDSOR_API_KEY; the page
   only ever sees the numbers. Answers the three calls the Integrations page
   makes (get_connectors, get_fields, get_data) in the shape it expects. */

const BASE = 'https://connectors.windsor.ai'
const CONNECTORS = ['facebook', 'google_ads', 'pinterest', 'klaviyo'] as const
type Con = (typeof CONNECTORS)[number]
const isCon = (v: unknown): v is Con => CONNECTORS.includes(v as Con)
const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const FIELD = /^[a-z0-9_]{1,80}$/i

const key = () => (process.env.WINDSOR_API_KEY || '').trim()

class WindsorError extends Error {
  constructor(public code: string, message: string, public fatal = false) { super(message) }
}

/** One Windsor request. Slow answers come back as "pending" so the page asks again (Windsor caches the work). */
async function windsor(path: string, params: Record<string, string>, ms = 18000) {
  const u = new URL(BASE + path)
  u.searchParams.set('api_key', key())
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  let res: Response
  try {
    res = await fetch(u, { signal: AbortSignal.timeout(ms), cache: 'no-store' })
  } catch (e) {
    if ((e as Error)?.name === 'TimeoutError') return { status: 'pending' }
    throw new WindsorError('server_unavailable', 'Windsor.ai could not be reached.')
  }
  const body = await res.json().catch(() => null) as Record<string, unknown> | null
  if (res.status === 429) throw new WindsorError('rate_limited', 'Too many requests.')
  const err = body && body.error
  const msg = typeof err === 'string' ? err : (err as { message?: string })?.message || `HTTP ${res.status}`
  if (res.status === 401 || res.status === 403 || /api.?key/i.test(msg))
    throw new WindsorError('tool_error', 'the API key was refused. Check WINDSOR_API_KEY on the server.', true)
  if (!res.ok || err) {
    throw new WindsorError(res.status >= 500 ? 'server_unavailable' : 'tool_error', String(msg).slice(0, 240))
  }
  return body
}

const rows = (b: unknown): Record<string, unknown>[] =>
  Array.isArray(b) ? b : Array.isArray((b as { data?: unknown })?.data) ? (b as { data: Record<string, unknown>[] }).data : []

/** The ad accounts Windsor has for one platform, from the accounts that had any activity this past year. */
async function accountsOf(con: Con) {
  const b = await windsor('/' + con, { fields: 'account_id,account_name', date_preset: 'last_365d' }, 15000)
  if ((b as { status?: string })?.status === 'pending') return []
  const seen = new Map<string, string>()
  for (const r of rows(b)) {
    const id = String(r.account_id ?? '').trim()
    if (id && !seen.has(id)) seen.set(id, String(r.account_name ?? id))
  }
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
}

async function call(tool: string, input: Record<string, unknown>) {
  if (tool === 'get_connectors') {
    const out = await Promise.all(CONNECTORS.map(async id => {
      try { return { id, accounts: await accountsOf(id) } }
      catch (e) {
        // A platform that isn't connected in Windsor just has no accounts.
        if (e instanceof WindsorError && e.code === 'tool_error' && !e.fatal) return { id, accounts: [] }
        throw e
      }
    }))
    return out
  }
  if (tool === 'get_fields') {
    if (!isCon(input.connector)) throw new WindsorError('tool_error', 'unknown connector')
    // Includes the account's custom fields, since the key is sent.
    const b = await windsor('/' + input.connector + '/fields', {})
    return Array.isArray(b) ? b : rows(b).length ? rows(b) : b
  }
  if (tool === 'get_data') {
    const { connector, accounts, fields, date_from, date_to } = input
    if (!isCon(connector)) throw new WindsorError('tool_error', 'unknown connector')
    const f = (Array.isArray(fields) ? fields : []).map(String).filter(x => FIELD.test(x))
    const a = (Array.isArray(accounts) ? accounts : []).map(x => String(x).trim()).filter(x => x && !x.includes(','))
    if (!f.length || !a.length || !isDate(date_from) || !isDate(date_to)) throw new WindsorError('tool_error', 'bad request')
    return windsor('/' + connector, { fields: f.join(','), select_accounts: a.join(','), date_from: date_from as string, date_to: date_to as string })
  }
  throw new WindsorError('tool_error', 'unknown tool ' + tool)
}

/** Is Windsor set up, and may this account run it? */
export async function GET() {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const docs = await loadDocs(payload)
  return json({ configured: !!key(), canRun: hasPerm(user, docs, 'integrations') })
}

/** { tool, input } → { payload } */
export async function POST(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  if (!hasPerm(user, await loadDocs(payload), 'integrations')) return json({ code: 'blocked_by_policy', message: "Your role can't run integrations." }, 403)
  if (!key()) return json({ code: 'not_configured', message: 'WINDSOR_API_KEY is not set on the server.' }, 503)
  const body = await req.json().catch(() => null) as { tool?: unknown; input?: unknown } | null
  if (!body || typeof body.tool !== 'string') return json({ code: 'tool_error', message: 'bad request' }, 400)
  try {
    return json({ payload: await call(body.tool, (body.input && typeof body.input === 'object' ? body.input : {}) as Record<string, unknown>) })
  } catch (e) {
    if (e instanceof WindsorError) return json({ code: e.code, message: e.message }, 502)
    console.error('[hq windsor]', e)
    return json({ code: 'tool_error', message: 'something went wrong on the server' }, 500)
  }
}
