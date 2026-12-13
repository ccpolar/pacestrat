import { headers } from 'next/headers'

import { hqFile, hqVersion, PRIVATE } from '@/lib/hq-files'
import { portalSession } from '@/lib/hq-portal'

export const dynamic = 'force-dynamic'

/** The portal's script, and the HQ styles and helpers it shares, for anyone the portal lets in
    (a client login, or a Pace HQ account previewing). Pinned to this release by ?v=, like HQ's files. */
export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params
  if (!['portal.js', 'deck.js', 'styles.css'].includes(file)) return new Response('Not found', { status: 404 })
  const s = await portalSession(await headers())
  if (!s.who && s.why !== 'team') return new Response('Sign in at /portal/login', { status: 401, headers: PRIVATE })
  const f = (await hqFile(file))!
  const pinned = new URL(req.url).searchParams.get('v') === (await hqVersion())
  const cache = pinned ? { 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Robots-Tag': 'noindex' } : PRIVATE
  return new Response(f.body, { headers: { 'Content-Type': f.type, ...cache } })
}
