import { headers } from 'next/headers'

import { hqSession } from '@/lib/hq'
import { PRIVATE } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/**
 * An HQ upload by id (what the app stores). Sends the browser on to Payload's
 * file URL, which checks the same login again before serving the bytes.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { payload, user } = await hqSession(await headers())
  if (!user) return new Response('Sign in at /hq/login', { status: 401, headers: PRIVATE })
  const doc = await payload.findByID({ collection: 'hq-files', id, depth: 0, overrideAccess: true, disableErrors: true })
  const filename = (doc as { filename?: string } | null)?.filename
  if (!filename) return new Response('Not found', { status: 404, headers: PRIVATE })
  return new Response(null, {
    status: 302,
    headers: { Location: `/api/hq-files/file/${encodeURIComponent(filename)}`, ...PRIVATE },
  })
}
