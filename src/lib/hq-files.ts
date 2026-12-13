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
  'portal.html': 'text/html; charset=utf-8',
  'portal.js': 'text/javascript; charset=utf-8',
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
    for (const f of ['index.html', 'app.js', 'deck.js', 'platform.js', 'styles.css', 'portal.html', 'portal.js']) h.update((await hqFile(f))!.body)
    return h.digest('base64url').slice(0, 16)
  })()
  return version
}

/** The sign-in and welcome pages, worded for the client portal (/portal/login, /portal/welcome). */
export async function portalAuthPage(name: 'login.html' | 'welcome.html') {
  const f = (await hqFile(name))!
  const body = f.body
    .replace(/<link rel="manifest"[^>]*>\n?/, '')
    .replace('<head>', '<head><script>window.PACE_PORTAL=1</script>')
    .replace(/<title>([^<]*)Pace HQ<\/title>/, '<title>$1Pace client portal</title>')
    .replace('<meta name="apple-mobile-web-app-title" content="Pace HQ">', '<meta name="apple-mobile-web-app-title" content="Pace">')
    .replace('</svg><span>HQ</span>', '</svg><span>Client portal</span>')
    .replace('<p class="lead">The Pace team workspace.</p>', '<p class="lead">Your results, top ads and to-dos with Pace.</p>')
    .replace("Forgot your password, or don't have a login yet? Ask whoever runs Pace HQ to set one up for you.", 'Forgot your password, or need a login? Ask your Pace team to send you a link.')
    .replace('<h1 id="h">Welcome to Pace HQ</h1>', '<h1 id="h">Welcome to your client portal</h1>')
    .replace('Ask whoever runs Pace HQ to send you a new one.', 'Ask your Pace team to send you a new one.')
    .replace('href="/hq/login"', 'href="/portal/login"')
  return { body, type: f.type }
}
