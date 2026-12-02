import { headers } from 'next/headers'

import { claudeBlock, hqSession, loadDocs, type HqUser } from '@/lib/hq'
import { hqFile } from '@/lib/hq-files'
import { clientHash, consentToken, issueCode, originOf, randomId, readClient, readConsent, redirectAllowed } from '@/lib/hq-oauth'

export const dynamic = 'force-dynamic'

/* The page a teammate sees when they add Pace HQ to Claude: sign in if needed,
   then approve. Approving sends Claude a one-time code it trades for tokens at
   /hq/oauth/token. */

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  // Nobody can frame this page to trick a click on Allow.
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  // Not no-referrer: with that, browsers send "Origin: null" on the Allow
  // post and it can't be told apart from another site. same-origin still
  // keeps the address from leaking to Claude on the way back.
  'Referrer-Policy': 'same-origin',
}

async function page(title: string, body: string, status = 200) {
  const tpl = (await hqFile('consent.html'))!.body
  return new Response(tpl.replace('<!--TITLE-->', esc(title)).replace('<!--BODY-->', body), { status, headers: PAGE_HEADERS })
}

const problem = (title: string, text: string, status = 400) =>
  page(title, `<div class="card"><h1>${esc(title)}</h1><p class="lead" style="margin:0">${esc(text)}</p></div>`, status)

/** Back to Claude with ?code=… or ?error=… */
function back(redirectUri: string, params: Record<string, string>, origin: string) {
  const u = new URL(redirectUri)
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v)
  u.searchParams.set('iss', origin)
  return new Response(null, { status: 303, headers: { Location: u.toString(), 'Cache-Control': 'no-store' } })
}

const displayName = (u: HqUser) => u.name || u.email

export async function GET(req: Request) {
  const url = new URL(req.url)
  const q = url.searchParams
  const origin = originOf(req)
  const client = readClient(q.get('client_id'))
  if (!client) return problem('Unknown app', 'This sign-in link is not from a Claude app that registered with Pace HQ. Remove the connector in Claude and add it again.')
  const redirectUri = q.get('redirect_uri') || (client.r.length === 1 ? client.r[0] : '')
  if (!client.r.includes(redirectUri) || !redirectAllowed(redirectUri))
    return problem('Unknown return address', 'Claude asked to be sent back somewhere it did not register. Remove the connector in Claude and add it again.')

  // From here on the return address is trusted, so errors go back to Claude.
  const state = q.get('state') || ''
  if (q.get('response_type') !== 'code') return back(redirectUri, { error: 'unsupported_response_type', state }, origin)
  const challenge = q.get('code_challenge') || ''
  if (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge))
    return back(redirectUri, { error: 'invalid_request', error_description: 'PKCE with S256 is required.', state }, origin)

  const { payload, user } = await hqSession(await headers())
  if (!user) {
    // Relative, so it stays on this host (the login cookie is per host).
    const next = url.pathname + url.search
    return new Response(null, { status: 302, headers: { Location: '/hq/login?next=' + encodeURIComponent(next), 'Cache-Control': 'no-store' } })
  }
  const why = claudeBlock(user, await loadDocs(payload))
  if (why) return problem("Claude can't connect yet", why, 403)

  const token = consentToken({ u: String(user.id), client_id: q.get('client_id')!, redirect_uri: redirectUri, state, challenge })
  const host = new URL(redirectUri).host
  return page(
    'Connect Claude',
    `<form class="card" method="post" action="/hq/oauth/authorize">
    <h1>Connect Claude</h1>
    <p class="lead">${esc(client.n)} wants to use Pace HQ as you.</p>
    <div class="who">${esc(displayName(user))}<small>${esc(user.email)}</small></div>
    <ul class="can">
      <li>Read the clients, assignments, team and reports you can see in HQ</li>
      <li>Add and update assignments, client notes and links, the same as you can</li>
      <li>Nothing your role can't do, and nothing in the site admin</li>
    </ul>
    <input type="hidden" name="consent" value="${esc(token)}">
    <div class="acts"><button class="no" name="decision" value="deny">Cancel</button><button name="decision" value="allow" autofocus>Allow</button></div>
  </form>
  <p class="foot">You'll go back to ${esc(host)}. Disconnect any time in Pace HQ under Settings → Claude, or remove the connector in Claude.</p>`,
  )
}

export async function POST(req: Request) {
  const origin = originOf(req)
  // A form on another site can't approve on someone's behalf.
  const from = req.headers.get('origin')
  if (from && from !== 'null' && from !== origin) {
    console.warn('[hq oauth] approval refused: origin', from, 'expected', origin)
    return problem('Not allowed', 'That approval came from another site.', 403)
  }
  // Sec-Fetch-Site is set by the browser itself and can't be faked by a page.
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') return problem('Not allowed', 'That approval came from another site.', 403)

  const form = await req.formData().catch(() => null)
  const c = readConsent(form?.get('consent'))
  if (!c) return problem('This page expired', 'Go back to Claude and connect again.')
  const client = readClient(c.client_id)
  if (!client || !client.r.includes(c.redirect_uri)) return problem('Unknown app', 'Go back to Claude and connect again.')

  const { payload, user } = await hqSession(await headers())
  if (!user || String(user.id) !== c.u) return problem('Signed in as someone else', 'Go back to Claude and connect again.', 403)
  if (form?.get('decision') !== 'allow') return back(c.redirect_uri, { error: 'access_denied', state: c.state }, origin)
  const why = claudeBlock(user, await loadDocs(payload))
  if (why) return problem("Claude can't connect yet", why, 403)

  const code = issueCode({ u: c.u, j: randomId(), c: clientHash(c.client_id), r: c.redirect_uri, ch: c.challenge, n: client.n })
  return back(c.redirect_uri, { code, state: c.state }, origin)
}
