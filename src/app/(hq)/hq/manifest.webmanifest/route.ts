export const dynamic = 'force-static'

/* Makes Pace HQ installable as a desktop app (Chrome and Edge: Install in the
   address bar or menu; Safari: File, Add to Dock). It opens /hq in its own
   window. Public: nothing in it is private. */
const manifest = {
  id: '/hq',
  name: 'Pace HQ',
  short_name: 'Pace HQ',
  description: 'The Pace team workspace: clients, assignments, the Kill List and reports.',
  start_url: '/hq',
  scope: '/hq',
  display: 'standalone',
  display_override: ['standalone'],
  background_color: '#171717',
  theme_color: '#171717',
  categories: ['business', 'productivity'],
  icons: [
    { src: '/hq-app/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/hq-app/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/hq-app/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
  shortcuts: [
    { name: 'Kill List', url: '/hq#kill', icons: [{ src: '/hq-app/shortcut-96.png', sizes: '96x96' }] },
    { name: 'Board', url: '/hq#board', icons: [{ src: '/hq-app/shortcut-96.png', sizes: '96x96' }] },
    { name: 'Calendar', url: '/hq#calendar', icons: [{ src: '/hq-app/shortcut-96.png', sizes: '96x96' }] },
    { name: 'Clients', url: '/hq#clients', icons: [{ src: '/hq-app/shortcut-96.png', sizes: '96x96' }] },
  ],
}

export function GET() {
  return new Response(JSON.stringify(manifest), { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' } })
}
