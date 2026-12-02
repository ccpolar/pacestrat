import { CORS, cleanName, clientIdFor, oauthError, oauthJson, redirectAllowed } from '@/lib/hq-oauth'

export const dynamic = 'force-dynamic'

/* RFC 7591 dynamic client registration. Claude registers itself the first time
   a teammate adds the connector. Nothing is stored: the client id is the
   signed registration. Only Claude's own callback addresses are accepted. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null)
  const uris: unknown = body?.redirect_uris
  if (!Array.isArray(uris) || !uris.length || uris.length > 5) return oauthError('invalid_redirect_uri', 'Give one to five redirect_uris.')
  const bad = uris.find(u => !redirectAllowed(u))
  if (bad !== undefined) return oauthError('invalid_redirect_uri', 'Pace HQ only connects to Claude (claude.ai, claude.com or a localhost callback).')
  if (body.token_endpoint_auth_method && body.token_endpoint_auth_method !== 'none')
    return oauthError('invalid_client_metadata', 'Only public clients (token_endpoint_auth_method "none") are supported.')
  const name = cleanName(body.client_name)
  return oauthJson(
    {
      client_id: clientIdFor(uris as string[], name),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    201,
  )
}

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS })
