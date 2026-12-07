import { createHash, timingSafeEqual } from 'crypto'
import { getPayload } from 'payload'

import config from '@payload-config'
import { json } from '@/lib/hq'
import { runDue } from '@/lib/hq-reports'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

/* Called every hour by netlify/functions/hq-reports.mts. Sends the reports
   that are due. The caller proves itself with a token made from PAYLOAD_SECRET,
   so nobody else can trigger sends. */

const cronToken = () => createHash('sha256').update('pace-hq-cron:' + (process.env.PAYLOAD_SECRET || '')).digest('hex')

async function run(req: Request) {
  const got = Buffer.from(req.headers.get('x-pace-cron') || ''), want = Buffer.from(cronToken())
  if (!process.env.PAYLOAD_SECRET || got.length !== want.length || !timingSafeEqual(got, want)) return json({ code: 'unauthenticated' }, 401)
  const payload = await getPayload({ config })
  return json(await runDue(payload, 14000, new URL(req.url).origin))
}

export const GET = run
export const POST = run
