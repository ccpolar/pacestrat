import { PRIVATE, portalAuthPage } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/** Where a client's invite link lands: they choose a password, then go straight into their portal. */
export async function GET() {
  const f = await portalAuthPage('welcome.html')
  return new Response(f.body, { headers: { 'Content-Type': f.type, ...PRIVATE, 'Referrer-Policy': 'no-referrer' } })
}
