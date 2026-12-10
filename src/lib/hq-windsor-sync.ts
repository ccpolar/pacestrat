import type { Payload } from 'payload'

import { loadDocs, writeDoc } from './hq'
import { localNow } from './hq-reports'
import { notifyRoas } from './hq-notify'
import { key, rows, windsor, windsorFields, WindsorError, type Con } from './hq-windsor'

/* The hourly Windsor.ai sync (netlify/functions/hq-windsor.mts → /hq/api/windsor/run).
   It does the same pull as Sync now on the Integrations page (ACT.wSync in
   hq/app.js): the last 180 days, daily, for every client matched to a Windsor
   account, written to metrics/<client>. Keep the two in step. */

type Json = Record<string, unknown>
type Series = { s: number[]; r: number[]; o: number[] }

const WDAYS = 180
const WCH: Record<string, Con> = { meta: 'facebook', google: 'google_ads', pinterest: 'pinterest' }
const WNAME: Record<Con, string> = { facebook: 'Meta', google_ads: 'Google Ads', pinterest: 'Pinterest' }
const normId = (v: unknown) => String(v ?? '').toLowerCase().replace(/^act_/, '').replace(/[^a-z0-9]/g, '')
const wList = (v: unknown) => String(v || '').split(',').map(x => x.trim()).filter(Boolean)
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? v : [])
const dayMs = (d: string) => Date.parse(d + 'T00:00:00Z')
const addDays = (d: string, n: number) => new Date(dayMs(d) + n * 864e5).toISOString().slice(0, 10)
const zeros = () => Array(WDAYS).fill(0) as number[]

/** Windsor data within a time budget. Windsor answers big pulls with "pending" and keeps working;
    a pull that isn't ready in time is picked up (from Windsor's cache) on the next hourly run. */
async function pull(con: Con, params: Record<string, string>, until: number) {
  for (;;) {
    const left = until - Date.now()
    if (left < 2500) return null
    const b = await windsor('/' + con, params, Math.min(18000, left - 500))
    if ((b as { status?: string })?.status !== 'pending') return rows(b)
    if (until - Date.now() < 6000) return null
    await new Promise(r => setTimeout(r, 3500))
  }
}

export async function syncWindsor(payload: Payload, budgetMs = 20000) {
  const t0 = Date.now(), until = t0 + budgetMs
  if (!key()) return { skipped: 'WINDSOR_API_KEY is not set' }
  const docs = await loadDocs(payload)
  const wd = docs.get('integrations/windsor'), w = (wd?.data || {}) as Json
  const accounts = (w.accounts || {}) as Record<string, { id: string }[]>, { fields, changed: fieldsFixed } = windsorFields(w.fields)
  if (w.example || !Object.values(accounts).some(l => arr(l).length)) return { skipped: 'no Windsor accounts loaded' }

  const clients = [...docs].filter(([p, d]) => p.startsWith('clients/') && !(d.data as Json).example)
    .map(([p, d]) => ({ id: p.slice(8), ...(d.data as Json) }) as Json & { id: string; name?: string; accounts?: Record<string, string> })
  const end = addDays(localNow(String(w.tz || 'America/New_York')).date, -1), from = addDays(end, -(WDAYS - 1))
  const per: Record<string, Record<string, Series>> = {}, notes: string[] = [], waiting: string[] = [], errors: string[] = []
  let rowsIn = 0

  for (const [ch, con] of Object.entries(WCH)) {
    const known = new Set(arr<{ id: string }>(accounts[con]).map(x => normId(x.id)))
    const mapped = clients.filter(c => c.accounts?.[ch] && known.has(normId(c.accounts[ch])))
    if (!mapped.length) continue
    const f = fields[con] || {}, ids = [...new Set(mapped.map(c => String(c.accounts![ch]).trim()))].filter(x => x && !x.includes(','))
    // One pull per field pair (a field setting can list several); spend rides on the first.
    const os = wList(f.o), rs = wList(f.r), got: Json[] = []
    let late = false
    for (let g = 0; g < Math.max(1, os.length, rs.length); g++) {
      const fl = ['date', 'account_id', ...(g ? [] : ['spend']), os[g], rs[g]].filter(Boolean)
      if (fl.length <= 2) continue
      let r: Json[] | null
      try { r = await pull(con, { fields: fl.join(','), select_accounts: ids.join(','), date_from: from, date_to: end }, until) }
      catch (e) {
        if (e instanceof WindsorError && e.fatal) throw e
        errors.push(`${WNAME[con]}: ${(e as Error).message}`); r = null
      }
      if (!r) { late = true; break }
      r.forEach(x => x && typeof x === 'object' && got.push({ ...x, _o: os[g], _r: rs[g] }))
    }
    // Half a pull would write wrong numbers: leave this platform as it was until next hour.
    if (late) { waiting.push(WNAME[con]); continue }
    rowsIn += got.length
    if (!f.o || !f.r) notes.push(`${WNAME[con]}: ${!f.o ? 'purchases' : 'revenue'} field not set, so it shows as zero`)
    const byAcc: Record<string, Series> = {}
    for (const r of got) {
      const d = String(r.date || '').slice(0, 10)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue
      const i = Math.round((dayMs(d) - dayMs(from)) / 864e5)
      if (i < 0 || i >= WDAYS) continue
      const a = byAcc[normId(r.account_id)] ||= { s: zeros(), r: zeros(), o: zeros() }
      a.s[i] += +(r.spend as number) || 0
      a.r[i] += +((r._r && r[r._r as string]) as number) || 0
      a.o[i] += +((r._o && r[r._o as string]) as number) || 0
    }
    for (const c of mapped) {
      const a = byAcc[normId(c.accounts![ch])]
      ;(per[c.id] ||= {})[ch] = a ? { s: a.s.map(Math.round), r: a.r.map(Math.round), o: a.o.map(Math.round) } : { s: zeros(), r: zeros(), o: zeros() }
      if (!a) notes.push(`${c.name || c.id}: no ${WNAME[con]} rows came back`)
    }
  }

  const now = new Date().toISOString()
  for (const [cid, chans] of Object.entries(per)) {
    const old = docs.get('metrics/' + cid)?.data as Json | undefined, keep: Record<string, Series> = {}
    const real = old && !old.example
    if (real && typeof old.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(old.start)) {
      const off = Math.round((dayMs(from) - dayMs(old.start)) / 864e5)
      // Keep every channel this run didn't fetch (Klaviyo, or a platform still pending), moved onto the new dates.
      for (const [k, v] of Object.entries((old.ch || {}) as Record<string, Series>)) {
        if (chans[k]) continue
        const sh = (x: unknown) => Array.from({ length: WDAYS }, (_, i) => +arr<number>(x)[i + off] || 0)
        keep[k] = { s: sh(v?.s), r: sh(v?.r), o: sh(v?.o) }
      }
    }
    await writeDoc(payload, docs, 'metrics/' + cid, {
      start: from, days: WDAYS, ch: { ...keep, ...chans }, syncedAt: now,
      source: { ...(real ? (old.source as Json) || {} : {}), ...Object.fromEntries(Object.keys(chans).map(k => [k, 'windsor'])) },
    })
  }

  const n = Object.keys(per).length
  // New numbers: tell a client's people if it just dropped under the ROAS floor (or got back over it).
  let roas: unknown = null
  if (n) try { roas = await notifyRoas(payload) } catch (e) { console.error('[hq notify roas]', e) }
  await noteRun(payload, { at: now, ok: !waiting.length, clients: n, rows: rowsIn, ...(waiting.length ? { waiting } : {}), ...(errors.length ? { errors: errors.slice(0, 3) } : {}), notes: notes.slice(0, 6) },
    { ...(n ? { lastSync: now, lastResult: { ok: true, clients: n, rows: rowsIn, notes: notes.slice(0, 6), auto: true } } : {}), ...(fieldsFixed ? { fields } : {}) })
  return { clients: n, rows: rowsIn, waiting, errors, roas, ms: Date.now() - t0 }
}

/** Records the hourly run on integrations/windsor (lastAuto), re-read so a change made meanwhile isn't lost. */
export async function noteRun(payload: Payload, lastAuto: Json, extra: Json = {}) {
  const docs = await loadDocs(payload), cur = docs.get('integrations/windsor')?.data
  if (cur) await writeDoc(payload, docs, 'integrations/windsor', { ...cur, ...extra, lastAuto })
}

