import { headers } from 'next/headers'

import { hqFile, hqVersion, PRIVATE } from '@/lib/hq-files'
import { markSeen, portalSession } from '@/lib/hq-portal'

export const dynamic = 'force-dynamic'

const go = (to: string) => new Response(null, { status: 302, headers: { Location: to, ...PRIVATE } })

/** The client portal (see src/lib/hq-portal.ts). A client login gets its client's portal. A Pace HQ account
    may open /portal?as=<client id> to see exactly what that client sees, read only. Anyone else is sent on. */
export async function GET(req: Request) {
  const as = new URL(req.url).searchParams.get('as')
  const s = await portalSession(await headers(), as)
  if (!s.who) {
    if (s.why === 'signed_out') return go('/portal/login')
    if (s.why === 'team') return go(as ? '/hq#client-' + encodeURIComponent(as) : '/hq')
    // A client login whose client was removed, or whose link was taken away.
    return new Response(gone, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', ...PRIVATE } })
  }
  if (!s.who.preview && s.who.link) await markSeen(s.payload, s.user.id, s.who.link).catch(() => {})
  const file = (await hqFile('portal.html'))!, v = await hqVersion()
  const boot = { as: s.who.preview ? s.who.cid : '', preview: s.who.preview, id: String(s.user.id), name: s.user.name || '', email: s.user.email, v }
  const q = s.who.preview ? '&as=' + encodeURIComponent(s.who.cid) : ''
  const html = file.body
    // Their data starts loading straight away, alongside the page's files.
    .replace('<head>', `<head><script>window.PORTAL=${JSON.stringify(boot).replace(/</g, '\\u003c')};window.PORTAL_DB0=fetch('/portal/api/data?x=1${q}',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).catch(()=>null)</script>`)
    .replace(/(src|href)="\/portal\/(portal\.js|deck\.js|styles\.css)"/g, `$1="/portal/$2?v=${v}"`)
  return new Response(html, { headers: { 'Content-Type': file.type, ...PRIVATE, 'Referrer-Policy': 'same-origin' } })
}

const gone = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Pace client portal</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#171717;font:15px/1.5 "Helvetica Neue",Helvetica,Arial,sans-serif;padding:24px}main{max-width:400px;background:#EDEDEB;border-radius:24px;padding:32px 28px}h1{font-weight:500;font-size:26px;letter-spacing:-.03em;margin:0 0 8px}p{color:#5E5E5E;margin:0 0 18px}button{font:inherit;border:0;border-radius:999px;background:#171717;color:#EDEDEB;padding:12px 22px;cursor:pointer}</style></head>
<body><main><h1>This login isn't set up</h1><p>Your portal login isn't linked to a client any more. Ask your Pace team to send you a new link.</p><button onclick="fetch('/api/users/logout',{method:'POST',credentials:'same-origin'}).finally(()=>location.replace('/portal/login'))">Sign out</button></main></body></html>`
