import { PRIVATE, portalAuthPage } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/** The client portal's sign-in page: HQ's, worded for clients. It posts to Payload's /api/users/login. */
export async function GET() {
  const f = await portalAuthPage('login.html')
  return new Response(f.body, { headers: { 'Content-Type': f.type, ...PRIVATE } })
}
