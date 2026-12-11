import { createHash, timingSafeEqual } from 'crypto'
import { getPayload } from 'payload'

import config from '@payload-config'
import { json, loadDocs } from '@/lib/hq'
import { metaAccount, pullMetaAds, saveAds, savedAges } from '@/lib/hq-meta-ads'
import { key } from '@/lib/hq-windsor'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

/* Called every 15 minutes by netlify/functions/hq-meta-warm.mts: pulls each Meta client's
   last 30 days of ad sets and ads (the client page's default range) before anyone opens
   the Meta ads tab, and saves them (src/lib/hq-meta-ads.ts). Windsor often needs a minute
   or more for a big account, so each run asks once per client: the ones Windsor still has
   to prepare start preparing now and are collected on the next run. A pull is redone once
   it is 90 minutes old, so the tab never shows one past the two-hour mark. */

const cronToken = () => createHash('sha256').update('pace-hq-cron:' + (process.env.PAYLOAD_SECRET || '')).digest('hex')
const TZ = process.env.HQ_TIMEZONE || 'America/New_York'
const REDO = 90 * 6e4

function lastDays(n: number) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const day = (k: number) => new Date(Date.parse(today + 'T00:00:00Z') - k * 864e5).toISOString().slice(0, 10)
  return { from: day(n), to: day(1) }
}

async function run(req: Request) {
  const got = Buffer.from(req.headers.get('x-pace-cron') || ''), want = Buffer.from(cronToken())
  if (!process.env.PAYLOAD_SECRET || got.length !== want.length || !timingSafeEqual(got, want)) return json({ code: 'unauthenticated' }, 401)
  if (!key()) return json({ ok: false, message: 'Windsor.ai isn’t connected.' })
  const start = Date.now(), end = start + 21000
  const payload = await getPayload({ config })
  const docs = await loadDocs(payload)
  const { from, to } = lastDays(30)
  const ages = await savedAges(payload, (f, t) => f === from && t === to)
  const todo = [...docs]
    .filter(([p, d]) => p.startsWith('clients/') && (d.data as { status?: string })?.status !== 'paused')
    .map(([p]) => p.slice(8))
    .map(cid => ({ cid, acc: metaAccount(docs, cid), age: ages.get(cid) || 0 }))
    .filter(x => x.acc && Date.now() - x.age > REDO)
    .sort((a, b) => a.age - b.age)
  const out = { from, to, clients: todo.length, saved: [] as string[], preparing: [] as string[], failed: [] as string[], skipped: 0 }
  let i = 0
  const worker = async () => {
    while (i < todo.length) {
      if (end - Date.now() < 4000) { out.skipped = todo.length - i; return }
      const x = todo[i++]
      try {
        // 7 seconds is enough to start Windsor preparing (it keeps working after we stop waiting) or to collect a ready one.
        const body = await pullMetaAds(docs, x.acc, from, to, Math.min(end, Date.now() + 7000), true)
        if (body) { await saveAds(payload, x.cid, x.acc, body); out.saved.push(x.cid) } else out.preparing.push(x.cid)
      } catch (e) {
        out.failed.push(x.cid)
        console.error('[hq meta warm]', x.cid, (e as Error)?.message)
      }
    }
  }
  await Promise.all(Array.from({ length: 10 }, worker))
  return json({ ok: true, ms: Date.now() - start, ...out })
}

export const GET = run
export const POST = run
