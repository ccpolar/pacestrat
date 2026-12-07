import { createHash } from 'crypto'

/* Hourly: asks Pace HQ to pull fresh Windsor.ai numbers for every matched client.
   The work happens in src/app/(hq)/hq/api/windsor/run. */

export default async () => {
  const token = createHash('sha256').update('pace-hq-cron:' + (process.env.PAYLOAD_SECRET || '')).digest('hex')
  const res = await fetch((process.env.URL || 'https://www.pacestrat.com') + '/hq/api/windsor/run', { headers: { 'x-pace-cron': token } })
  console.log('hq-windsor', res.status, (await res.text()).slice(0, 500))
}

// Half past, so it doesn't share a minute with the report run.
export const config = { schedule: '30 * * * *' }
