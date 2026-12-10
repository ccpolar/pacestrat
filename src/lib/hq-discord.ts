/* Pace HQ notifications, posted to a Discord channel through a webhook.
   The webhook URL is a secret (anyone holding it can post to the channel), so it
   lives only in the DISCORD_WEBHOOK_URL environment variable on Netlify, never in
   the workspace or the repo. Every notification event (src/lib/hq-notify.ts) is
   posted once, worded for the team rather than for one person. */

const TEST = process.env.NODE_ENV !== 'production'
const OK_URL = /^https:\/\/(?:ptb\.|canary\.)?(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/

/** The webhook, if one is set and looks like a Discord webhook. Outside production a local stand-in is allowed, for tests. */
export function discordUrl() {
  const u = (process.env.DISCORD_WEBHOOK_URL || '').trim()
  if (OK_URL.test(u)) return u
  if (TEST && /^http:\/\/localhost:\d+\//.test(u)) return u
  return ''
}
export const discordReady = () => !!discordUrl()

export type DiscordItem = { kind: string; title: string; sub?: string; href?: string }

const COLOR: Record<string, number> = { task: 0xb9b9b6, kill: 0xd99a0b, client: 0x3f5bd9, roas: 0xef4136, 'roas-ok': 0x2e9e5b, report: 0x0b8fa8, 'report-fail': 0xef4136, test: 0xededeb }
const LABEL: Record<string, string> = { task: 'Assignment', kill: 'Kill List', client: 'Client', roas: 'ROAS', 'roas-ok': 'ROAS', report: 'Report', 'report-fail': 'Report', test: 'Test' }
const origin = () => (TEST ? 'http://localhost:3000' : (process.env.URL || 'https://www.pacestrat.com').replace(/\/$/, ''))

/** Posts items as embeds, ten to a message. Never throws: a Discord hiccup must not break saving. */
export async function postDiscord(items: DiscordItem[]): Promise<{ ok: boolean; sent: number; error?: string }> {
  const url = discordUrl()
  if (!url || !items.length) return { ok: !!url, sent: 0, ...(url ? {} : { error: 'DISCORD_WEBHOOK_URL is not set' }) }
  let sent = 0
  for (let i = 0; i < items.length; i += 10) {
    const embeds = items.slice(i, i + 10).map(n => ({
      title: n.title.slice(0, 250),
      ...(n.sub ? { description: n.sub.slice(0, 1000) } : {}),
      ...(n.href !== undefined ? { url: origin() + '/hq' + (n.href ? '/' + n.href : '') } : {}),
      color: COLOR[n.kind] ?? 0x8c8c8c,
      footer: { text: 'Pace HQ · ' + (LABEL[n.kind] || 'Update') },
      timestamp: new Date().toISOString(),
    }))
    // No pings: titles carry names people typed, and must never reach @everyone.
    const body = JSON.stringify({ username: 'Pace HQ', embeds, allowed_mentions: { parse: [] } })
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(url + (url.includes('?') ? '&' : '?') + 'wait=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(8000) })
        if (res.status === 429 && !attempt) {
          const b = (await res.json().catch(() => ({}))) as { retry_after?: number }
          await new Promise(r => setTimeout(r, Math.min(5000, Math.ceil((b.retry_after || 1) * 1000))))
          continue
        }
        if (!res.ok) return { ok: false, sent, error: `Discord answered ${res.status}${res.status === 404 || res.status === 401 ? ': the webhook was deleted or the URL is wrong' : ''}` }
        sent += embeds.length
        break
      } catch (e) {
        return { ok: false, sent, error: 'Could not reach Discord: ' + ((e as Error).message || 'network error') }
      }
    }
  }
  return { ok: true, sent }
}
