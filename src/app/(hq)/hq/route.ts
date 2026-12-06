import { headers } from 'next/headers'

import { hqSession, isOwner } from '@/lib/hq'
import { hqFile, hqVersion, PRIVATE } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/** Pace HQ. Signed in: the app shell, with who you are written in. Otherwise: the login page. */
export async function GET() {
  const { user } = await hqSession(await headers())
  // Relative, so it stays on whichever host they came in on (the login cookie is per host).
  if (!user) return new Response(null, { status: 302, headers: { Location: '/hq/login', ...PRIVATE } })

  const me = { id: String(user.id), email: user.email, name: user.name || '', isOwner: isOwner(user) }
  const file = (await hqFile('index.html'))!
  // JSON inside a <script>: escape "<" so no value can close the tag.
  // PACE_V: the release this page was built from, so an open window can tell when a newer one is deployed.
  const boot = `<script>window.PACE_ME=${JSON.stringify(me).replace(/</g, '\\u003c')};window.PACE_V=${JSON.stringify(await hqVersion())}</script>`
  const html = file.body.replace('<!--PACE_ME-->', boot)
  return new Response(html, { headers: { 'Content-Type': file.type, ...PRIVATE } })
}
