import { createHash } from 'crypto'

/* Hourly: asks Pace HQ to email any client reports that are due.
   The work happens in src/app/(hq)/hq/api/reports/run. */

export default async () => {
  const token = createHash('sha256').update('pace-hq-cron:' + (process.env.PAYLOAD_SECRET || '')).digest('hex')
  const res = await fetch((process.env.URL || 'https://www.pacestrat.com') + '/hq/api/reports/run', { headers: { 'x-pace-cron': token } })
  console.log('hq-reports', res.status, (await res.text()).slice(0, 500))
}

export const config = { schedule: '@hourly' }
