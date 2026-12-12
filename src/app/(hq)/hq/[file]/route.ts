import { headers } from 'next/headers'

import { hqSession } from '@/lib/hq'
import { hqFile, hqVersion, PRIVATE } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/** app.js, deck.js, platform.js and styles.css, for signed-in accounts only.
    Asked for with this release's fingerprint (?v=, as the HQ page writes it), the browser may keep
    the file until the next deploy changes the fingerprint: private, so only this browser keeps it. */
export async function GET(req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params
  if (!['app.js', 'deck.js', 'platform.js', 'styles.css'].includes(file)) return new Response('Not found', { status: 404 })
  const { user } = await hqSession(await headers())
  if (!user) return new Response('Sign in at /hq/login', { status: 401, headers: PRIVATE })
  const f = (await hqFile(file))!
  const pinned = new URL(req.url).searchParams.get('v') === (await hqVersion())
  const cache = pinned ? { 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Robots-Tag': 'noindex' } : PRIVATE
  return new Response(f.body, { headers: { 'Content-Type': f.type, ...cache } })
}
