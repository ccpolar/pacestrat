/* Windsor.ai requests for Pace HQ. The API key stays on the server, in
   WINDSOR_API_KEY; pages only ever see the numbers. */

// WINDSOR_API_BASE points tests at a stand-in Windsor; ignored in production.
const BASE = (process.env.NODE_ENV !== 'production' && process.env.WINDSOR_API_BASE) || 'https://connectors.windsor.ai'
export const CONNECTORS = ['facebook', 'google_ads', 'pinterest'] as const
export type Con = (typeof CONNECTORS)[number]
export const isCon = (v: unknown): v is Con => CONNECTORS.includes(v as Con)
export const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
export const FIELD = /^[a-z0-9_]{1,80}$/i

export const key = () => (process.env.WINDSOR_API_KEY || '').trim()

export class WindsorError extends Error {
  constructor(public code: string, message: string, public fatal = false) { super(message) }
}

/** One Windsor request. Slow answers come back as "pending" so the page asks again (Windsor caches the work). */
export async function windsor(path: string, params: Record<string, string>, ms = 18000) {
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

export const rows = (b: unknown): Record<string, unknown>[] =>
  Array.isArray(b) ? b : Array.isArray((b as { data?: unknown })?.data) ? (b as { data: Record<string, unknown>[] }).data : []

/** The ad accounts Windsor has for one platform, from the accounts that had any activity this past year. */
export async function accountsOf(con: Con) {
  const b = await windsor('/' + con, { fields: 'account_id,account_name', date_preset: 'last_365d' }, 15000)
  if ((b as { status?: string })?.status === 'pending') return []
  const seen = new Map<string, string>()
  for (const r of rows(b)) {
    const id = String(r.account_id ?? '').trim()
    if (id && !seen.has(id)) seen.set(id, String(r.account_name ?? id))
  }
  return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
}


/** Windsor data, waiting out "pending" answers (Windsor prepares big pulls in the background). */
export async function windsorData(con: Con, params: Record<string, string>) {
  for (let i = 0; i < 8; i++) {
    const b = await windsor('/' + con, params, 25000)
    if ((b as { status?: string })?.status !== 'pending') return rows(b)
    await new Promise(r => setTimeout(r, 3500))
  }
  throw new WindsorError('server_unavailable', 'Windsor.ai was still preparing the data. Try again in a minute.')
}

/** The field ids one platform offers (cached per server instance; they rarely change). */
const fieldCache = new Map<string, Promise<Set<string>>>()
export function fieldsOf(con: Con) {
  if (!fieldCache.has(con)) {
    const p = windsor('/' + con + '/fields', {}).then(b => new Set((Array.isArray(b) ? b : rows(b)).map((f: Record<string, unknown>) => String(f?.id ?? f?.field_id ?? '')).filter(Boolean)))
    p.catch(() => fieldCache.delete(con))
    fieldCache.set(con, p)
  }
  return fieldCache.get(con)!
}

/* Pinterest purchases. Windsor's transactions / transactionrevenue (and conversions) for
   Pinterest count every Pinterest Tag event, page visits and add to carts included, which
   made Pinterest revenue and ROAS hundreds of times too high. Use checkouts only, credited
   to clicks and views (not saves and close-ups), summed from the two field pairs. */
export const PIN_FIELDS = { o: 'total_click_checkout,total_view_checkout', r: 'total_click_checkout_value,total_view_checkout_value' }
const PIN_ALL_EVENTS = /^(transactions|conversions|total_conversions|transactionrevenue|conversion_value|total_conversions_value)$/

type FieldSet = Record<string, { o?: string; r?: string }>
/** The field settings to pull with: saved ones, with Pinterest's all-events fields swapped for checkouts. */
export function windsorFields(saved: unknown): { fields: FieldSet; changed: boolean } {
  const fields: FieldSet = { ...((saved && typeof saved === 'object' ? saved : {}) as FieldSet) }
  const p = fields.pinterest || {}, fix = (v: string | undefined, d: string) => (!v || PIN_ALL_EVENTS.test(v.trim()) ? d : v)
  const next = { o: fix(p.o, PIN_FIELDS.o), r: fix(p.r, PIN_FIELDS.r) }
  const changed = next.o !== p.o || next.r !== p.r
  fields.pinterest = { ...p, ...next }
  return { fields, changed }
}
