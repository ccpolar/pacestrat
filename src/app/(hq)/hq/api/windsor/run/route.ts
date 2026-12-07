import { createHash, timingSafeEqual } from 'crypto'
import { getPayload } from 'payload'

import config from '@payload-config'
import { json } from '@/lib/hq'
import { noteRun, syncWindsor } from '@/lib/hq-windsor-sync'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

/* Called every hour by netlify/functions/hq-windsor.mts: pulls Windsor.ai
   numbers into every matched client (src/lib/hq-windsor-sync.ts). The caller
   proves itself with the same PAYLOAD_SECRET token as the report run. */

const cronToken = () => createHash('sha256').update('pace-hq-cron:' + (process.env.PAYLOAD_SECRET || '')).digest('hex')

async function run(req: Request) {
  const got = Buffer.from(req.headers.get('x-pace-cron') || ''), want = Buffer.from(cronToken())
  if (!process.env.PAYLOAD_SECRET || got.length !== want.length || !timingSafeEqual(got, want)) return json({ code: 'unauthenticated' }, 401)
  const payload = await getPayload({ config })
  try {
    return json(await syncWindsor(payload, 20000))
  } catch (e) {
    const error = (e as Error)?.message || 'sync failed'
    console.error('[hq windsor run]', e)
    await noteRun(payload, { at: new Date().toISOString(), ok: false, error: String(error).slice(0, 240) }).catch(() => {})
    return json({ code: 'tool_error', message: error }, 502)
  }
}

export const GET = run
export const POST = run
