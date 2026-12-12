/*
 * Pace HQ platform layer: the pacestrat.com backend.
 *
 * app.js never talks to a server directly. It asks for five services through
 * window.claude.use(name), the interface it had as a Claude artifact:
 *
 *   db      documents at "collection/id" paths, with live updates (onSnapshot)
 *   user    who is signed in, account names, logins for teammates
 *   assets  file uploads for client assets and profile photos
 *   mcp     Windsor.ai through /hq/api/windsor (null until WINDSOR_API_KEY is set on the server)
 *   sample  Claude (not connected yet: null, so the app hides it)
 *
 * Everything goes to the site's own server (Next.js + Payload):
 *   /hq/api/db      read all / write one / delete one, role checked on the server
 *   /hq/api/users   account names and search
 *   /hq/api/invite  create a teammate login with a temporary password (owner)
 *   /api/hq-files   uploads (Payload), opened through /hq/api/file/<id>
 *   /api/users/...  Payload's own login, logout and password change
 *
 * Other people's changes arrive by polling every few seconds while the tab is
 * visible. Console helpers for the owner: paceDev.loadExample(),
 * paceDev.loadLive(), paceDev.dump().
 */
(() => {
  'use strict';
  const ME = window.PACE_ME || { id: null, email: null, name: '', isOwner: false };
  const POLL_MS = 5000;
  const toLogin = () => { location.href = '/hq/login'; };

  async function api(url, opts = {}) {
    const res = await fetch(url, { credentials: 'same-origin', ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    if (res.status === 401) { toLogin(); throw { code: 'unauthenticated' }; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw { code: body.code || (res.status === 403 ? 'invalid_argument' : res.status === 413 ? 'quota_exceeded' : 'unavailable'), message: body.message || res.statusText };
    return body;
  }

  /* ── db: one shared copy of the workspace, refreshed by polling ── */
  let docs = null, rev = '', writing = 0, writeSeq = 0, timer = 0, failed = null;
  const subs = new Set();
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const inCol = (col, path) => path.startsWith(col + '/') && !path.slice(col.length + 1).includes('/');
  const snapDoc = (id, v) => ({ id, exists: v !== undefined, data: () => clone(v), metadata: { fromCache: false, hasPendingWrites: false } });
  const colKey = col => JSON.stringify(Object.keys(docs).filter(p => inCol(col, p)).sort().map(p => [p, docs[p]]));
  const lastSent = new Map();
  function emit(col, force) {
    if (!docs) return;
    const key = colKey(col);
    subs.forEach(s => {
      if (s.col !== col || (!force && lastSent.get(s) === key)) return;
      lastSent.set(s, key);
      const list = Object.keys(docs).filter(p => inCol(col, p)).sort().map(p => snapDoc(p.slice(col.length + 1), docs[p]));
      s.fn({ docs: list, size: list.length, empty: !list.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } });
    });
  }
  const emitAll = () => new Set([...subs].map(s => s.col)).forEach(c => emit(c));

  async function poll() {
    clearTimeout(timer);
    const seq = writeSeq;
    try {
      // First load: the page already asked for the workspace while the app's files were loading.
      const early = !docs && window.PACE_DB0; window.PACE_DB0 = null;
      const r = (early && await early) || await api('/hq/api/db?rev=' + encodeURIComponent(rev));
      failed = null;
      // A write went out while this was in flight: its answer may predate it. Ask again.
      if (writing || seq !== writeSeq) return schedule(800);
      if (!r.same) { const first = !docs; docs = r.docs || {}; rev = r.rev; first ? subs.forEach(s => emit(s.col, true)) : emitAll(); if (first) firstRun(); }
    } catch (e) {
      if (!docs) { failed = e; subs.forEach(s => s.err && s.err(e)); }
    }
    schedule();
  }
  // Hidden: no polling. Notifications reach a hidden or closed app by push (src/lib/hq-push.ts).
  const schedule = (ms = POLL_MS) => { clearTimeout(timer); if (!document.hidden) timer = setTimeout(poll, ms); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); else clearTimeout(timer); });
  window.addEventListener('focus', () => { if (docs) poll(); });

  async function write(path, data) {
    writing++; writeSeq++;
    const had = docs && path in docs, old = docs && docs[path];
    if (docs) { if (data === null) delete docs[path]; else docs[path] = clone(data); }
    try {
      if (data === null) await api('/hq/api/db?path=' + encodeURIComponent(path), { method: 'DELETE' });
      else await api('/hq/api/db', { method: 'PUT', body: JSON.stringify({ path, data }) });
    } catch (e) {
      // Not saved: put back what was there, so the screen matches the server.
      if (docs) { if (had) docs[path] = old; else delete docs[path]; emit(path.split('/')[0], true); }
      throw e;
    } finally { writing--; writeSeq++; }
  }
  const colOf = path => path.split('/').slice(0, -1).join('/');
  const docRef = path => ({
    id: path.split('/').pop(), path,
    get: async () => snapDoc(path.split('/').pop(), docs ? docs[path] : undefined),
    set: data => write(path, clone(data)),
    update: async data => { if (!docs || !docs[path]) throw { code: 'invalid_argument', message: 'document does not exist' }; return write(path, { ...clone(docs[path]), ...clone(data) }); },
    delete: () => write(path, null),
  });
  const newId = () => Math.random().toString(36).slice(2, 12);
  const db = Object.freeze({
    doc: docRef,
    collection: col => ({
      path: col,
      doc: id => docRef(col + '/' + (id || newId())),
      add: async data => { const r = docRef(col + '/' + newId()); await r.set(data); return r; },
      onSnapshot: (fn, err) => {
        const s = { col, fn, err }; subs.add(s);
        setTimeout(() => { if (docs) emit(col, true); else if (failed && err) err(failed); }, 0);
        return () => { subs.delete(s); lastSent.delete(s); };
      },
    }),
  });
  poll();

  /* ── user ── */
  const user = Object.freeze({
    isOwner: async () => ME.isOwner,
    canEdit: async () => true,
    can: async () => true,
    id: async () => ME.id,
    me: async () => ({ id: ME.id, name: ME.name, email: ME.email, avatarUrl: '', color: '#888', isOwner: ME.isOwner, canEdit: true }),
    profiles: async ids => { const list = [].concat(ids).filter(Boolean); return list.length ? api('/hq/api/users?ids=' + encodeURIComponent(list.join(','))).catch(() => ({})) : {}; },
    search: async q => api('/hq/api/users?q=' + encodeURIComponent(q || '')).catch(() => []),
    /* Pace HQ on pacestrat.com: logins are made here, not by a share link. invite() emails a one-time link where they choose a password ({ sent }), or returns it ({ sent: false, link }) when email is not set up. */
    inviteStatus: async email => api('/hq/api/invite?email=' + encodeURIComponent(email)),
    invite: async (email, name) => api('/hq/api/invite', { method: 'POST', body: JSON.stringify({ email, name }) }),
    /* Pace HQ in the teammate's own Claude app (see /hq/mcp) */
    claudeConnections: async () => api('/hq/api/connections'),
    disconnectClaude: async id => api('/hq/api/connections?id=' + encodeURIComponent(id), { method: 'DELETE' }),
    setPassword: async password => api('/api/users/' + encodeURIComponent(ME.id), { method: 'PATCH', body: JSON.stringify({ password }) }),
    signOut: async () => { await fetch('/api/users/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {}); toLogin(); },
  });

  /* ── assets: private uploads, only signed-in accounts can open them ── */
  const assets = Object.freeze({
    upload: async blob => {
      const fd = new FormData(); fd.append('file', blob, blob.name || 'upload');
      const res = await fetch('/api/hq-files', { method: 'POST', body: fd, credentials: 'same-origin' });
      if (res.status === 401 || res.status === 403) throw { code: 'invalid_argument', message: 'Not signed in' };
      if (res.status === 413) throw { code: 'too_large', message: 'That file is too large.' };
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.doc) throw { code: 'unavailable', message: (body.errors && body.errors[0] && body.errors[0].message) || 'Upload failed' };
      return { id: String(body.doc.id), url: '/hq/api/file/' + body.doc.id, sizeBytes: body.doc.filesize, contentType: body.doc.mimeType };
    },
    list: async () => ({ assets: [], usage: {} }),
    delete: async id => { await fetch('/api/hq-files/' + encodeURIComponent(id), { method: 'DELETE', credentials: 'same-origin' }); },
  });
  /* Notifications, all at once (one at a time is a normal db write) */
  window.paceInbox = {
    readAll: async () => { await api('/hq/api/inbox', { method: 'POST', body: JSON.stringify({ read: true }) }); rev = ''; await poll(); },
    clear: async () => { await api('/hq/api/inbox', { method: 'POST', body: JSON.stringify({ clear: true }) }); rev = ''; await poll(); },
  };
  window.paceAssetUrl = id => '/hq/api/file/' + encodeURIComponent(id);

  /* ── the interface app.js expects ── */
  /* ── mcp: Windsor.ai ad numbers. The key lives on the server; this only relays the three calls. ── */
  const mcp = api('/hq/api/windsor').then(s => s && s.configured ? Object.freeze({
    callTool: async (server, tool, input) => {
      if (server !== 'Windsor.ai') throw { code: 'server_not_connected', message: server + ' is not connected' };
      return api('/hq/api/windsor', { method: 'POST', body: JSON.stringify({ tool, input }) });
    },
  }) : null).catch(() => null);

  const services = { db, user, assets, mcp, sample: null };
  window.claude = { use: async name => (name in services ? services[name] : null) };

  /* Sign out, from the sidebar */
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#signout')) user.signOut(); });

  /* ── owner helpers: starter data ── */
  const load = async (file, replace) => {
    const data = await api('/hq/data/' + file);
    await api('/hq/api/db', { method: 'POST', body: JSON.stringify({ docs: data, replace }) });
    rev = ''; await poll();
  };
  window.paceDev = ME.isOwner ? {
    loadExample: () => load('example-workspace.json', true).then(() => console.log('[pace] Example workspace loaded.')),
    loadLive: () => load('live-export.json', false).then(() => console.log('[pace] Live export loaded.')),
    dump: () => clone(docs),
  } : { dump: () => clone(docs) };

  // First run on an empty workspace: bring in what was saved in the Claude version (the five roles).
  function firstRun() { if (ME.isOwner && docs && !Object.keys(docs).length) load('live-export.json', false).catch(() => {}); }
})();
