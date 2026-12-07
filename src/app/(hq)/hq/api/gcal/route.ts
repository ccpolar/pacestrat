import { headers } from 'next/headers'

import { hasPerm, hqSession, json, loadDocs } from '@/lib/hq'
import { configured, disconnect, reconcile, tokenOf } from '@/lib/hq-gcal'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

/* Google Calendar for the Integrations page (src/lib/hq-gcal.ts).
   GET: is it set up and connected. POST { action: 'sync' | 'disconnect' }. */

export async function GET() {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const t = await tokenOf(payload)
  return json({ configured: configured(), connected: !!t, email: t?.email || '', canRun: hasPerm(user, await loadDocs(payload), 'integrations') })
}

export async function POST(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  if (!hasPerm(user, await loadDocs(payload), 'integrations')) return json({ code: 'blocked_by_policy', message: "Your role can't run integrations." }, 403)
  const body = await req.json().catch(() => null) as { action?: string } | null
  try {
    if (body?.action === 'disconnect') { await disconnect(payload); return json({ ok: true }) }
    if (body?.action === 'sync') return json(await reconcile(payload, 15000, undefined, new URL(req.url).origin))
  } catch (e) {
    console.error('[hq gcal]', e)
    return json({ code: 'tool_error', message: (e as Error).message || 'Google Calendar failed' }, 502)
  }
  return json({ code: 'invalid_argument', message: 'bad request' }, 400)
}
