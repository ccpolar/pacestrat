/* Sign-in for Claude: lets a teammate add Pace HQ to their own Claude app
   (Settings → Connectors → Add custom connector) and use it on their own
   subscription. HQ is the OAuth 2.1 server for its MCP endpoint (/hq/mcp).

   Nothing here needs new tables:
   - client ids, authorization codes, access and refresh tokens are signed
     (HMAC with PAYLOAD_SECRET), so they can't be forged or edited;
   - each approved connection is one row in hq-docs at oauth/<id> (col "oauth"),
     which loadDocs never reads, so it never reaches the browser app. Deleting
     the row disconnects that Claude at its next request. */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto'
import type { Payload } from 'payload'

import { isHqUser } from './access'
import type { HqUser } from './hq'

const ACCESS_TTL = 60 * 60 // an hour; Claude refreshes on its own
const REFRESH_TTL = 90 * 24 * 60 * 60 // a connection unused for 90 days has to sign in again
const CODE_TTL = 5 * 60
const CONSENT_TTL = 15 * 60

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url')
const key = () => {
  const s = process.env.PAYLOAD_SECRET
  if (!s) throw new Error('PAYLOAD_SECRET is not set')
  return createHash('sha256').update('pace-hq-oauth:' + s).digest()
}
const now = () => Math.floor(Date.now() / 1000)
export const randomId = (bytes = 18) => randomBytes(bytes).toString('base64url')

type Signed = { t: string; exp?: number; [k: string]: unknown }

export function sign(body: Signed) {
  const p = b64(JSON.stringify(body))
  return p + '.' + b64(createHmac('sha256', key()).update(p).digest())
}

export function unsign<T extends Signed>(token: unknown, type: string): T | null {
  if (typeof token !== 'string' || token.length > 4096) return null
  const [p, s, extra] = token.split('.')
  if (!p || !s || extra !== undefined) return null
  const want = createHmac('sha256', key()).update(p).digest()
  const got = Buffer.from(s, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  let body: T
  try {
    body = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!body || body.t !== type) return null
  if (body.exp !== undefined && body.exp < now()) return null
  return body
}

/** The site this request came in on, e.g. https://www.pacestrat.com. Logins are per host, so everything stays on it. */
export function originOf(req: Request) {
  const u = new URL(req.url)
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || u.host).split(',')[0].trim()
  const proto = (req.headers.get('x-forwarded-proto') || u.protocol.replace(':', '')).split(',')[0].trim()
  return `${proto}://${host}`
}

export const resourceMetadataUrl = (origin: string) => origin + '/.well-known/oauth-protected-resource/hq/mcp'

/* Only Claude may receive codes: claude.ai / claude.com (the desktop and web
   apps) and loopback (Claude Code on the teammate's own machine). Anything
   else could be a look-alike collecting HQ access, so it's refused. */
export function redirectAllowed(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 500) return false
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  if (u.hash || u.username || u.password) return false
  if (u.protocol === 'https:') return /^(.+\.)?claude\.(ai|com)$/.test(u.hostname)
  if (u.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  return false
}

/* Dynamic client registration without storage: the client id is the signed registration. */
export type Client = { t: 'client'; r: string[]; n: string }
export const clientIdFor = (redirectUris: string[], name: string) => sign({ t: 'client', r: redirectUris, n: name })
export const readClient = (clientId: unknown) => unsign<Client>(clientId, 'client')

export const cleanName = (v: unknown) =>
  String(v || 'Claude').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60) || 'Claude'

/* The consent form carries the request it approves, signed and bound to who saw it. */
export type AuthRequest = {
  t: 'consent'
  u: string
  client_id: string
  redirect_uri: string
  state: string
  challenge: string
  exp: number
}
export const consentToken = (r: Omit<AuthRequest, 't' | 'exp'>) => sign({ t: 'consent', ...r, exp: now() + CONSENT_TTL })
export const readConsent = (v: unknown) => unsign<AuthRequest>(v, 'consent')

/* Authorization code. `j` becomes the connection id, which makes the code single-use. */
type Code = { t: 'code'; u: string; j: string; c: string; r: string; ch: string; n: string; exp: number }
export const issueCode = (c: Omit<Code, 't' | 'exp'>) => sign({ t: 'code', ...c, exp: now() + CODE_TTL })
export const readCode = (v: unknown) => unsign<Code>(v, 'code')
export const clientHash = (clientId: string) => createHash('sha256').update(clientId).digest('base64url').slice(0, 22)

export function pkceOk(verifier: unknown, challenge: string) {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false
  const h = createHash('sha256').update(verifier).digest('base64url')
  return h.length === challenge.length && timingSafeEqual(Buffer.from(h), Buffer.from(challenge))
}

/* ── Connections (one per approved Claude) ───────────────────────────── */
export type Grant = { uid: string; client: string; host: string; created: string; used: string; v: number }
const PATH = (id: string) => 'oauth/' + id

async function grantRow(payload: Payload, id: string) {
  if (!/^[\w-]{10,40}$/.test(id)) return null
  const r = await payload.find({ collection: 'hq-docs', where: { path: { equals: PATH(id) } }, limit: 1, depth: 0, overrideAccess: true })
  const d = r.docs[0] as unknown as { id: number | string; data: Grant } | undefined
  return d || null
}

export async function getGrant(payload: Payload, id: string) {
  return (await grantRow(payload, id))?.data ?? null
}

export async function createGrant(payload: Payload, id: string, g: Grant) {
  await payload.create({ collection: 'hq-docs', data: { path: PATH(id), col: 'oauth', data: g }, overrideAccess: true })
}

export async function updateGrant(payload: Payload, id: string, g: Grant) {
  const row = await grantRow(payload, id)
  if (row) await payload.update({ collection: 'hq-docs', id: row.id, data: { data: g }, overrideAccess: true })
}

export async function deleteGrant(payload: Payload, id: string) {
  const row = await grantRow(payload, id)
  if (row) await payload.delete({ collection: 'hq-docs', id: row.id, overrideAccess: true })
  return !!row
}

export async function listGrants(payload: Payload) {
  const r = await payload.find({ collection: 'hq-docs', where: { col: { equals: 'oauth' } }, pagination: false, depth: 0, overrideAccess: true })
  return (r.docs as unknown as { path: string; data: Grant }[]).map(d => ({ id: d.path.slice(6), ...d.data }))
}

/* ── Tokens ──────────────────────────────────────────────────────────── */
type Access = { t: 'access'; u: string; g: string; exp: number }
type Refresh = { t: 'refresh'; u: string; g: string; v: number; exp: number }

export function issueTokens(uid: string, grantId: string, v: number) {
  return {
    access_token: sign({ t: 'access', u: uid, g: grantId, exp: now() + ACCESS_TTL }),
    token_type: 'Bearer',
    expires_in: ACCESS_TTL,
    refresh_token: sign({ t: 'refresh', u: uid, g: grantId, v, exp: now() + REFRESH_TTL }),
    scope: 'hq',
  }
}
export const readRefresh = (v: unknown) => unsign<Refresh>(v, 'refresh')

/** Who a bearer token speaks for, if the token is good, its connection still exists and the login still does. */
export async function bearerUser(payload: Payload, authorization: string | null) {
  const m = /^Bearer\s+(\S+)$/i.exec(authorization || '')
  const tok = m && unsign<Access>(m[1], 'access')
  if (!tok) return null
  const grant = await getGrant(payload, tok.g)
  if (!grant || grant.uid !== tok.u) return null
  return { user: await hqUserById(payload, tok.u), grantId: tok.g, grant }
}

export async function hqUserById(payload: Payload, id: string): Promise<HqUser | null> {
  const u = await payload.findByID({ collection: 'users', id, depth: 0, overrideAccess: true, disableErrors: true }).catch(() => null)
  const user = u ? ({ ...(u as object), collection: 'users' } as unknown as HqUser) : null
  return user && isHqUser(user as never) ? user : null
}

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
}

export const oauthJson = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Pragma: 'no-cache', ...CORS, ...extra },
  })

export const oauthError = (error: string, description: string, status = 400) =>
  oauthJson({ error, error_description: description }, status)
