import { createHash } from 'crypto'

/* Hourly: copies any Pace HQ calendar change to Google Calendar that the instant
   push missed. The work happens in src/app/(hq)/hq/api/gcal/run. */

export default async () => {
  const token = createHash('sha256').update('pace-hq-cron:' + (process.env.PAYLOAD_SECRET || '')).digest('hex')
  const res = await fetch((process.env.URL || 'https://www.pacestrat.com') + '/hq/api/gcal/run', { headers: { 'x-pace-cron': token } })
  console.log('hq-gcal', res.status, (await res.text()).slice(0, 500))
}

export const config = { schedule: '15 * * * *' }
