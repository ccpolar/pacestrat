/* The Pace client portal (/portal). A client's own view of their account with Pace: their numbers, their
   top Meta ads, the to-dos the team set for them, and their assets, links and brand brief. Everything comes
   from /portal/api/*, which only ever returns the client this login belongs to (src/lib/hq-portal.ts).
   With window.PORTAL.as set, a Pace HQ teammate is previewing a client's portal: the same page, read only.

   Shares deck.js (esc, fD, dates, CHN) and Pace HQ's styles. The numbers, date ranges and chart below are
   Pace HQ's own (hq/app.js: sumRange, period, lineChart), so a client sees what the team sees. Keep them in step. */
(() => {
  'use strict';
  const PV = window.PORTAL || {}, AS = PV.as ? 'as=' + encodeURIComponent(PV.as) : '';
  const withAs = u => AS ? u + (u.includes('?') ? '&' : '?') + AS : u;
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ACT = {}, CHG = {}, D = { state: 'loading', data: null, at: 0 };
  const UI = { tab: '', chf: [], adSort: 'roas', adAll: false, rng: {} };
  try { UI.rng = JSON.parse(localStorage.getItem('paceportal.range') || '{}') || {}; } catch (e) {}

  /* ── Numbers (as in Pace HQ) ── */
  const TODAY = () => iso(new Date());
  const money = n => '$' + Math.round(n).toLocaleString('en-US');
  const short$ = n => n >= 1e6 ? ['$' + (n / 1e6).toFixed(2), 'M'] : n >= 1e4 ? ['$' + (n / 1e3).toFixed(1), 'K'] : [money(n), ''];
  const s$ = n => short$(n).join('');
  const big$ = n => { const [a, u] = short$(n); return a + (u ? '<s>' + u + '</s>' : ''); };
  const pct = (a, b) => b ? (a - b) / b : 0;
  const delta = (a, b, inv) => { if (!b) return ''; const p = pct(a, b), up = p >= 0; return `<span class="delta ${up !== !!inv ? 'up' : 'down'}">${up ? '▲' : '▼'} ${Math.abs(p * 100).toFixed(1)}%</span>`; };
  const ago = t => { const m = Math.round((Date.now() - new Date(t)) / 6e4); return !isFinite(m) ? '' : m < 2 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; };
  const safeUrl = u => /^https?:\/\//i.test(String(u || '')) ? String(u) : '';
  const opts = (map, sel) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}" ${k === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const sec = (label, extra = '', sub = '') => `<div class="sec ${sub}"><span class="slash">/////</span><span class="lbl">${label}</span><span class="cnt">${extra}</span></div>`;

  const M = () => { const m = D.data && D.data.metrics; return m && m.ch && m.days && isDate(m.start) ? m : null; };
  const mEnd = m => addD(pd(m.start), m.days - 1);
  const inCh = (only, k) => !only || (Array.isArray(only) ? !only.length || only.includes(k) : k === only);
  function sumRange(m, a, b, only) {
    const t = { s: 0, r: 0, pr: 0, o: 0 };
    for (const [k, v] of Object.entries(m.ch)) {
      if (!inCh(only, k)) continue;
      for (let i = Math.max(0, a); i <= b; i++) { const s = +arr(v.s)[i] || 0, r = +arr(v.r)[i] || 0; t.s += s; t.r += r; if (k !== 'klaviyo') { t.pr += r; t.o += +arr(v.o)[i] || 0; } }
    }
    t.roas = t.s ? t.pr / t.s : 0; t.cpa = t.o ? t.s / t.o : 0; return t;
  }
  const RANGES = { '7': 'Last 7 days', '14': 'Last 14 days', '30': 'Last 30 days', '90': 'Last 90 days', mtd: 'Month to date', lm: 'Last month', custom: 'Custom range' };
  function period() {
    const r = UI.rng || {}, k = RANGES[r.k] ? r.k : '30', t = pd(TODAY()), y = addD(t, -1);
    let from, to = y, pfrom, pto;
    if (k === 'mtd') from = new Date(y.getFullYear(), y.getMonth(), 1);
    else if (k === 'lm') { from = new Date(t.getFullYear(), t.getMonth() - 1, 1); to = new Date(t.getFullYear(), t.getMonth(), 0); pfrom = new Date(t.getFullYear(), t.getMonth() - 2, 1); pto = addD(from, -1); }
    else if (k === 'custom') { let a = isDate(r.from) ? pd(r.from) : addD(y, -29), b = isDate(r.to) ? pd(r.to) : y; if (a > b) [a, b] = [b, a]; from = a; to = b; if ((to - from) / 864e5 > 365) from = addD(to, -365); }
    else from = addD(y, -(+k - 1));
    const n = Math.round((to - from) / 864e5) + 1;
    if (!pto) { pto = addD(from, -1); pfrom = addD(pto, -(n - 1)); }
    return { k, n, from: iso(from), to: iso(to), pfrom: iso(pfrom), pto: iso(pto), max: iso(y), vs: k === 'lm' ? 'the month before' : `prior ${n} day${n === 1 ? '' : 's'}`,
      label: k === 'custom' || k === 'mtd' ? fD(iso(from)) + ' – ' + fD(iso(to)) : RANGES[k] };
  }
  const mIdx = (m, s) => Math.round((pd(s) - pd(m.start)) / 864e5);
  const kpP = (P, only) => { const m = M(); if (!m) return null; return { cur: sumRange(m, mIdx(m, P.from), mIdx(m, P.to), only), prev: sumRange(m, mIdx(m, P.pfrom), mIdx(m, P.pto), only), m }; };
  const kp = (n, only) => { const m = M(); return m ? { cur: sumRange(m, m.days - n, m.days - 1, only), prev: sumRange(m, m.days - 2 * n, m.days - n - 1, only) } : null; };
  const seriesP = (m, key, P, only) => { const a = mIdx(m, P.from); return Array.from({ length: P.n }, (_, j) => { let t = 0; for (const [k, v] of Object.entries(m.ch)) if (inCh(only, k)) t += +arr(v[key])[a + j] || 0; return t; }); };
  const datesP = P => Array.from({ length: P.n }, (_, j) => iso(addD(pd(P.from), j)));
  function gapNote(P) {
    const m = M(); if (!m) return '';
    const first = m.start, last = iso(mEnd(m)), long = { month: 'short', day: 'numeric', year: 'numeric' }, bits = [];
    if (P.from < first) bits.push(`Numbers start ${fD(first, long)}, so earlier days count as zero.`);
    else if (P.pfrom < first) bits.push(`The comparison period starts before the numbers do (${fD(first, long)}), so the changes shown are rough.`);
    if (P.to > last) bits.push(`Numbers run to ${fD(last, long)}; newer days arrive with the next update.`);
    return bits.length ? `<p class="gap">${bits.join(' ')}</p>` : '';
  }
  const rangeBar = P => `<span class="rng"><select class="pill" data-c="rng" aria-label="Date range">${opts(RANGES, P.k)}</select>${P.k === 'custom'
    ? `<input class="in" type="date" data-c="rngD" data-e="from" value="${P.from}" max="${P.max}" aria-label="From"><span>to</span><input class="in" type="date" data-c="rngD" data-e="to" value="${P.to}" max="${P.max}" aria-label="To">`
    : `<small>${fD(P.from)} – ${fD(P.to, { month: 'short', day: 'numeric', year: 'numeric' })}</small>`}</span>`;
  const saveRng = () => { try { localStorage.setItem('paceportal.range', JSON.stringify(UI.rng)); } catch (e) {} };
  CHG.rng = el => { const P = period(); UI.rng = { k: el.value, from: P.from, to: P.to }; saveRng(); render(); };
  CHG.rngD = el => { if (!isDate(el.value)) return; UI.rng = { ...UI.rng, k: 'custom', [el.dataset.e]: el.value }; saveRng(); render(); };

  /* ── Chart (Pace HQ's lineChart) ── */
  const CHARTS = {};
  function lineChart(key, dates, series, H = 250) {
    const W = 760, L = 48, R = 70, T = 14, B = 26, n = dates.length;
    const raw = Math.max(1, ...series.flatMap(s => s.vals)), step = Math.pow(10, Math.floor(Math.log10(raw))), max = Math.ceil(raw / (step / 2)) * (step / 2);
    const x = i => L + i / Math.max(1, n - 1) * (W - L - R), y = v => T + (1 - v / max) * (H - T - B);
    CHARTS[key] = { W, H, L, R, T, B, n, dates, series, x, y };
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = max * i / 4; g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#171717" stroke-opacity="${i ? .07 : .25}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v >= 1000 ? '$' + +(v / 1000).toFixed(1) + 'K' : '$' + v}</text>`; }
    for (let i = 0, st = n > 60 ? Math.ceil(n / 8) : 7; i < n; i += st) g += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${fD(dates[i])}</text>`;
    const ends = series.map(s => y(s.vals[n - 1])); if (series.length === 2 && Math.abs(ends[0] - ends[1]) < 14) { const up = ends[0] < ends[1] ? 0 : 1; ends[up] -= 7; ends[1 - up] += 7; }
    series.forEach((s, k) => {
      const d = s.vals.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join('');
      if (!k) g += `<path d="${d}L${x(n - 1)} ${y(0)}L${x(0)} ${y(0)}Z" fill="${s.color}" opacity=".06"/>`;
      g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(n - 1)}" cy="${y(s.vals[n - 1])}" r="4" fill="${s.color}" stroke="#fff" stroke-width="2"/><text x="${x(n - 1) + 9}" y="${ends[k] + 4}" style="fill:#171717;font-weight:500">${esc(s.name)}</text>`;
    });
    g += `<line class="xh" y1="${T}" y2="${H - B}" stroke="#171717" stroke-opacity=".35" stroke-dasharray="3 3" visibility="hidden"/>` + series.map(s => `<circle class="hd" r="4.5" fill="${s.color}" stroke="#fff" stroke-width="2" visibility="hidden"/>`).join('');
    return `<div class="chart" data-chart="${key}"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s => s.name).join(' and '))} by day">${g}</svg><div class="tip"></div></div>`;
  }
  document.addEventListener('mousemove', e => {
    const el = e.target.closest && e.target.closest('.chart'); if (!el) return;
    const c = CHARTS[el.dataset.chart], svg = $('svg', el); if (!c) return;
    const r = svg.getBoundingClientRect(), k = r.width / c.W, vx = (e.clientX - r.left) / k;
    const i = Math.max(0, Math.min(c.n - 1, Math.round((vx - c.L) / (c.W - c.L - c.R) * (c.n - 1))));
    const xh = $('.xh', el); xh.setAttribute('x1', c.x(i)); xh.setAttribute('x2', c.x(i)); xh.setAttribute('visibility', 'visible');
    $$('.hd', el).forEach((d, j) => { d.setAttribute('cx', c.x(i)); d.setAttribute('cy', c.y(c.series[j].vals[i])); d.setAttribute('visibility', 'visible'); });
    const tip = $('.tip', el), top = Math.min(...c.series.map(s => c.y(s.vals[i])));
    tip.innerHTML = `<b>${fD(c.dates[i], { weekday: 'short', month: 'short', day: 'numeric' })}</b><br>` + c.series.map(s => `<i style="background:${s.color}"></i>${esc(s.name)} ${money(s.vals[i])}`).join('<br>') + (c.series.length === 2 && c.series[1].vals[i] ? `<br>ROAS ${(c.series[0].vals[i] / c.series[1].vals[i]).toFixed(2)}` : '');
    tip.style.left = Math.max(70, Math.min(r.width - 70, c.x(i) * k)) + 'px'; tip.style.top = Math.max(64, top * k - 10) + 'px'; tip.style.opacity = 1;
  });
  document.addEventListener('mouseout', e => { const el = e.target.closest && e.target.closest('.chart'); if (!el || el.contains(e.relatedTarget)) return; $$('.xh,.hd', el).forEach(x => x.setAttribute('visibility', 'hidden')); const t = $('.tip', el); if (t) t.style.opacity = 0; });

  /* ── Data ── */
  async function load() {
    D.at = Date.now();
    const early = !D.data && window.PORTAL_DB0; window.PORTAL_DB0 = null;
    let b = early ? await early : null;
    if (!b) {
      const r = await fetch(withAs('/portal/api/data'), { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
      if (r && r.status === 401) { location.href = '/portal/login'; return; }
      b = r && r.ok ? await r.json().catch(() => null) : null;
    }
    if (b && b.ok) { D.data = b; D.state = 'ready'; } else if (!D.data) D.state = 'failed';
    render();
  }
  // Back on the page after a while: pick up the team's changes (new to-dos, a fresh sync).
  const again = () => { if (!document.hidden && Date.now() - D.at > 60e3) load(); };
  addEventListener('focus', again); document.addEventListener('visibilitychange', again);

  /* ── Pages ── */
  const TABS = () => {
    const d = D.data, open = d.todos.filter(t => !t.done).length;
    return { overview: ['Overview', ''], ...(d.meta ? { ads: ['Top ads', ''] } : {}), todos: ['To-dos', open || ''], assets: ['Assets', d.client.assets.length || ''], links: ['Links', d.client.links.length || ''], brief: ['Brand brief', ''] };
  };
  const V = {};
  function render() {
    const view = $('#view');
    $('#who').textContent = PV.preview ? '' : (PV.name || PV.email || '');
    $('#acct').hidden = $('#out').hidden = !!PV.preview;
    if (PV.preview && !$('#pv').innerHTML) $('#pv').innerHTML = `<div class="pt-preview" role="status"><b>Preview.</b><span>This is what the client sees in their portal. Nothing here can be changed from the preview.</span><a href="/hq#client-${esc(encodeURIComponent(PV.as))}">Back to Pace HQ</a></div>`;
    if (D.state === 'loading') { view.innerHTML = sec('Client portal') + '<div class="empty"><b>Getting your numbers</b>One moment.</div>'; return; }
    if (D.state === 'failed') { view.innerHTML = sec('Client portal') + '<div class="empty"><b>Couldn’t load your portal</b>Check your connection and reload the page.</div>'; return; }
    const d = D.data, c = d.client, tabs = TABS(), h = location.hash.slice(1);
    const tab = tabs[h] ? h : 'overview';
    document.title = c.name ? c.name + ' · Pace client portal' : 'Pace client portal';
    const team = d.team.lead ? `<span style="color:var(--muted);font-size:13px">Your Pace lead: <b style="color:var(--ink);font-weight:500">${esc(d.team.lead)}</b></span>` : '';
    view.innerHTML = sec('Client portal', esc(PV.preview ? 'Preview' : '')) + `<div class="head"><div><h1>${esc(c.name)} <span class="dim">${esc(c.industry || '')}</span></h1><div class="row" style="margin-top:12px">${c.channels.map(ch => `<span class="tag">${esc(CHN[ch] || ch)}</span>`).join('')}${c.since ? `<span style="color:var(--muted);font-size:13px">With Pace since ${fD(c.since + '-01', { month: 'short', year: 'numeric' })}</span>` : ''}</div></div>${team}</div>
      <div class="tabs" role="tablist">${Object.entries(tabs).map(([k, [l, n]]) => `<a role="tab" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}" href="#${k}">${l}${n !== '' ? `<em>${n}</em>` : ''}</a>`).join('')}</div>` + V[tab](d);
    // Each cell carries its column name, so a phone shows 'Label  value' rows (as in Pace HQ).
    $$('.tw table', view).forEach(tb => { const hs = $$('thead th', tb).map(th => th.textContent.trim()); $$('tbody tr', tb).forEach(tr => [...tr.children].forEach((td, i) => { if (hs[i]) td.dataset.l = hs[i]; })); });
  }
  addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });

  /* Overview: Pace HQ's Performance tab, without budget pacing or fees. */
  const chData = () => { const m = M(); return m ? Object.keys(m.ch) : []; };
  const chSel = () => { const have = chData(), sel = UI.chf.filter(ch => have.includes(ch)); return sel.length && sel.length < have.length ? sel : []; };
  ACT.chf = el => { const ch = el.dataset.ch, have = chData(); let sel = chSel();
    if (!ch) sel = []; else if (!sel.length) sel = [ch]; else sel = sel.includes(ch) ? sel.filter(x => x !== ch) : [...sel, ch];
    UI.chf = sel.length >= have.length ? [] : sel; render(); };
  V.overview = d => {
    const PR = period(), sel = chSel(), k = kpP(PR, sel), c = d.client;
    if (!k) return `<div class="empty"><b>Your numbers will show here</b>Once your ad accounts are connected and synced, your spend, revenue and ROAS appear on this page.</div>`;
    const m = k.m, dates = datesP(PR), A = mIdx(m, PR.from), Z = mIdx(m, PR.to), pA = mIdx(m, PR.pfrom), pZ = mIdx(m, PR.pto), g = c.goalRoas ? k.cur.roas >= c.goalRoas : null;
    const owned = sel.length > 0 && sel.every(ch => OWNED.includes(ch));
    const ownSum = (a, b) => { let o = 0; for (const [ch, v] of Object.entries(m.ch)) if (inCh(sel, ch)) for (let i = Math.max(0, a); i <= b; i++) o += +arr(v.o)[i] || 0; return { o }; };
    const ow = owned && { cur: ownSum(A, Z), prev: ownSum(pA, pZ) }, allR = owned && { cur: sumRange(m, A, Z).r, prev: sumRange(m, pA, pZ).r };
    const tile = (l, v, dd) => `<div class="card kpi"><h3>${l}</h3><div class="v num">${v}</div><div class="foot"><span>${dd} vs ${PR.vs}</span></div></div>`;
    const have = chData(), pills = have.length > 1 ? have.map(ch => `<button type="button" class="tag chf${!sel.length || sel.includes(ch) ? ' on' : ''}" data-a="chf" data-ch="${esc(ch)}" aria-pressed="${sel.includes(ch)}">${esc(CHN[ch] || ch)}</button>`).join('') + (sel.length ? '<button type="button" class="tag chf all" data-a="chf" data-ch="">All</button>' : '') : '';
    const tot = k.cur.s || 1, chRows = Object.keys(m.ch).filter(ch => inCh(sel, ch)).map(ch => ({ ch, ...sumRange(m, A, Z, ch) })).sort((a, b) => b.s - a.s || b.r - a.r).map(r => `<tr><td><b>${esc(CHN[r.ch] || r.ch)}</b></td><td class="r num">${r.s ? money(r.s) : '–'}</td><td style="width:22%">${r.s ? `<div class="bar"><i style="width:${(r.s / tot * 100).toFixed(1)}%"></i></div>` : '<small style="color:var(--muted)">Owned channel</small>'}</td><td class="r num">${money(r.r)}</td><td class="r num">${r.s ? r.roas.toFixed(2) : '–'}</td><td class="r num">${r.s ? money(r.cpa) : '–'}</td></tr>`).join('');
    const k7 = kp(7, sel);
    return `<div class="row" style="margin-bottom:12px;justify-content:space-between"><span class="row" style="color:var(--muted);font-size:13px">${rangeBar(PR)}</span><span class="row">${pills}<span class="tag" title="When your numbers were last brought in">Updated ${esc(ago(m.syncedAt))}</span></span></div>${gapNote(PR)}
    <div class="grid g4">${owned ? `${tile('Attributed revenue', big$(k.cur.r), delta(k.cur.r, k.prev.r))}${tile('Orders', ow.cur.o.toLocaleString('en-US'), delta(ow.cur.o, ow.prev.o))}${tile('Revenue per order', money(ow.cur.o ? k.cur.r / ow.cur.o : 0), delta(ow.cur.o ? k.cur.r / ow.cur.o : 0, ow.prev.o ? k.prev.r / ow.prev.o : 0))}${tile('Share of revenue', (allR.cur ? k.cur.r / allR.cur * 100 : 0).toFixed(1) + '<s>%</s>', delta(allR.cur ? k.cur.r / allR.cur : 0, allR.prev ? k.prev.r / allR.prev : 0))}`
      : `${tile('Ad spend', big$(k.cur.s), delta(k.cur.s, k.prev.s))}${tile('Attributed revenue', big$(k.cur.r), delta(k.cur.r, k.prev.r))}${tile('ROAS', k.cur.roas.toFixed(2) + '<s>x</s>', delta(k.cur.roas, k.prev.roas))}${tile('Cost per purchase', money(k.cur.cpa), delta(k.cur.cpa, k.prev.cpa, true))}`}</div>
    <div class="grid g21" style="margin-top:12px"><div class="card"><h3>Revenue${owned ? '' : ' and spend'} by day <span class="legend"><span><i style="background:#171717"></i>Revenue</span>${owned ? '' : '<span><i style="background:#EF4136"></i>Spend</span>'}</span></h3>${lineChart('pt', dates, [{ name: 'Revenue', color: '#171717', vals: seriesP(m, 'r', PR, sel) }, ...(owned ? [] : [{ name: 'Spend', color: '#EF4136', vals: seriesP(m, 's', PR, sel) }])])}</div>
    <div class="stack">${owned ? '' : `<div class="card"><h3>ROAS goal ${g === null ? '' : `<span class="st ${g ? 'good' : 'crit'}">${g ? 'On goal' : 'Below goal'}</span>`}</h3><div class="kv"><dt>Goal</dt><dd class="num">${c.goalRoas ? (+c.goalRoas).toFixed(1) + 'x' : 'Not set'}</dd><dt>${esc(PR.label)}</dt><dd class="num">${k.cur.roas.toFixed(2)}x</dd><dt>Last 7 days</dt><dd class="num">${k7 ? k7.cur.roas.toFixed(2) + 'x' : '–'}</dd></div></div>`}
      <div class="card"><h3>To-dos for you <span>${d.todos.filter(t => !t.done).length}</span></h3>${d.todos.filter(t => !t.done).slice(0, 3).map(t => `<div class="lk"><a href="#todos">${esc(t.title)}<small>${t.due ? 'Due ' + esc(fD(t.due, { month: 'short', day: 'numeric' })) : 'From your Pace team'}</small></a></div>`).join('') || '<p style="color:var(--muted);font-size:13.5px;margin:0">Nothing waiting on you right now.</p>'}</div></div></div>
    <div class="card tw" style="margin-top:12px"><h3>By channel</h3><table><thead><tr><th>Channel</th><th class="r">Spend</th><th>Share of spend</th><th class="r">Revenue</th><th class="r">ROAS</th><th class="r">Cost per purchase</th></tr></thead><tbody>${chRows}</tbody></table></div>`;
  };

  /* Top ads: Pace HQ's Meta ads tab. The server keeps recent pulls; a slow one answers 202 and this asks again. */
  const MUI = {}, ADSORT = { roas: 'ROAS', r: 'Revenue', o: 'Purchases', s: 'Spend' };
  const adFloor = tot => Math.max(20, tot * 0.02);
  const adRank = (list, by, floor) => { const l = list.map(x => ({ ...x, roas: x.s ? x.r / x.s : 0 })); return by === 'roas' ? [...l.filter(x => x.s >= floor).sort((a, b) => b.roas - a.roas || b.r - a.r), ...l.filter(x => x.s < floor).sort((a, b) => b.r - a.r)] : l.sort((a, b) => b[by] - a[by]); };
  const onAds = () => location.hash === '#ads';
  function metaLoad(P, fresh) {
    const key = P.from + '|' + P.to, cur = MUI[key];
    if (cur && !fresh && (cur.state === 'loading' || cur.state === 'ready')) return cur;
    const st = MUI[key] = { state: 'loading', tries: 0, t0: Date.now() };
    const url = f => withAs(`/portal/api/meta?from=${P.from}&to=${P.to}${f ? '&fresh=1' : ''}`);
    const ask = () => fetch(url(fresh), { credentials: 'same-origin' }).then(async r => {
      if (MUI[key] !== st) return;
      if (r.status === 401) { location.href = '/portal/login'; return; }
      const b = await r.json().catch(() => null), wait = r.status === 202 || r.status === 504 || (r.status === 502 && !b);
      if (wait && Date.now() - st.t0 < 180000) { st.tries++; if (onAds()) render(); setTimeout(ask, 2500); return 'wait'; }
      if (r.ok && b && b.stale) { const rd = MUI[key] = { state: 'ready', data: b, bg: true }; bg(rd); return; }
      MUI[key] = r.ok && b ? { state: 'ready', data: b } : { state: 'failed', err: wait ? 'Your ads are taking longer than usual to load. Try again in a minute.' : (b && b.message) || 'Couldn’t load your ads.' };
    }).catch(() => { if (MUI[key] === st) MUI[key] = { state: 'failed', err: 'Couldn’t reach the server.' }; })
      .then(w => { if (w !== 'wait' && onAds()) render(); });
    // A saved pull over two hours old shows at once; a fresh one is fetched behind it.
    const bg = rd => { const t0 = Date.now(); const go = () => fetch(url(true), { credentials: 'same-origin' }).then(async r => {
      if (MUI[key] !== rd) return; const b = await r.json().catch(() => null);
      if ((r.status === 202 || r.status === 504) && Date.now() - t0 < 180000) { setTimeout(go, 3000); return; }
      rd.bg = false; if (r.ok && b && b.ok) rd.data = b; if (onAds()) render(); }).catch(() => { rd.bg = false; }); go(); };
    ask(); return st;
  }
  let SHOWN = [];
  V.ads = () => {
    const P = period(), st = metaLoad(P), by = UI.adSort;
    const head = `<div class="row" style="margin-bottom:12px;justify-content:space-between"><span class="row">${rangeBar(P)}</span><span class="row"><span class="seg">${Object.entries(ADSORT).map(([k, l]) => `<button class="${k === by ? 'on' : ''}" data-a="adSort" data-k="${k}">${l}</button>`).join('')}</span></span></div>`;
    if (st.state === 'loading') return head + `<div class="empty"><b>Loading your ads</b>${st.tries ? `Still preparing your ad sets and ads (${Math.round((Date.now() - st.t0) / 1000)} seconds so far). Big accounts can take a minute or two; this keeps checking.` : 'Getting your ad sets and ads.'}</div>`;
    if (st.state === 'failed') return head + `<div class="empty"><b>Couldn’t load your ads</b>${esc(st.err)}</div>`;
    const d = st.data, tot = d.adsets.reduce((a, x) => a + x.s, 0);
    if (!d.adsets.length && !d.ads.length) return head + '<div class="empty"><b>No Meta ads ran in this range</b>Pick a longer range.</div>';
    const floor = adFloor(tot), sets = adRank(d.adsets, by, floor), ads = adRank(d.ads, by, floor), many = UI.adAll;
    const cpa = x => x.o ? money(x.s / x.o) : '–', ctr = x => x.i ? (x.c / x.i * 100).toFixed(2) + '%' : '–';
    const rows = sets.slice(0, many ? 100 : 10).map((x, i) => `<tr><td class="num" style="color:var(--muted)">${i + 1}</td><td><b>${esc(x.name || x.id)}</b><br><small style="color:var(--muted)">${esc(x.campaign || '')}</small></td><td class="r num">${money(x.s)}</td><td class="r num">${money(x.r)}</td><td class="r num">${x.s ? x.roas.toFixed(2) + 'x' : '–'}</td><td class="r num">${Math.round(x.o)}</td><td class="r num">${cpa(x)}</td><td class="r num">${ctr(x)}</td></tr>`).join('');
    SHOWN = ads;
    const card = (x, i) => { const u = safeUrl(x.link), img = /^https:\/\//.test(x.thumb || '') ? x.thumb : '';
      return `<div class="card crv">${img ? `<button class="th" data-a="adView" data-i="${i}" aria-label="See this ad bigger"><img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer"></button>` : '<div class="th"><span>No preview</span></div>'}<b title="${esc(x.name || '')}">${esc(x.name || x.id)}</b><small>${esc(x.adset || '')}</small>
      <div class="crv-n"><span><em>ROAS</em>${x.s ? x.roas.toFixed(2) + 'x' : '–'}</span><span><em>Revenue</em>${s$(x.r)}</span><span><em>Spend</em>${s$(x.s)}</span><span><em>Purchases</em>${Math.round(x.o)}</span></div>${u ? `<a class="pill sm" href="${esc(u)}" target="_blank" rel="noopener">Preview ↗</a>` : ''}</div>`; };
    return head + `<p class="gap" style="margin-top:0">${by === 'roas' ? `Ranked by ROAS among those that spent at least ${money(floor)}; the rest follow by revenue. ` : ''}Revenue and purchases are what Meta attributes. Updated ${esc(ago(d.at))}${st.bg ? ', getting the latest now' : ''}.</p>
    ${sec('Top creatives', `<span>${ads.length}</span>`, 'sub')}<div class="grid g4 crvs">${ads.slice(0, many ? 48 : 12).map(card).join('') || '<div class="empty">No ads in this range.</div>'}</div>
    ${sec('Top ad sets', `<span>${sets.length}</span>`, 'sub')}<div class="card tw"><table><thead><tr><th></th><th>Ad set</th><th class="r">Spend</th><th class="r">Revenue</th><th class="r">ROAS</th><th class="r">Purchases</th><th class="r">Cost per purchase</th><th class="r">CTR</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${!many && (sets.length > 10 || ads.length > 12) ? '<button class="pill" style="margin-top:12px" data-a="adAll">Show more</button>' : ''}`;
  };
  ACT.adSort = el => { UI.adSort = el.dataset.k; render(); };
  ACT.adAll = () => { UI.adAll = true; render(); };
  ACT.adView = el => { const x = SHOWN[+el.dataset.i]; if (!x) return; const u = safeUrl(x.link);
    modal(`<h2><span>${esc(x.name || x.id)}</span><button class="icon" data-a="close" aria-label="Close">×</button></h2><p class="sublead" style="margin:0 0 12px">${esc(x.adset || '')}</p>
    <div class="crv-big"><img src="${esc(x.thumb)}" alt="" referrerpolicy="no-referrer"></div>
    <div class="crv-n" style="grid-template-columns:repeat(4,1fr);margin-top:12px"><span><em>ROAS</em>${x.s ? (x.r / x.s).toFixed(2) + 'x' : '–'}</span><span><em>Revenue</em>${s$(x.r)}</span><span><em>Spend</em>${s$(x.s)}</span><span><em>Purchases</em>${Math.round(x.o)}</span></div>
    <div class="row" style="justify-content:space-between;margin-top:16px"><small style="color:var(--muted)">Videos show their cover frame here; open the ad to play it.</small>${u ? `<a class="btn solid" href="${esc(u)}" target="_blank" rel="noopener">Open the ad on Facebook ↗</a>` : ''}</div>`, 'wide'); };

  /* To-dos: what the Pace team needs from the client. The client checks them off; the team hears about it. */
  const dueLine = t => { if (!t.due) return ''; const late = !t.done && t.due < TODAY(); return `<span class="${late ? 'late' : ''}">${late ? 'Was due' : 'Due'} ${esc(fD(t.due, { weekday: 'short', month: 'short', day: 'numeric' }))}</span>`; };
  const todoRow = t => `<label class="todo${t.done ? ' done' : ''}"><input type="checkbox" data-c="todo" data-id="${esc(t.id)}" ${t.done ? 'checked' : ''} ${PV.preview ? 'disabled' : ''}><span><b>${esc(t.title)}</b>${t.note ? `<p>${esc(t.note)}</p>` : ''}<small>${t.done ? `Done ${t.doneAt ? esc(ago(t.doneAt)) : ''}${t.doneBy ? ' by ' + esc(t.doneBy) : ''}` : dueLine(t) || 'From your Pace team'}</small></span></label>`;
  V.todos = d => {
    const open = d.todos.filter(t => !t.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || String(a.at).localeCompare(String(b.at)));
    const done = d.todos.filter(t => t.done).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)));
    return `<div class="grid g21"><div class="card"><h3>For you to do <span>${open.length}</span></h3>${open.map(todoRow).join('') || '<p style="color:var(--muted);margin:0">You’re all caught up. When your Pace team needs something from you, it shows up here.</p>'}</div>
      <div class="card"><h3>Done <span>${done.length}</span></h3>${done.slice(0, 20).map(todoRow).join('') || '<p style="color:var(--muted);margin:0">Things you check off move here.</p>'}</div></div>`;
  };
  CHG.todo = async el => {
    if (PV.preview) return;
    const t = D.data.todos.find(x => x.id === el.dataset.id); if (!t) return;
    const was = { ...t }; t.done = el.checked; t.doneAt = el.checked ? new Date().toISOString() : ''; t.doneBy = el.checked ? (PV.name || PV.email) : ''; render();
    const r = await fetch('/portal/api/todo', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: t.id, done: el.checked }) }).catch(() => null);
    const b = r && await r.json().catch(() => null);
    if (r && r.ok && b && b.todo) Object.assign(t, b.todo);
    else { Object.assign(t, was); if (r && r.status === 404) D.data.todos = D.data.todos.filter(x => x.id !== t.id); toast(r && r.status === 404 ? 'That to-do was removed by your Pace team.' : 'That didn’t save. Check your connection and try again.'); }
    render();
  };

  /* Assets, links and the brand brief: what the team keeps for the client, read only here. */
  V.assets = d => {
    const list = d.client.assets;
    if (!list.length) return '<div class="empty"><b>No assets yet</b>Logos, brand guides, creative and product shots your Pace team keeps for you show here.</div>';
    return `<div class="grid g4">${list.map(a => { const u = a.assetId ? withAs('/portal/api/file/' + encodeURIComponent(a.assetId)) : safeUrl(a.url);
      return `<div class="card asset"><div class="th">${a.img ? `<img src="${esc(u)}" alt="" loading="lazy">` : esc(a.kind || 'File')}</div><b>${esc(a.name)}</b><div class="meta"><span>${a.added ? 'Added ' + fD(a.added) : esc(a.kind || '')}</span><span class="row">${u ? `<a class="pill sm" href="${esc(u)}" target="_blank" rel="noopener">Open ↗</a>` : ''}</span></div></div>`; }).join('')}</div>`;
  };
  V.links = d => {
    const list = d.client.links, cats = [...new Set(list.map(l => l.cat))];
    if (!list.length) return '<div class="empty"><b>No links yet</b>Your accounts, docs and folders, one click away, once your Pace team adds them.</div>';
    return `<div class="grid g3">${cats.map(k => `<div class="card"><h3>${esc(k)}</h3>${list.filter(l => l.cat === k).map(l => `<div class="lk"><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗<small>${esc(l.url.replace(/^https?:\/\/(www\.)?/, ''))}</small></a></div>`).join('')}</div>`).join('')}</div>`;
  };
  V.brief = d => {
    const b = d.client.brief, box = (l, v) => `<div class="card brief"><h3>${l}</h3>${v ? `<p>${esc(v)}</p>` : '<p class="none">Not written yet.</p>'}</div>`;
    return `<p class="gap" style="margin-top:0">How your Pace team describes your brand when making your ads. If anything here is off, tell your Pace lead.</p><div class="grid g2">${box('Brand voice', b.voice)}${box('Audience', b.audience)}${box('Offers and calendar', b.offers)}${box('Never do', b.donts)}</div>`;
  };

  /* ── Account ── */
  ACT.account = () => modal(`<h2><span>Your account</span><button class="icon" data-a="close" aria-label="Close">×</button></h2><p class="sublead" style="margin:0 0 14px">Signed in as <b>${esc(PV.email || '')}</b>.</p>
    <form class="form" id="pw-f">${'<label class="field full"><span>New password</span><input class="in" id="pw1" type="password" autocomplete="new-password" minlength="10" required></label>'}${'<label class="field full"><span>Type it again</span><input class="in" id="pw2" type="password" autocomplete="new-password" required></label>'}<p class="gap full" id="pw-m" style="margin:0">At least 10 characters.</p>
    <div class="row full" style="justify-content:flex-end"><button type="button" class="pill" data-a="close">Cancel</button><button class="btn solid">Change password</button></div></form>`);
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'pw-f') return; e.preventDefault();
    const a = $('#pw1').value, b = $('#pw2').value, msg = $('#pw-m');
    if (a.length < 10) { msg.textContent = 'Use at least 10 characters.'; return; }
    if (a !== b) { msg.textContent = 'The two passwords don’t match.'; return; }
    const r = await fetch('/api/users/' + encodeURIComponent(PV.id), { method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: a }) }).catch(() => null);
    if (r && r.ok) { closeModal(); toast('Password changed.'); } else msg.textContent = 'That didn’t save. Try again.';
  });
  ACT.signout = async () => { await fetch('/api/users/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {}); location.href = '/portal/login'; };

  /* ── Overlays and events ── */
  function modal(html, cls = '') { $('#modal').innerHTML = `<div class="scrim" data-a="scrim"><div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div></div>`; }
  const closeModal = () => { $('#modal').innerHTML = ''; };
  ACT.close = closeModal;
  ACT.scrim = (el, e) => { if (e.target === el) closeModal(); };
  addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; $('#toasts').append(t); setTimeout(() => t.remove(), 4200); }
  document.addEventListener('click', e => { const el = e.target.closest('[data-a]'); if (el && ACT[el.dataset.a]) ACT[el.dataset.a](el, e); });
  document.addEventListener('change', e => { const el = e.target.closest('[data-c]'); if (el && CHG[el.dataset.c]) CHG[el.dataset.c](el, e); });

  // Stay signed in while the portal is used: logins last 30 days, and an open portal renews its login.
  const renew = () => { if (!PV.preview) fetch('/api/users/refresh-token', { method: 'POST', credentials: 'same-origin' }).catch(() => {}); };
  renew(); setInterval(renew, 6 * 3600e3);

  render(); load();
})();
