import { headers } from 'next/headers'

import { hasPerm, hqSession, json, loadDocs } from '@/lib/hq'
import { mailReady } from '@/lib/hq-mail'
import { buildReport, sendReport } from '@/lib/hq-reports'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

/* Client report emails, from the Reports page: is email set up, preview one,
   send one now. Scheduled sends go through ./run. */

export async function GET() {
  const { user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  return json({ mail: mailReady() })
}

export async function POST(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  const docs = await loadDocs(payload)
  if (!hasPerm(user, docs, 'reports')) return json({ code: 'blocked_by_policy', message: "Your role can't send reports." }, 403)
  const b = await req.json().catch(() => null) as { action?: string; id?: string } | null
  const id = String(b?.id || '')
  if (!/^[\w-]{1,80}$/.test(id) || !docs.get('reports/' + id)) return json({ code: 'not_found', message: 'That report no longer exists.' }, 404)
  if (b?.action === 'preview') {
    try { const r = await buildReport(payload, docs, id, undefined, { deck: 'preview', origin: new URL(req.url).origin }); return json({ ok: true, subject: r.subject, html: r.html, to: r.to, period: r.label, via: r.via, view: r.view, deckUrl: r.deckUrl }) }
    catch (e) { return json({ code: 'report_failed', message: e instanceof Error ? e.message : String(e) }, 502) }
  }
  if (b?.action === 'send') {
    const r = await sendReport(payload, id, { by: user.name || user.email, origin: new URL(req.url).origin })
    return r.ok ? json(r) : json({ code: 'report_failed', message: r.error }, 502)
  }
  return json({ code: 'invalid_argument', message: 'bad request' }, 400)
}
