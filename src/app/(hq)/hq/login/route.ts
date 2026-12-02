import { hqFile, PRIVATE } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/** The sign-in page. It posts to Payload's /api/users/login, which sets the session cookie. */
export async function GET() {
  const file = (await hqFile('login.html'))!
  return new Response(file.body, { headers: { 'Content-Type': file.type, ...PRIVATE } })
}
