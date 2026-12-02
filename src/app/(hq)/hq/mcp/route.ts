import config from '@payload-config'
import { getPayload } from 'payload'

import { loadDocs } from '@/lib/hq'
import { handleRpc } from '@/lib/hq-mcp'
import { bearerUser, CORS, originOf, resourceMetadataUrl } from '@/lib/hq-oauth'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/* Pace HQ's MCP endpoint (Streamable HTTP, stateless: every POST stands alone
   and is answered with plain JSON). A teammate adds
   https://<site>/hq/mcp to Claude as a custom connector; Claude signs in
   through /hq/oauth and sends its token on every call. */

const out = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { ...(body === null ? {} : { 'Content-Type': 'application/json' }), 'Cache-Control': 'no-store', ...CORS, ...extra },
  })

function unauthorized(req: Request, hadToken: boolean) {
  const meta = resourceMetadataUrl(originOf(req))
  const challenge = `Bearer resource_metadata="${meta}"` + (hadToken ? ', error="invalid_token", error_description="Sign in to Pace HQ again"' : '')
  return out({ error: hadToken ? 'invalid_token' : 'unauthorized' }, 401, { 'WWW-Authenticate': challenge })
}

export async function POST(req: Request) {
  const payload = await getPayload({ config })
  const auth = req.headers.get('authorization')
  const who = await bearerUser(payload, auth)
  if (!who?.user) return unauthorized(req, !!auth)
  const user = who.user

  const body = await req.json().catch(() => undefined)
  if (body === undefined) return out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400)

  // The workspace is loaded once per request, and only if a tool needs it.
  let docs: Awaited<ReturnType<typeof loadDocs>> | null = null
  const ctx = async () => ({ payload, user, docs: (docs ??= await loadDocs(payload)) })

  if (Array.isArray(body)) {
    const answers = (await Promise.all(body.map(m => handleRpc(m, ctx)))).filter(Boolean)
    return answers.length ? out(answers) : out(null, 202)
  }
  const answer = await handleRpc(body, ctx)
  return answer ? out(answer) : out(null, 202)
}

// No server-to-client stream: every answer comes back on the POST.
export const GET = () => out({ error: 'Use POST' }, 405, { Allow: 'POST, OPTIONS' })
export const DELETE = () => out(null, 405, { Allow: 'POST, OPTIONS' })
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS })
