import { createHash, timingSafeEqual } from 'crypto'
import { getPayload } from 'payload'

import config from '@payload-config'
import { json } from '@/lib/hq'
import { reconcile } from '@/lib/hq-gcal'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

/* Hourly from netlify/functions/hq-gcal.mts: copies any calendar change the
   instant push missed. Same PAYLOAD_SECRET token as the report run. */

const cronToken = () => createHash('sha256').update('pace-hq-cron:' + (process.env.PAYLOAD_SECRET || '')).digest('hex')

async function run(req: Request) {
  const got = Buffer.from(req.headers.get('x-pace-cron') || ''), want = Buffer.from(cronToken())
  if (!process.env.PAYLOAD_SECRET || got.length !== want.length || !timingSafeEqual(got, want)) return json({ code: 'unauthenticated' }, 401)
  const payload = await getPayload({ config })
  try { return json(await reconcile(payload, 20000)) }
  catch (e) { console.error('[hq gcal run]', e); return json({ code: 'tool_error', message: (e as Error).message }, 502) }
}

export const GET = run
export const POST = run
