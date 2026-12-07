import { readFile } from 'fs/promises'
import path from 'path'

/* The HQ app's own files live in /hq at the repo root (not /public), so they
   are only served to signed-in accounts. next.config.mjs traces the folder
   into the deployed function. */
const TYPES: Record<string, string> = {
  'app.js': 'text/javascript; charset=utf-8',
  'platform.js': 'text/javascript; charset=utf-8',
  'deck.js': 'text/javascript; charset=utf-8',
  'report.html': 'text/html; charset=utf-8',
  'styles.css': 'text/css; charset=utf-8',
  'index.html': 'text/html; charset=utf-8',
  'login.html': 'text/html; charset=utf-8',
  'welcome.html': 'text/html; charset=utf-8',
  'consent.html': 'text/html; charset=utf-8',
  'data/live-export.json': 'application/json',
  'data/example-workspace.json': 'application/json',
}

export async function hqFile(name: string) {
  const type = TYPES[name]
  if (!type) return null
  const body = await readFile(path.join(process.cwd(), 'hq', name), 'utf8')
  return { body, type }
}

export const PRIVATE = { 'Cache-Control': 'private, no-cache', 'X-Robots-Tag': 'noindex' }

/* Which release of the HQ app this server is running: a fingerprint of its
   files. The open app compares it with the one it loaded, so a window left
   open across a deploy knows to offer a reload. Fixed per deploy, so it's
   worked out once. */
let version: Promise<string> | null = null
export function hqVersion() {
  version ??= (async () => {
    const { createHash } = await import('crypto')
    const h = createHash('sha256')
    for (const f of ['index.html', 'app.js', 'deck.js', 'platform.js', 'styles.css']) h.update((await hqFile(f))!.body)
    return h.digest('base64url').slice(0, 16)
  })()
  return version
}
