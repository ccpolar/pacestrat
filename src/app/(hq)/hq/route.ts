import { headers } from 'next/headers'

import { isClientUser } from '@/lib/access'
import { hqSession, isOwner } from '@/lib/hq'
import { hqFile, hqVersion, PRIVATE } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/** Pace HQ. Signed in: the app shell, with who you are written in. Otherwise: the login page. */
export async function GET() {
  const h = await headers()
  const { payload, user } = await hqSession(h)
  // A client portal login signing in here goes to its portal.
  if (!user && isClientUser((await payload.auth({ headers: h })).user as never)) return new Response(null, { status: 302, headers: { Location: '/portal', ...PRIVATE } })
  // Relative, so it stays on whichever host they came in on (the login cookie is per host).
  if (!user) return new Response(null, { status: 302, headers: { Location: '/hq/login', ...PRIVATE } })

  const me = { id: String(user.id), email: user.email, name: user.name || '', isOwner: isOwner(user) }
  const file = (await hqFile('index.html'))!
  // JSON inside a <script>: escape "<" so no value can close the tag.
  // PACE_V: the release this page was built from, so an open window can tell when a newer one is deployed.
  const boot = `<script>window.PACE_ME=${JSON.stringify(me).replace(/</g, '\\u003c')};window.PACE_V=${JSON.stringify(await hqVersion())}</script>`
  const v = await hqVersion()
  // The workspace starts loading straight away, alongside the app's files (platform.js picks it up).
  const early = `<script>window.PACE_DB0=fetch('/hq/api/db',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).catch(()=>null)</script>`
  // The app's files carry this release's fingerprint, so the browser keeps them until the next deploy
  // instead of downloading all four on every visit ([file]/route.ts).
  const html = file.body
    .replace('<head>', '<head>' + early)
    .replace('<!--PACE_ME-->', boot)
    .replace(/(src|href)="\/hq\/(app\.js|deck\.js|platform\.js|styles\.css)"/g, `$1="/hq/$2?v=${v}"`)
  return new Response(html, { headers: { 'Content-Type': file.type, ...PRIVATE } })
}
