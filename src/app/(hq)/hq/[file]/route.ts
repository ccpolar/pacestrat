import { headers } from 'next/headers'

import { hqSession } from '@/lib/hq'
import { hqFile, PRIVATE } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/** app.js, deck.js, platform.js and styles.css, for signed-in accounts only. */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params
  if (!['app.js', 'deck.js', 'platform.js', 'styles.css'].includes(file)) return new Response('Not found', { status: 404 })
  const { user } = await hqSession(await headers())
  if (!user) return new Response('Sign in at /hq/login', { status: 401, headers: PRIVATE })
  const f = (await hqFile(file))!
  return new Response(f.body, { headers: { 'Content-Type': f.type, ...PRIVATE } })
}
