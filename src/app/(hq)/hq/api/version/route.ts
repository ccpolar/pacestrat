import { hqVersion } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/** The running release of the HQ app. Holds nothing private. */
export async function GET() {
  return new Response(JSON.stringify({ v: await hqVersion() }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}
