import { headers } from 'next/headers'

import { hasPerm, hqSession, json, loadDocs } from '@/lib/hq'
import { discordReady, postDiscord } from '@/lib/hq-discord'

export const dynamic = 'force-dynamic'

/* Discord for the Integrations page (src/lib/hq-discord.ts).
   GET: is the webhook set. POST { action: 'test' }: post a test message. The URL itself never leaves the server. */

export async function GET() {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  return json({ configured: discordReady(), canRun: hasPerm(user, await loadDocs(payload), 'integrations') })
}

export async function POST(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  if (!hasPerm(user, await loadDocs(payload), 'integrations')) return json({ code: 'blocked_by_policy', message: "Your role can't run integrations." }, 403)
  const body = (await req.json().catch(() => null)) as { action?: string } | null
  if (body?.action !== 'test') return json({ code: 'invalid_argument', message: 'bad request' }, 400)
  if (!discordReady()) return json({ code: 'failed_precondition', message: 'DISCORD_WEBHOOK_URL isn’t set on the server.' }, 400)
  const r = await postDiscord([{ kind: 'test', title: 'Pace HQ is connected', sub: `Notifications from Pace HQ will post here. Test sent by ${user.name || 'a teammate'}.`, href: '' }])
  return r.ok ? json({ ok: true }) : json({ code: 'tool_error', message: r.error }, 502)
}
