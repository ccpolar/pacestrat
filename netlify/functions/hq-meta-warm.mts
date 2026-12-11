import { createHash } from 'crypto'

/* Every 15 minutes: asks Pace HQ to pull each Meta client's ads ahead of time, so the
   client page's Meta ads tab opens at once. The work happens in src/app/(hq)/hq/api/meta/warm. */

export default async () => {
  const token = createHash('sha256').update('pace-hq-cron:' + (process.env.PAYLOAD_SECRET || '')).digest('hex')
  const res = await fetch((process.env.URL || 'https://www.pacestrat.com') + '/hq/api/meta/warm', { headers: { 'x-pace-cron': token } })
  console.log('hq-meta-warm', res.status, (await res.text()).slice(0, 500))
}

// Off the hour's busy minutes (reports on the hour, calendar at :15, Windsor sync at :30).
export const config = { schedule: '5,20,35,50 * * * *' }
