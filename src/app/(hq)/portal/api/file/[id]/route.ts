import { headers } from 'next/headers'

import { PRIVATE } from '@/lib/hq-files'
import { portalSession } from '@/lib/hq-portal'

export const dynamic = 'force-dynamic'

/** One of the client's uploaded assets, by its id: only one on their own client's Assets list. Sends the browser on
    to Payload's file URL, which checks again (hq-files read access lets a client login open only those files). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const s = await portalSession(await headers(), new URL(req.url).searchParams.get('as'))
  if (!s.who) return new Response('Sign in at /portal/login', { status: 401, headers: PRIVATE })
  const list = s.docs.get('clients/' + s.who.cid)?.data.assets
  if (!(Array.isArray(list) ? list : []).some(a => a && String((a as { assetId?: unknown }).assetId) === id)) return new Response('Not found', { status: 404, headers: PRIVATE })
  const doc = await s.payload.findByID({ collection: 'hq-files', id, depth: 0, overrideAccess: true, disableErrors: true })
  const filename = (doc as { filename?: string } | null)?.filename
  if (!filename) return new Response('Not found', { status: 404, headers: PRIVATE })
  return new Response(null, { status: 302, headers: { Location: `/api/hq-files/file/${encodeURIComponent(filename)}`, ...PRIVATE } })
}
