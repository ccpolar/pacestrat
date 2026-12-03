import { hqFile, PRIVATE } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/** Where an invite link lands: they choose a password, then go straight into HQ. */
export async function GET() {
  const file = (await hqFile('welcome.html'))!
  return new Response(file.body, { headers: { 'Content-Type': file.type, ...PRIVATE, 'Referrer-Policy': 'no-referrer' } })
}
