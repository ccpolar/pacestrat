import { CORS, oauthJson, originOf } from '@/lib/hq-oauth'

export const dynamic = 'force-dynamic'

/* RFC 9728: tells Claude that /hq/mcp is protected and where to sign in. */
export function GET(req: Request) {
  const origin = originOf(req)
  return oauthJson({
    resource: origin + '/hq/mcp',
    resource_name: 'Pace HQ',
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: ['hq'],
  })
}

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS })
