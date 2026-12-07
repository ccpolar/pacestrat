import { timingSafeEqual } from 'crypto'
import { headers } from 'next/headers'

import { hasPerm, hqSession, loadDocs } from '@/lib/hq'
import { connect, exchange, reconcile } from '@/lib/hq-gcal'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

/* Google sends the owner back here after "Allow". Saves the connection, makes the
   Pace HQ calendar and copies what it can in the time left; the page finishes the rest. */

function back(req: Request, why: string) {
  return new Response(null, { status: 302, headers: {
    Location: new URL('/hq#integrations?gcal=' + why, req.url).toString(),
    'Set-Cookie': 'pace_gcal=; Path=/hq/api/gcal; Max-Age=0; HttpOnly; SameSite=Lax',
    'Cache-Control': 'no-store',
  } })
}

export async function GET(req: Request) {
  const h = await headers(), { payload, user } = await hqSession(h)
  if (!user) return Response.redirect(new URL('/hq/login', req.url), 302)
  if (!hasPerm(user, await loadDocs(payload), 'integrations')) return back(req, 'role')
  const q = new URL(req.url).searchParams, code = q.get('code') || ''
  const want = Buffer.from((h.get('cookie') || '').match(/(?:^|;\s*)pace_gcal=([\w-]+)/)?.[1] || ''), got = Buffer.from(q.get('state') || '')
  if (!want.length || want.length !== got.length || !timingSafeEqual(want, got)) return back(req, 'expired')
  if (q.get('error') || !code) return back(req, 'cancelled')
  try {
    const origin = new URL(req.url).origin, g = await exchange(code, origin)
    if (!g.refresh) return back(req, 'norefresh')
    await connect(payload, g, user.email, 'America/New_York')
    await reconcile(payload, 12000, undefined, origin).catch(e => console.error('[hq gcal first sync]', e))
    return back(req, 'ok')
  } catch (e) {
    console.error('[hq gcal callback]', e)
    return back(req, 'failed')
  }
}
