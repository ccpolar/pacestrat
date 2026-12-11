import { headers } from 'next/headers'

import { hasPerm, hqSession, json, loadDocs } from '@/lib/hq'

export const dynamic = 'force-dynamic'
export const maxDuration = 20

/* A Meta creative's picture, fetched for the top creatives PDF. Facebook's image
   servers don't allow pages to read their pictures, and a PDF slide can only use
   pictures it can read, so the server fetches them. Only Facebook's own image hosts
   (fbcdn.net) over https, no redirects, at most 12 MB, for people who can see performance. */
const HOST = /(^|\.)fbcdn\.net$/i
const MAX = 12 * 1024 * 1024

export async function GET(req: Request) {
  const { payload, user } = await hqSession(await headers())
  if (!user) return json({ code: 'unauthenticated' }, 401)
  if (!hasPerm(user, await loadDocs(payload), 'perf')) return json({ code: 'blocked_by_policy' }, 403)
  let u: URL
  try {
    u = new URL(new URL(req.url).searchParams.get('u') || '')
  } catch {
    return json({ code: 'invalid_argument', message: 'bad url' }, 400)
  }
  if (u.protocol !== 'https:' || !HOST.test(u.hostname) || u.port || u.username || u.password) return json({ code: 'invalid_argument', message: 'Only Facebook image links.' }, 400)
  try {
    const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(15000) })
    const type = r.headers.get('content-type') || ''
    if (!r.ok || !/^image\/(jpeg|png|webp|gif)/i.test(type)) return json({ code: 'not_found', message: 'That picture is no longer available.' }, 404)
    if (+(r.headers.get('content-length') || 0) > MAX) return json({ code: 'too_large' }, 413)
    const body = await r.arrayBuffer()
    if (body.byteLength > MAX) return json({ code: 'too_large' }, 413)
    return new Response(body, { headers: { 'Content-Type': type.split(';')[0], 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } })
  } catch {
    return json({ code: 'fetch_failed', message: 'Couldn’t reach Facebook for that picture.' }, 502)
  }
}
