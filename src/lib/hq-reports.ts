import { createHash, randomBytes } from 'crypto'
import type { Payload } from 'payload'

import { loadDocs, writeDoc } from './hq'
import { klaviyoFor } from './hq-klaviyo'
import { mailReady, sendMail } from './hq-mail'
import { notifyReport } from './hq-notify'
import { key as windsorKey, windsorData, type Con, windsorFields } from './hq-windsor'

/* Scheduled client reports. A report (reports/<id> in the workspace) has a
   client, a cadence, the next send date and recipients. Once a day per report,
   on or after its date, the server pulls that period's numbers fresh from
   Windsor.ai and Klaviyo (falling back to the synced numbers if a platform
   doesn't answer), emails the client through Resend, and moves the date on. */

type Json = Record<string, unknown>
type Docs = Awaited<ReturnType<typeof loadDocs>>
type Tot = { s: number; r: number; o: number }
export type Cadence = 'weekly' | 'monthly' | 'quarterly' | 'yearly'
export const CADENCES: Cadence[] = ['weekly', 'monthly', 'quarterly', 'yearly']
const CHN: Record<string, string> = { meta: 'Meta', google: 'Google', pinterest: 'Pinterest', tiktok: 'TikTok', klaviyo: 'Klaviyo email & SMS', youtube: 'YouTube' }
const WCH: Record<string, Con> = { meta: 'facebook', google: 'google_ads', pinterest: 'pinterest' }
const OWNED = ['klaviyo']
const SEND_HOUR = 8 // local time, in the report's time zone
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/

/* ── Dates, as YYYY-MM-DD in UTC arithmetic ── */
const D = (s: string) => new Date(s + 'T00:00:00Z')
const S = (d: Date) => d.toISOString().slice(0, 10)
const add = (s: string, n: number) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return S(d) }
const ym = (y: number, m: number, day = 1) => S(new Date(Date.UTC(y, m, day)))
const dayCount = (from: string, to: string) => Math.round((D(to).getTime() - D(from).getTime()) / 864e5) + 1
export const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

/** Today's date and hour where the report's people are. */
export function localNow(tz: string, now = new Date()) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, x.value]))
    return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour }
  } catch { return { date: S(now), hour: now.getUTCHours() } }
}

/** The finished period a report sent on `on` covers, and the one before it to compare with. */
export function periodFor(cadence: Cadence, on: string) {
  const d = D(on), y = d.getUTCFullYear(), m = d.getUTCMonth()
  if (cadence === 'weekly') { const to = add(on, -1), from = add(to, -6); return { from, to, pfrom: add(from, -7), pto: add(from, -1) } }
  if (cadence === 'monthly') return { from: ym(y, m - 1), to: ym(y, m, 0), pfrom: ym(y, m - 2), pto: ym(y, m - 1, 0) }
  if (cadence === 'quarterly') { const q = Math.floor(m / 3) * 3; return { from: ym(y, q - 3), to: ym(y, q, 0), pfrom: ym(y, q - 6), pto: ym(y, q - 3, 0) } }
  return { from: ym(y - 1, 0), to: ym(y - 1, 12, 0), pfrom: ym(y - 2, 0), pto: ym(y - 2, 12, 0) }
}

/** The send date after `next`. */
export function advance(next: string, cadence: Cadence) {
  if (cadence === 'weekly') return add(next, 7)
  const d = D(next), months = cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + months, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
  return ym(y, m, Math.min(d.getUTCDate(), last))
}

const fmtDay = (s: string, year = false) => D(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })
export function periodLabel(from: string, to: string) {
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `${fmtDay(from, !sameYear)} – ${fmtDay(to, true)}`
}

/* ── Numbers ── */
const normId = (v: unknown) => String(v ?? '').toLowerCase().replace(/^act_/, '').replace(/[^a-z0-9]/g, '')
const list = (v: unknown) => String(v || '').split(',').map(x => x.trim()).filter(Boolean)

type Series = { s: number[]; r: number[]; o: number[] }
const zeros = (n: number): Series => ({ s: Array(n).fill(0), r: Array(n).fill(0), o: Array(n).fill(0) })
const sumSeries = (v: Series, x: number, y: number): Tot => { const t = { s: 0, r: 0, o: 0 }; for (let i = x; i <= y; i++) { t.s += v.s[i] || 0; t.r += v.r[i] || 0; t.o += v.o[i] || 0 } return t }

/** The synced daily numbers for from..to, if they cover all of it. */
function stored(docs: Docs, cid: string, ch: string, from: string, to: string): Series | null {
  const m = docs.get('metrics/' + cid)?.data as { start?: string; days?: number; ch?: Record<string, { s?: number[]; r?: number[]; o?: number[] }>; example?: boolean } | undefined
  if (!m || m.example || !isDate(m.start) || !m.days || !m.ch?.[ch]) return null
  const a = dayCount(m.start, from) - 1, b = dayCount(m.start, to) - 1
  if (a < 0 || b >= m.days) return null
  const v = m.ch[ch], n = b - a + 1, at = (l: number[] | undefined, j: number) => +(l?.[a + j] || 0)
  return { s: Array.from({ length: n }, (_, j) => at(v.s, j)), r: Array.from({ length: n }, (_, j) => at(v.r, j)), o: Array.from({ length: n }, (_, j) => at(v.o, j)) }
}

async function fromWindsor(docs: Docs, con: Con, account: string, from: string, to: string): Promise<Series> {
  const f = windsorFields((docs.get('integrations/windsor')?.data as { fields?: unknown } | undefined)?.fields).fields[con] || {}
  const os = list(f.o), rs = list(f.r), n = dayCount(from, to), t = zeros(n)
  for (let g = 0; g < Math.max(1, os.length, rs.length); g++) {
    const fields = ['date', 'account_id', ...(g ? [] : ['spend']), os[g], rs[g]].filter(Boolean) as string[]
    if (fields.length <= 2) continue
    const rows = await windsorData(con, { fields: fields.join(','), select_accounts: account, date_from: from, date_to: to })
    for (const r of rows) {
      if (normId(r.account_id) !== normId(account)) continue
      const d = String(r.date || '').slice(0, 10), i = isDate(d) ? dayCount(from, d) - 1 : -1
      if (i < 0 || i >= n) continue
      if (!g) t.s[i] += +(r.spend as number) || 0
      if (os[g]) t.o[i] += +(r[os[g]] as number) || 0
      if (rs[g]) t.r[i] += +(r[rs[g]] as number) || 0
    }
  }
  return t
}

/** Klaviyo by day, in stretches of a year at most (its limit). Null when the client has no key. */
async function klaviyoSeries(payload: Payload, cid: string, from: string, to: string, tz: string): Promise<Series | null> {
  const out = zeros(dayCount(from, to))
  for (let a = from; a <= to;) {
    const b = add(a, 364) < to ? add(a, 364) : to, k = await klaviyoFor(payload, cid, a, b, tz)
    if (!k) return null
    const off = dayCount(from, a) - 1
    k.r.forEach((v, j) => { out.r[off + j] += +v || 0 }); k.o.forEach((v, j) => { out.o[off + j] += +v || 0 })
    a = add(b, 1)
  }
  return out
}

/** Daily numbers per channel for one client over from..to. Fresh from the platforms; synced numbers if a platform fails. */
export async function seriesFor(payload: Payload, docs: Docs, cid: string, from: string, to: string, tz: string) {
  const c = (docs.get('clients/' + cid)?.data || {}) as { accounts?: Record<string, string>; channels?: string[] }
  const out: Record<string, Series & { via: string }> = {}, missing: string[] = []
  const jobs: Promise<void>[] = []
  for (const [ch, con] of Object.entries(WCH)) {
    const acc = String(c.accounts?.[ch] || '').trim()
    if (!acc) continue
    jobs.push((async () => {
      try { if (!windsorKey()) throw new Error('no key'); out[ch] = { ...(await fromWindsor(docs, con, acc, from, to)), via: 'windsor' } }
      catch (e) { const s = stored(docs, cid, ch, from, to); if (s) out[ch] = { ...s, via: 'synced' }; else missing.push(`${CHN[ch]} (${e instanceof Error ? e.message : 'no answer'})`) }
    })())
  }
  jobs.push((async () => {
    try { const k = await klaviyoSeries(payload, cid, from, to, tz); if (k) out.klaviyo = { ...k, via: 'klaviyo' } }
    catch (e) { const s = stored(docs, cid, 'klaviyo', from, to); if (s) out.klaviyo = { ...s, via: 'synced' }; else missing.push(`Klaviyo (${e instanceof Error ? e.message : 'no answer'})`) }
  })())
  await Promise.all(jobs)
  return { ch: out, missing }
}

const total = (ch: Record<string, Tot>) => {
  const t = { s: 0, r: 0, pr: 0, o: 0 }
  for (const [k, v] of Object.entries(ch)) { t.s += v.s; t.r += v.r; if (!OWNED.includes(k)) { t.pr += v.r; t.o += v.o } }
  return { ...t, roas: t.s ? t.pr / t.s : 0, cpa: t.o ? t.s / t.o : 0 }
}

/* ── The email ── */
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
const short = (n: number) => n >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'M' : n >= 1e4 ? '$' + (n / 1e3).toFixed(1) + 'K' : money(n)
function delta(cur: number, prev: number, lowerIsBetter = false) {
  if (!prev) return { txt: 'No prior data', color: '#8C8C8C' }
  const p = (cur / prev - 1) * 100, good = lowerIsBetter ? p <= 0 : p >= 0
  return { txt: `${p >= 0 ? '▲' : '▼'} ${Math.abs(p).toFixed(1)}%`, color: Math.abs(p) < 0.05 ? '#8C8C8C' : good ? '#1E7F52' : '#B3261E' }
}
const CAD_WORD: Record<Cadence, string> = { weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' }

type Report = { view?: string; client?: string; name?: string; cadence?: string; next?: string; to?: unknown; sections?: unknown; note?: string; on?: boolean; tz?: string; lastSent?: Json; history?: Json[]; example?: boolean }

export const VIEWS = { stat: 'Stat view', presentation: 'Presentation view' } as const
const DECK_DAYS = 90
const siteOrigin = (o?: string) => (o || process.env.NEXT_PUBLIC_SERVER_URL || 'https://www.pacestrat.com').replace(/\/$/, '')

/** Builds one report's email. Presentation view also saves the period's daily numbers behind a
    random link (/report/<token>) where the client sees the PACE deck; deck: 'send' keeps it 90 days,
    'preview' one day. */
export async function buildReport(payload: Payload, docs: Docs, id: string, on?: string, opts: { deck?: 'send' | 'preview'; origin?: string } = {}) {
  const r = docs.get('reports/' + id)?.data as Report | undefined
  if (!r) throw new Error('That report no longer exists.')
  const cid = String(r.client || ''), c = (docs.get('clients/' + cid)?.data || {}) as { name?: string; lead?: string; budget?: number }
  if (!c.name) throw new Error('The client for this report was removed.')
  const cadence = (CADENCES.includes(r.cadence as Cadence) ? r.cadence : 'weekly') as Cadence
  const tz = r.tz || 'UTC', day = on || localNow(tz).date
  const P = periodFor(cadence, day)
  // One pull covers the period and the one before it (they sit side by side).
  const ser = await seriesFor(payload, docs, cid, P.pfrom, P.to, tz)
  if (ser.missing.length) throw new Error('Couldn’t get numbers from ' + ser.missing.join(', '))
  const split = dayCount(P.pfrom, P.pto), last = dayCount(P.pfrom, P.to) - 1
  const cur = { ch: Object.fromEntries(Object.entries(ser.ch).map(([k, v]) => [k, { ...sumSeries(v, split, last), via: v.via }])) }
  const prev = { ch: Object.fromEntries(Object.entries(ser.ch).map(([k, v]) => [k, sumSeries(v, 0, split - 1)])) as Record<string, Tot> }
  if (!Object.keys(cur.ch).length) throw new Error('This client has no connected ad accounts or Klaviyo, so there are no numbers to send.')
  const T = total(cur.ch), PT = total(prev.ch), sections = Array.isArray(r.sections) ? r.sections.map(String) : ['kpis', 'channels', 'summary']
  const label = periodLabel(P.from, P.to), word = CAD_WORD[cadence]
  const lead = c.lead ? docs.get('team/' + c.lead)?.data as { name?: string; email?: string } | undefined : undefined
  const subject = `${c.name} · ${r.name || 'Performance report'} · ${label}`
  const view = r.view === 'presentation' ? 'presentation' : 'stat'
  let deckUrl: string | undefined
  if (view === 'presentation' && opts.deck) {
    const any = (v: Series) => v.s.some(Boolean) || v.r.some(Boolean) || v.o.some(Boolean)
    const chans = [...Object.keys(WCH), 'klaviyo'].filter(k => ser.ch[k] && any(ser.ch[k]))
    const token = randomBytes(32).toString('base64url'), keep = opts.deck === 'preview' ? 1 : DECK_DAYS
    await payload.create({ collection: 'hq-docs', overrideAccess: true, data: { path: 'deck/' + createHash('sha256').update(token).digest('hex'), col: 'secret', data: {
      c: { name: c.name }, m: { start: P.pfrom, days: last + 1, ch: Object.fromEntries(chans.map(k => [k, { s: ser.ch[k].s, r: ser.ch[k].r, o: ser.ch[k].o }])) },
      chans, from: P.from, to: P.to, pfrom: P.pfrom, pto: P.pto, unit: word, title: r.name || 'Performance report', report: id, preview: opts.deck === 'preview',
      expires: new Date(Date.now() + keep * 864e5).toISOString(), at: new Date().toISOString() } } })
    deckUrl = siteOrigin(opts.origin) + '/report/' + token
  }
  const cta = deckUrl ? `<tr><td style="padding:22px 28px 6px"><a href="${esc(deckUrl)}" style="display:inline-block;background:#EF4136;color:#171717;text-decoration:none;font-weight:bold;font-size:15px;padding:15px 24px;border-radius:999px">View the full report &rarr;</a><div style="font-size:12px;color:#8C8C8C;margin-top:10px">The full presentation opens in your browser, with a PDF download. The link works for ${opts.deck === 'preview' ? 'a day (this is a preview)' : DECK_DAYS + ' days'}.</div></td></tr>` : ''

  const kpi = (l: string, v: string, d: { txt: string; color: string }) => `<td width="25%" valign="top" style="padding:14px 12px;border-right:1px solid #EDEDEB"><div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#8C8C8C">${l}</div><div style="font-size:24px;font-weight:bold;letter-spacing:-.5px;margin:8px 0 6px;color:#171717">${v}</div><div style="font-size:12px;color:${d.color}">${d.txt}</div></td>`
  const chRows = Object.entries(cur.ch).sort((a, b) => b[1].s - a[1].s || b[1].r - a[1].r).map(([k, v]) => { const own = OWNED.includes(k), pv = prev.ch[k]
    return `<tr><td style="padding:10px 0;border-top:1px solid #EDEDEB;font-weight:bold">${esc(CHN[k] || k)}</td><td align="right" style="padding:10px 0;border-top:1px solid #EDEDEB">${own ? '–' : money(v.s)}</td><td align="right" style="padding:10px 0;border-top:1px solid #EDEDEB">${money(v.r)}</td><td align="right" style="padding:10px 0;border-top:1px solid #EDEDEB">${own ? '–' : v.s ? (v.r / v.s).toFixed(2) + 'x' : '–'}</td><td align="right" style="padding:10px 0;border-top:1px solid #EDEDEB;color:${pv ? delta(v.r, pv.r).color : '#8C8C8C'}">${pv ? delta(v.r, pv.r).txt : '–'}</td></tr>` }).join('')
  const pace = sections.includes('pacing') && c.budget && cadence === 'monthly' ? `<tr><td style="padding:6px 28px 18px;font-size:14px;color:#3a3a3a">Budget: ${money(T.s)} spent of ${money(c.budget)} for the month (${Math.round(T.s / c.budget * 100)}%).</td></tr>` : ''
  const note = sections.includes('summary') && (r.note || '').trim() ? `<tr><td style="padding:6px 28px 20px"><div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#8C8C8C;margin-bottom:8px">From your Pace team</div><div style="font-size:15px;line-height:1.6;color:#171717;white-space:pre-line">${esc((r.note || '').trim())}</div></td></tr>` : ''
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#EDEDEB;font-family:Helvetica,Arial,sans-serif;color:#171717">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EDEDEB;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border-radius:20px">
<tr><td style="background:#171717;border-radius:20px 20px 0 0;padding:22px 28px;color:#EDEDEB"><table role="presentation" width="100%"><tr><td style="font-size:15px;font-weight:bold;letter-spacing:2px;color:#EDEDEB">PACE</td><td align="right" style="font-size:12px;color:#8C8C8C">${esc(label)}</td></tr></table></td></tr>
<tr><td style="padding:28px 28px 4px"><div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#EF4136">${esc(r.name || 'Performance report')}</div><div style="font-size:28px;font-weight:bold;letter-spacing:-.8px;margin-top:6px">${esc(c.name)}</div><div style="font-size:14px;color:#5E5E5E;margin-top:6px">How the ${word} went, compared with the ${word} before.</div></td></tr>
${cta}
${sections.includes('kpis') ? `<tr><td style="padding:18px 16px 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #EDEDEB;border-radius:14px"><tr>${T.s ? kpi('Ad spend', short(T.s), delta(T.s, PT.s)) : ''}${kpi('Revenue', short(T.r), delta(T.r, PT.r))}${T.s ? kpi('ROAS', T.roas.toFixed(2) + 'x', delta(T.roas, PT.roas)) + kpi('Cost per purchase', money(T.cpa), delta(T.cpa, PT.cpa, true)) : kpi('Orders', Math.round(Object.values(cur.ch).reduce((a, v) => a + v.o, 0)).toLocaleString('en-US'), delta(Object.values(cur.ch).reduce((a, v) => a + v.o, 0), Object.values(prev.ch).reduce((a, v) => a + v.o, 0)))}</tr></table></td></tr>` : ''}
${sections.includes('channels') ? `<tr><td style="padding:14px 28px 14px"><div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#8C8C8C;margin-bottom:6px">By channel</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13.5px"><tr style="color:#8C8C8C;font-size:11px"><td>Channel</td><td align="right">Spend</td><td align="right">Revenue</td><td align="right">ROAS</td><td align="right">Revenue vs prior</td></tr>${chRows}</table></td></tr>` : ''}
${pace}${note}
<tr><td style="padding:16px 28px 26px;font-size:12px;line-height:1.5;color:#8C8C8C;border-top:1px solid #EDEDEB">Revenue is what each platform attributes to its ads, emails and texts. ROAS counts paid channels only.${lead?.name ? ` Questions? Reply to this email to reach ${esc(lead.name.split(' ')[0])}.` : ' Questions? Reply to this email.'}</td></tr>
</table></td></tr></table></body></html>`
  const text = [`${c.name} · ${r.name || 'Performance report'} · ${label}`, '',
    T.s ? `Ad spend ${money(T.s)} (${delta(T.s, PT.s).txt})` : '', `Revenue ${money(T.r)} (${delta(T.r, PT.r).txt})`, T.s ? `ROAS ${T.roas.toFixed(2)}x (${delta(T.roas, PT.roas).txt})` : '', T.s ? `Cost per purchase ${money(T.cpa)} (${delta(T.cpa, PT.cpa, true).txt})` : '', '',
    ...Object.entries(cur.ch).map(([k, v]) => `${CHN[k] || k}: ${OWNED.includes(k) ? '' : 'spend ' + money(v.s) + ', '}revenue ${money(v.r)}`),
    note ? '\n' + (r.note || '').trim() : '', deckUrl ? '\nThe full report: ' + deckUrl : '', '', 'Pace'].filter(x => x !== '').join('\n')
  const to = (Array.isArray(r.to) ? r.to : []).map(x => String(x).trim()).filter(x => EMAIL.test(x)).slice(0, 25)
  return { subject, html, text, to, replyTo: lead?.email && EMAIL.test(lead.email) ? lead.email : undefined, period: P, label, cadence, tz, report: r, view, deckUrl, via: Object.fromEntries(Object.entries(cur.ch).map(([k, v]) => [k, v.via])) }
}

/** Builds and emails one report, and records how it went on the report. A scheduled send also moves the date on. */
export async function sendReport(payload: Payload, id: string, opts: { scheduled?: boolean; by?: string; origin?: string } = {}) {
  const docs = await loadDocs(payload)
  const path = 'reports/' + id, at = new Date().toISOString()
  const note = async (entry: Json, move: boolean) => {
    const fresh = await loadDocs(payload), r = fresh.get(path)?.data as Report | undefined
    if (!r) return
    const next = { ...r, lastSent: entry, history: [entry, ...(Array.isArray(r.history) ? r.history : [])].slice(0, 12) } as Report
    if (move && isDate(r.next)) { const today = localNow(r.tz || 'UTC').date; let n = r.next; while (n <= today) n = advance(n, (CADENCES.includes(r.cadence as Cadence) ? r.cadence : 'weekly') as Cadence); next.next = n }
    await writeDoc(payload, fresh, path, next as Json)
  }
  try {
    if (!mailReady()) throw new Error('Email isn’t set up on the server (RESEND_API_KEY and HQ_MAIL_FROM).')
    const b = await buildReport(payload, docs, id, opts.scheduled ? (docs.get(path)?.data as Report)?.next : undefined, { deck: 'send', origin: opts.origin })
    if (!b.to.length) throw new Error('This report has no recipients. Add the client’s email in Edit.')
    const sent = await sendMail({ to: b.to, subject: b.subject, html: b.html, text: b.text, replyTo: b.replyTo })
    if (!sent.ok) throw new Error('The email service said: ' + sent.error)
    const entry = { at, ok: true, to: b.to, period: b.label, view: b.view, ...(b.deckUrl ? { deck: b.deckUrl } : {}), scheduled: !!opts.scheduled, by: opts.by || null }
    await note(entry, !!opts.scheduled)
    await notifyReport(payload, id, { ok: true, to: b.to }, !!opts.scheduled, opts.by).catch(e => console.error('[hq notify]', e))
    return { ...entry, ok: true as const }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    // A failed scheduled send keeps its date, so the next hourly run tries again.
    await note({ at, ok: false, error, scheduled: !!opts.scheduled, by: opts.by || null }, false)
    await notifyReport(payload, id, { ok: false, error }, !!opts.scheduled, opts.by).catch(x => console.error('[hq notify]', x))
    return { ok: false as const, at, error }
  }
}

/** Sends every report that's due: switched on, date reached, after 8am where its people are. Stops early to stay inside the function's time limit; what's left goes next hour. */
/** Deletes report links past their date. */
async function dropOldDecks(payload: Payload) {
  const res = await payload.find({ collection: 'hq-docs', where: { and: [{ col: { equals: 'secret' } }, { path: { like: 'deck/' } }] }, limit: 300, depth: 0, overrideAccess: true })
  for (const d of res.docs as unknown as { id: number | string; path: string; data?: { expires?: string } }[])
    if (d.path.startsWith('deck/') && !(Date.parse(String(d.data?.expires)) > Date.now())) await payload.delete({ collection: 'hq-docs', id: d.id, overrideAccess: true })
}

export async function runDue(payload: Payload, budgetMs = 14000, origin?: string) {
  const t0 = Date.now(), docs = await loadDocs(payload), done: { id: string; ok: boolean; error?: string }[] = []
  const due = [...docs].filter(([p, d]) => {
    if (!p.startsWith('reports/')) return false
    const r = d.data as Report, now = localNow(r.tz || 'UTC')
    if (!r.on || r.example || !isDate(r.next) || r.next > now.date || now.hour < SEND_HOUR) return false
    // One try an hour at most for a report that keeps failing.
    const last = r.lastSent as { at?: string; ok?: boolean } | undefined
    return !(last && !last.ok && Date.now() - Date.parse(String(last.at)) < 50 * 6e4)
  }).map(([p]) => p.slice(8))
  for (const id of due) {
    if (Date.now() - t0 > budgetMs) break
    const r = await sendReport(payload, id, { scheduled: true, origin })
    done.push({ id, ok: r.ok, ...(r.ok ? {} : { error: r.error }) })
  }
  if (Date.now() - t0 < budgetMs) await dropOldDecks(payload).catch(() => {})
  return { due: due.length, done }
}
