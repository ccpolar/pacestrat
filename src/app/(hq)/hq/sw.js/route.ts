export const dynamic = 'force-static'

/* The Pace HQ app's service worker. It caches nothing: every page and every
   piece of workspace data still comes from the server, so nobody ever sees
   stale or someone else's data. It shows a friendly screen when the
   desktop app is opened without a connection, shows push notifications
   (src/lib/hq-push.ts), and opens HQ when one is clicked. */
const SW = `
const OFFLINE = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · Pace HQ</title><style>body{margin:0;height:100vh;display:grid;place-items:center;background:#171717;color:#EDEDEB;font:15px/1.5 "Helvetica Neue",Helvetica,Arial,sans-serif;text-align:center;padding:24px}h1{font-weight:500;font-size:26px;letter-spacing:-.03em;margin:0 0 6px}p{color:#8C8C8C;margin:0 0 22px}button{font:500 14px/1 inherit;padding:13px 22px;border-radius:999px;border:0;background:#EDEDEB;color:#171717;cursor:pointer}</style></head><body><div><h1>You\\'re offline</h1><p>Pace HQ needs a connection. It will pick up where you left off.</p><button onclick="location.reload()">Try again</button></div><script>addEventListener("online",()=>location.reload())</script></body></html>';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
// A push notification from Pace HQ (src/lib/hq-push.ts): show it, even with the app closed.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Pace HQ', { body: d.body || '', tag: d.tag, data: { href: d.href || '' }, icon: '/hq-app/icon-192.png', badge: '/hq-app/icon-192.png' }));
});
// A Pace HQ notification shown on the desktop: clicking it brings the app forward, on that page.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const href = (e.notification.data && e.notification.data.href) || '';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const w = list.find(c => new URL(c.url).pathname.startsWith('/hq'));
    if (w) { w.postMessage({ hqGo: href }); return w.focus(); }
    return self.clients.openWindow('/hq/' + href);
  }));
});
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
`

export function GET() {
  return new Response(SW, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/hq' } })
}
