import { headers } from 'next/headers'

import { hqSession, isOwner } from '@/lib/hq'
import { hqFile, PRIVATE } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/** The starter data files (live export, example workspace). Owner only: they're for loading in. */
export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params
  const { user } = await hqSession(await headers())
  if (!user || !isOwner(user)) return new Response('Not allowed', { status: 403, headers: PRIVATE })
  const f = await hqFile('data/' + file)
  if (!f) return new Response('Not found', { status: 404 })
  return new Response(f.body, { headers: { 'Content-Type': f.type, ...PRIVATE } })
}
