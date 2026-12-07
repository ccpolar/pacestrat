import { randomBytes } from 'crypto'
import { headers } from 'next/headers'

import { hasPerm, hqSession, loadDocs } from '@/lib/hq'
import { AUTH_URL, clientId, configured, redirectUri, SCOPE } from '@/lib/hq-gcal'

export const dynamic = 'force-dynamic'

/* Starts "Connect Google Calendar": off to Google's sign-in, back at ./callback.
   A random state in a short-lived cookie makes sure the answer is for this request. */

const back = (req: Request, why: string) => Response.redirect(new URL('/hq#integrations?gcal=' + why, req.url), 302)

export async function GET(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return Response.redirect(new URL('/hq/login', req.url), 302)
  if (!hasPerm(user, await loadDocs(payload), 'integrations')) return back(req, 'role')
  if (!configured()) return back(req, 'setup')
  const state = randomBytes(24).toString('base64url'), origin = new URL(req.url).origin
  const u = new URL(AUTH_URL)
  for (const [k, v] of Object.entries({ client_id: clientId(), redirect_uri: redirectUri(origin), response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state }))
    u.searchParams.set(k, v)
  return new Response(null, { status: 302, headers: {
    Location: u.toString(),
    'Set-Cookie': `pace_gcal=${state}; Path=/hq/api/gcal; Max-Age=600; HttpOnly; SameSite=Lax${origin.startsWith('https') ? '; Secure' : ''}`,
    'Cache-Control': 'no-store',
  } })
}
