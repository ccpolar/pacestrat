import { headers } from 'next/headers'

import { hasPerm, hqSession, json, loadDocs } from '@/lib/hq'
import { accountsOf, CONNECTORS, FIELD, isCon, isDate, key, rows, windsor, WindsorError } from '@/lib/hq-windsor'

export const dynamic = 'force-dynamic'

/* Windsor.ai for Pace HQ: answers the three calls the Integrations page makes
   (get_connectors, get_fields, get_data) in the shape it expects. The requests
   themselves are in src/lib/hq-windsor.ts. */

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
