import config from '@payload-config'
import { getPayload } from 'payload'

import { claudeBlock, loadDocs } from '@/lib/hq'
import {
  CORS,
  clientHash,
  createGrant,
  deleteGrant,
  getGrant,
  hqUserById,
  issueTokens,
  oauthError,
  oauthJson,
  pkceOk,
  readCode,
  readRefresh,
  updateGrant,
} from '@/lib/hq-oauth'

export const dynamic = 'force-dynamic'

/* Claude trades the one-time code for tokens here, then refreshes them hourly.
   Every exchange re-checks that the login still exists and may use Claude. */

async function params(req: Request) {
  const type = req.headers.get('content-type') || ''
  if (type.includes('application/json')) {
    const b = await req.json().catch(() => ({}))
    return (k: string) => (typeof b?.[k] === 'string' ? (b[k] as string) : '')
  }
  const f = await req.formData().catch(() => null)
  return (k: string) => {
    const v = f?.get(k)
    return typeof v === 'string' ? v : ''
  }
}

export async function POST(req: Request) {
  const p = await params(req)
  const payload = await getPayload({ config })
  const nowIso = new Date().toISOString()

  if (p('grant_type') === 'authorization_code') {
    const c = readCode(p('code'))
    if (!c || clientHash(p('client_id')) !== c.c || p('redirect_uri') !== c.r) return oauthError('invalid_grant', 'That code is not valid.')
    if (!pkceOk(p('code_verifier'), c.ch)) return oauthError('invalid_grant', 'The code verifier does not match.')
    // A code works once. Seeing it again means it leaked: drop what it made.
    if (await getGrant(payload, c.j)) {
      await deleteGrant(payload, c.j)
      return oauthError('invalid_grant', 'That code was already used.')
    }
    const user = await hqUserById(payload, c.u)
    if (!user || claudeBlock(user, await loadDocs(payload))) return oauthError('invalid_grant', 'This login can no longer connect Claude.')
    await createGrant(payload, c.j, { uid: c.u, client: c.n, host: new URL(c.r).host, created: nowIso, used: nowIso, v: 1 })
    return oauthJson(issueTokens(c.u, c.j, 1))
  }

  if (p('grant_type') === 'refresh_token') {
    const r = readRefresh(p('refresh_token'))
    const g = r && (await getGrant(payload, r.g))
    if (!r || !g || g.uid !== r.u) return oauthError('invalid_grant', 'This connection was removed. Connect Claude again.')
    // Each refresh token works once; the newest one is the only good one.
    if (g.v !== r.v) return oauthError('invalid_grant', 'That refresh token was already used.')
    const user = await hqUserById(payload, r.u)
    if (!user) {
      await deleteGrant(payload, r.g)
      return oauthError('invalid_grant', 'This login no longer exists.')
    }
    if (claudeBlock(user, await loadDocs(payload))) return oauthError('invalid_grant', 'This login can no longer connect Claude.')
    await updateGrant(payload, r.g, { ...g, v: g.v + 1, used: nowIso })
    return oauthJson(issueTokens(r.u, r.g, g.v + 1))
  }

  return oauthError('unsupported_grant_type', 'Use authorization_code or refresh_token.')
}

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS })
