/* The PACE client report deck, shared by Pace HQ (the Report PDF download) and the
   public report page clients open from a presentation-view email (/report/<token>).
   Plain functions over plain data: no workspace, no network except the font. */
'use strict';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CHN = { meta: 'Meta', google: 'Google', tiktok: 'TikTok', pinterest: 'Pinterest', klaviyo: 'Klaviyo', youtube: 'YouTube' };
const arr = v => Array.isArray(v) ? v : [];
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addD = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fD = (s, o = { month: 'short', day: 'numeric' }) => isDate(s) ? pd(s).toLocaleDateString('en-US', o) : '';
const WORDMARK = '<svg class="wm" viewBox="1130.94 516.80 611.56 117.28" fill="currentColor" role="img" aria-label="Pace"><path d="M1691.90 543.53L1691.90 516.86L1588.56 516.86L1564.52 516.86L1561.89 516.86L1561.89 634.05L1588.56 634.05L1588.56 634.01L1691.90 634.01L1691.90 607.33L1588.56 607.33L1588.56 588.79L1691.90 588.79L1691.90 562.12L1588.56 562.12L1588.56 543.53L1691.90 543.53"/><path d="M1548.25 607.33L1444.91 607.33L1444.91 543.53L1548.25 543.53L1548.25 516.86L1444.91 516.86C1430.18 516.86 1418.24 528.80 1418.24 543.53L1418.24 607.37C1418.24 622.10 1430.18 634.05 1444.91 634.05L1444.91 634.01L1548.25 634.01L1548.25 607.33"/><path d="M1157.61 543.57H1234.29V581.83H1157.61ZM1130.94 516.90L1130.94 634.09L1157.61 634.09L1157.61 608.51L1234.28 608.51C1249.02 608.51 1260.96 596.56 1260.96 581.83L1260.96 543.57C1260.96 528.84 1249.02 516.90 1234.28 516.90L1130.94 516.90"/><path d="M1377.91 516.82L1274.59 516.90L1274.59 543.57L1377.93 543.57L1377.93 574.80L1334.05 574.80C1301.27 574.81 1274.69 601.33 1274.59 634.09L1301.27 634.09C1301.36 616.09 1316.03 601.48 1334.05 601.48L1377.93 601.48L1377.93 634.05L1404.60 634.05L1404.60 543.49C1404.60 528.75 1392.65 516.80 1377.91 516.82"/><path d="M1733.00 540.58C1732.45 541.52 1731.80 542.30 1731.04 542.92C1730.27 543.54 1729.41 544.02 1728.46 544.35C1727.50 544.69 1726.51 544.85 1725.50 544.85C1723.97 544.85 1722.60 544.58 1721.39 544.04C1720.18 543.50 1719.14 542.76 1718.28 541.82C1717.42 540.88 1716.76 539.77 1716.30 538.50C1715.84 537.23 1715.61 535.87 1715.61 534.44C1715.61 532.97 1715.83 531.60 1716.27 530.33C1716.72 529.06 1717.36 527.96 1718.19 527.03C1719.01 526.11 1720.03 525.38 1721.24 524.84C1722.45 524.29 1723.82 524.02 1725.35 524.02C1726.40 524.02 1727.41 524.18 1728.39 524.50C1729.36 524.82 1730.23 525.28 1730.99 525.89C1731.75 526.49 1732.39 527.25 1732.90 528.16C1733.41 529.06 1733.74 530.12 1733.90 531.33L1729.32 531.33C1729.06 530.41 1728.60 529.65 1727.93 529.04C1727.26 528.44 1726.32 528.13 1725.11 528.13C1723.46 528.13 1722.21 528.73 1721.36 529.92C1720.52 531.12 1720.10 532.62 1720.10 534.44C1720.10 535.30 1720.21 536.11 1720.43 536.88C1720.65 537.64 1720.98 538.31 1721.41 538.88C1721.84 539.46 1722.37 539.91 1722.99 540.24C1723.61 540.58 1724.30 540.75 1725.07 540.75C1726.24 540.75 1727.21 540.44 1727.96 539.84C1728.70 539.23 1729.16 538.42 1729.32 537.40L1734.10 537.40C1733.90 538.58 1733.54 539.64 1733.00 540.58M1713.34 539.48C1713.96 541.02 1714.82 542.37 1715.92 543.52C1717.02 544.66 1718.32 545.57 1719.83 546.24C1721.35 546.91 1723.00 547.24 1724.78 547.24C1726.56 547.24 1728.21 546.91 1729.72 546.24C1731.24 545.57 1732.54 544.66 1733.64 543.52C1734.74 542.37 1735.60 541.02 1736.22 539.48C1736.84 537.93 1737.15 536.30 1737.15 534.58C1737.15 532.86 1736.84 531.23 1736.22 529.69C1735.60 528.14 1734.74 526.79 1733.64 525.65C1732.54 524.50 1731.24 523.59 1729.72 522.92C1728.21 522.26 1726.56 521.92 1724.78 521.92C1723.00 521.92 1721.35 522.26 1719.83 522.92C1718.32 523.59 1717.02 524.50 1715.92 525.65C1714.82 526.79 1713.96 528.14 1713.34 529.69C1712.71 531.23 1712.40 532.86 1712.40 534.58C1712.40 536.30 1712.71 537.93 1713.34 539.48M1708.44 527.68C1709.36 525.53 1710.63 523.65 1712.24 522.04C1713.85 520.43 1715.73 519.17 1717.88 518.24C1720.03 517.32 1722.33 516.86 1724.78 516.86C1727.23 516.86 1729.53 517.32 1731.68 518.24C1733.83 519.17 1735.71 520.43 1737.32 522.04C1738.93 523.65 1740.19 525.53 1741.12 527.68C1742.04 529.83 1742.50 532.13 1742.50 534.58C1742.50 537.04 1742.04 539.34 1741.12 541.49C1740.19 543.64 1738.93 545.51 1737.32 547.10C1735.71 548.69 1733.83 549.94 1731.68 550.83C1729.53 551.72 1727.23 552.16 1724.78 552.16C1722.33 552.16 1720.03 551.72 1717.88 550.83C1715.73 549.94 1713.85 548.69 1712.24 547.10C1710.63 545.51 1709.36 543.64 1708.44 541.49C1707.51 539.34 1707.05 537.04 1707.05 534.58C1707.05 532.13 1707.51 529.83 1708.44 527.68"/></svg>';
const OWNED = ['klaviyo'];

/* ── Client report PDF ──────────────────────────────────────────────────
   The PACE client report deck (from the pace-client-report skill: 1920×1080
   slides, red cover and close, dark body slides, the same type scale and
   colours), filled from the numbers synced into HQ for the last 7 or 30 days
   against the period before. Each slide is drawn in the browser and written
   into a PDF here, so nothing new is installed and no data leaves the page.
   The skill's standing rules apply to the copy: never suggest pausing ads,
   budget moves happen "in steps" and "with your approval", no claims the
   numbers can't back, and internal facts (goals, fees, pacing) stay out of
   the deck: they show in HQ only. */
const RP = { RED: '#EF4136', DARK: '#171717', LIGHT: '#F5F3EF', SOFT: '#B8B5B0', MUTED: '#8a8784', RULE: '#333333', GREEN: '#4CC37A', AMBER: '#E8A33D' };

/* numbers */
const rp$ = n => '$' + Math.round(n).toLocaleString('en-US');
const rp$2 = n => '$' + (+n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rpN = n => Math.round(n).toLocaleString('en-US');
const rpX = n => (+n || 0).toFixed(2) + 'x';
const rpChg = (a, b) => !b ? (a ? 'New' : '—') : (a - b) / b >= 0 ? '+' + Math.round((a - b) / b * 100) + '%' : '−' + Math.abs(Math.round((a - b) / b * 100)) + '%';
const rpD = (s, y) => fD(s, y ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' });
const rpUp = (a, b) => b ? (a - b) / b : 0;

/* Everything the deck needs, from daily numbers (m = { start, days, ch }) and the period.
   unit: week | month | quarter | year. rolling: the last N days (the HQ download), not a calendar period. */
function repBuild({ id, c, m, chans, from, to, pfrom, pto, unit, rolling, sample }) {
  const ix = s => Math.round((pd(s) - pd(m.start)) / 864e5), a = ix(from), b = ix(to), pa = ix(pfrom), pb = ix(pto), n = b - a + 1;
  const val = (k, f, i) => +arr((m.ch[k] || {})[f])[i] || 0;
  const sumCh = (k, x, y) => { const t = { s: 0, r: 0, o: 0 }; for (let i = x; i <= y; i++) { t.s += val(k, 's', i); t.r += val(k, 'r', i); t.o += val(k, 'o', i); } return t; };
  const ch = {}; chans.forEach(k => { ch[k] = { cur: sumCh(k, a, b), prev: sumCh(k, pa, pb), d: Array.from({ length: n }, (_, j) => ({ s: val(k, 's', a + j), r: val(k, 'r', a + j), o: val(k, 'o', a + j) })) }; });
  const paid = chans.filter(k => !OWNED.includes(k)), email = chans.filter(k => OWNED.includes(k));
  const tot = (list, w) => list.reduce((t, k) => ({ s: t.s + ch[k][w].s, r: t.r + ch[k][w].r, o: t.o + ch[k][w].o }), { s: 0, r: 0, o: 0 });
  const days = Array.from({ length: n }, (_, j) => { const date = iso(addD(pd(from), j)); let s = 0, r = 0, o = 0, er = 0;
    paid.forEach(k => { s += ch[k].d[j].s; r += ch[k].d[j].r; o += ch[k].d[j].o; }); email.forEach(k => { er += ch[k].d[j].r; }); return { date, s, r, o, er, all: r + er }; });
  // Chart bars: days up to a month, weeks up to a quarter, months beyond.
  const size = n <= 31 ? 'day' : n <= 100 ? 'week' : 'month', bars = [];
  days.forEach((d, j) => { const dt = pd(d.date), k = size === 'day' ? j : size === 'week' ? Math.floor(j / 7) : dt.getFullYear() * 12 + dt.getMonth(); let x = bars[bars.length - 1];
    if (!x || x.k !== k) { x = { k, date: d.date, s: 0, all: 0 }; bars.push(x); } x.s += d.s; x.all += d.all; });
  bars.forEach((x, i) => { const dt = pd(x.date); x.label = size === 'month' ? dt.toLocaleDateString('en-US', { month: 'short' }) : size === 'week' ? dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : n === 7 ? dt.toLocaleDateString('en-US', { weekday: 'short' }) + ' ' + dt.getDate() : (i === 0 || dt.getDate() === 1 ? dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : String(dt.getDate())); });
  return { id, c, m, n, nm: rolling ? n + ' days' : unit, chans, paid, email, ch, days, bars, ads: { cur: tot(paid, 'cur'), prev: tot(paid, 'prev') }, mail: { cur: tot(email, 'cur'), prev: tot(email, 'prev') },
    from, to, pfrom, pto, sample: !!sample, unit };
}

/* the deck's building blocks, after deck_template.py */
const rHead = (k, t) => `<p style="font-size:24px;color:${RP.RED};letter-spacing:2px;text-transform:uppercase">${k}</p><h2 style="font-size:84px;font-weight:500;letter-spacing:-3.5px;line-height:1.0;text-transform:uppercase;margin-top:-8px">${t}</h2>`;
const rTile = (v, l, red, size = 72, sub = '') => `<div style="display:flex;flex-direction:column;gap:8px;border-top:1px solid ${RP.RULE};padding-top:20px"><p style="font-size:${size}px;font-weight:500;letter-spacing:-2.5px;line-height:1;color:${red ? RP.RED : RP.LIGHT}">${v}</p><p style="font-size:20px;text-transform:uppercase;letter-spacing:1px;color:${RP.LIGHT}">${l}</p><p style="font-size:19px;color:${RP.SOFT}">${sub}</p></div>`;
const rP = t => `<p style="font-size:26px;line-height:1.42;color:${RP.LIGHT}">${t}</p>`;
const rNote = t => `<p style="font-size:17px;color:${RP.MUTED};line-height:1.4">${t}</p>`;
const rTbl = (h, rows, cols, fs = 22) => `<div style="display:grid;grid-template-columns:${cols};font-size:${fs}px">${h.map(x => `<div style="font-size:15px;color:${RP.MUTED};text-transform:uppercase;letter-spacing:1px;padding:0 0 10px 0;border-bottom:1px solid #555">${x}</div>`).join('')}${rows.map(r => r.map(([v, st]) => `<div style="padding:11px 0;border-bottom:1px solid ${RP.RULE};${st || ''}">${v}</div>`).join('')).join('')}</div>`;
const rTiles = (list, size = 72) => `<div style="display:grid;grid-template-columns:repeat(${list.length},1fr);gap:40px">${list.map(([v, l, red, sub]) => rTile(v, l, red, size, sub)).join('')}</div>`;
const S_ = `color:${RP.SOFT}`, G_ = `color:${RP.GREEN};font-weight:600`, AM_ = `color:${RP.AMBER};font-weight:600`, RD_ = `color:${RP.RED};font-weight:600`;
/* Change, coloured from the client's side: up is good unless it's a cost. */
const rChgSt = (a, b, costly, neutral) => { if (neutral || !b) return S_; const d = (a - b) / b; if (Math.abs(d) < 0.03) return S_; const good = costly ? d < 0 : d > 0; return good ? G_ : Math.abs(d) > 0.15 ? RD_ : AM_; };

function rChart(R) {
  const W = 1664, H = 470, padL = 90, padB = 54, padT = 46, n = R.bars.length, raw = Math.max(1, ...R.bars.map(d => Math.max(d.all, d.s)));
  const p10 = 10 ** Math.floor(Math.log10(raw / 4)), stepV = [1, 2, 2.5, 5, 10].map(x => x * p10).find(x => x * 4 >= raw), maxV = stepV * 4 * 1.06;
  const step = (W - padL) / n, bw = Math.min(42, step * 0.36), y = v => padT + (H - padT - padB) * (1 - v / maxV);
  const ticks = [0, 1, 2, 3, 4].map(i => stepV * i);
  const peaks = [...R.bars.map((d, i) => [d.all, i])].sort((a, b) => b[0] - a[0]).slice(0, n > 7 ? 3 : 2).filter(p => p[0] > 0).map(p => p[1]);
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">`;
  ticks.forEach(t => { s += `<line x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="#333" stroke-width="1.2"/><text x="${padL - 14}" y="${y(t) + 6}" text-anchor="end" font-size="17" fill="#888">${rp$(t)}</text>`; });
  R.bars.forEach((d, i) => { const cx = padL + step * i + step / 2;
    s += `<rect x="${cx - bw}" y="${y(d.all)}" width="${bw}" height="${Math.max(0, y(0) - y(d.all))}" fill="${RP.RED}"/><rect x="${cx}" y="${y(d.s)}" width="${bw}" height="${Math.max(0, y(0) - y(d.s))}" fill="#7a7a7a"/>`;
    const lbl = d.label;
    s += `<text x="${cx}" y="${H - padB + 30}" text-anchor="middle" font-size="${n <= 14 ? 19 : 15}" fill="#ddd">${lbl}</text>`;
    if (peaks.includes(i)) s += `<text x="${cx - bw / 2}" y="${y(d.all) - 10}" text-anchor="middle" font-size="18" fill="#fff">${rp$(d.all)}</text>`; });
  s += `<rect x="${padL}" y="4" width="16" height="16" fill="${RP.RED}"/><text x="${padL + 26}" y="18" font-size="18" fill="#ddd">${R.email.length && R.paid.length ? 'Revenue, ads + email' : 'Revenue'}</text>`;
  if (R.paid.length) s += `<rect x="${padL + 280}" y="4" width="16" height="16" fill="#7a7a7a"/><text x="${padL + 306}" y="18" font-size="18" fill="#ddd">Ad spend</text>`;
  return s + '</svg>';
}

/* What the numbers say, in the skill's voice. */
function repStory(R) {
  const A = R.ads.cur, Ap = R.ads.prev, E = R.mail.cur, Ep = R.mail.prev, all = A.r + E.r, allP = Ap.r + Ep.r, roas = A.s ? A.r / A.s : 0, roasP = Ap.s ? Ap.r / Ap.s : 0;
  const cpa = A.o ? A.s / A.o : 0, cpaP = Ap.o ? Ap.s / Ap.o : 0, U = R.unit, nm = R.nm;
  const paidRows = R.paid.map(k => { const c = R.ch[k].cur, p = R.ch[k].prev; return { k, name: CHN[k] || k, ...c, roas: c.s ? c.r / c.s : 0, roasP: p.s ? p.r / p.s : 0, p }; });
  const ranked = paidRows.filter(x => x.s > 0).sort((a, b) => b.roas - a.roas), best = ranked[0], worst = ranked[ranked.length - 1];
  const bestDay = [...R.days].sort((a, b) => b.all - a.all)[0];
  const share = all ? E.r / all : 0, dAll = rpUp(all, allP);
  const trend = (a, b) => !b ? `with nothing to compare in the ${nm} before` : Math.abs(rpUp(a, b)) < 0.03 ? `about level with the ${nm} before` : rpUp(a, b) > 0 ? `up ${Math.round(rpUp(a, b) * 100)}% on the ${nm} before` : `down ${Math.round(-rpUp(a, b) * 100)}% on the ${nm} before`;
  const cover = allP && dAll > 0.15 ? ['Revenue', 'up ' + Math.round(dAll * 100) + '%'] : allP && dAll < -0.15 ? (roasP && roas > roasP * 1.15 ? ['Sharper', 'returns'] : ['A quieter', U]) : ['Holding', 'steady'];
  const sumHead = !allP ? (R.paid.length ? `${rp$(all)} in ${nm}` : 'Email at work') : dAll > 0.15 ? `${Math.round(dAll * 100)}% more revenue` : dAll < -0.15 ? `Down ${Math.round(-dAll * 100)}%, with next steps` : 'Steady as it goes';
  const keyHead = !A.s ? 'The numbers side by side' : rpUp(A.s, Ap.s) > 0.1 && rpUp(A.r, Ap.r) > 0.1 ? 'More spend, more sales' : roasP && roas > roasP * 1.1 ? 'More back per ad dollar' : roasP && roas < roasP * 0.9 ? 'Returns came in lower' : 'Steady returns';
  const calls = [], add = (k, t, b) => { if (calls.length < 6 && !calls.some(x => x[1] === t)) calls.push([k, t, b]); };
  if (allP && dAll > 0.15) add('WIN', `Revenue up ${Math.round(dAll * 100)}%`, `${rp$(all)} vs ${rp$(allP)} in the ${nm} before.`);
  if (roasP && A.s && rpUp(roas, roasP) > 0.15) add('WIN', `ROAS up to ${rpX(roas)}`, `From ${rpX(roasP)}, on ${rp$(A.s)} of ad spend.`);
  if (cpaP && cpa && rpUp(cpa, cpaP) < -0.15) add('WIN', 'Orders cost less', `${rp$2(cpa)} per order, down from ${rp$2(cpaP)}.`);
  if (best && best.o > 0) add('WIN', `${best.name} at ${rpX(best.roas)}`, `${rp$(best.r)} from ${rpN(best.o)} orders on ${rp$(best.s)}.`);
  if (E.r && share >= 0.2) add('WIN', 'Email and SMS pulled weight', `${rp$(E.r)}, ${Math.round(share * 100)}% of revenue, credited to Klaviyo campaigns and flows.`);
  if (bestDay && bestDay.all > 0) add('WIN', `${rpD(bestDay.date)} led the ${U}`, `${rp$(bestDay.all)} in revenue${bestDay.o ? ` and ${rpN(bestDay.o)} orders from ads` : ''}.`);
  paidRows.filter(x => x.s > 0 && !x.o).forEach(x => add('ACTION NEEDED', `${x.name}: spend, no orders`, `${rp$(x.s)} spent with no orders credited. Creative and audiences need a fresh look.`));
  if (allP && dAll < -0.15) add('WATCH', `Revenue down ${Math.round(-dAll * 100)}%`, `${rp$(all)} vs ${rp$(allP)} in the ${nm} before.`);
  if (roasP && A.s && rpUp(roas, roasP) < -0.15) add('WATCH', `ROAS down to ${rpX(roas)}`, `From ${rpX(roasP)} in the ${nm} before.`);
  if (cpaP && cpa && rpUp(cpa, cpaP) > 0.15) add('WATCH', 'Orders cost more', `${rp$2(cpa)} per order, up from ${rp$2(cpaP)}.`);
  paidRows.filter(x => x.o && x.roas < 1).forEach(x => add('WATCH', `${x.name} under 1x`, `${rp$(x.r)} back on ${rp$(x.s)}.`));
  if (R.email.length && E.r && share < 0.1) add('WATCH', 'Email has room to grow', `${Math.round(share * 100)}% of revenue came from Klaviyo.`);
  if (Ep.r && rpUp(E.r, Ep.r) > 0.15) add('WIN', `Klaviyo up ${Math.round(rpUp(E.r, Ep.r) * 100)}%`, `${rp$(E.r)} vs ${rp$(Ep.r)}.`);
  if (Ap.o && rpUp(A.o, Ap.o) > 0.15) add('WIN', `Orders up ${Math.round(rpUp(A.o, Ap.o) * 100)}%`, `${rpN(A.o)} orders from ads vs ${rpN(Ap.o)}.`);
  if (A.s) add('WATCH', `Spend ${Math.abs(rpUp(A.s, Ap.s)) < 0.03 || !Ap.s ? 'held' : rpUp(A.s, Ap.s) > 0 ? 'up ' + Math.round(rpUp(A.s, Ap.s) * 100) + '%' : 'down ' + Math.round(-rpUp(A.s, Ap.s) * 100) + '%'}`, `${rp$(A.s)} on ads this ${U}${Ap.s ? `, vs ${rp$(Ap.s)}` : ''}.`);
  paidRows.filter(x => x.s > 0 && x.o).forEach(x => add(x.roasP && x.roas < x.roasP * 0.97 ? 'WATCH' : 'WIN', `${x.name} at ${rpX(x.roas)}`, `${rp$(x.r)} from ${rpN(x.o)} orders on ${rp$(x.s)}${x.roasP ? `, vs ${rpX(x.roasP)} before` : ''}.`));
  if (E.r && share >= 0.1) add('WIN', `Email and SMS at ${Math.round(share * 100)}%`, `${rp$(E.r)} credited to Klaviyo campaigns and flows.`);
  if (cpa) add(cpaP && cpa > cpaP * 1.03 ? 'WATCH' : 'WIN', `${rp$2(cpa)} per order`, cpaP ? `vs ${rp$2(cpaP)} in the ${nm} before.` : `${rpN(A.o)} orders on ${rp$(A.s)} of spend.`);
  if (A.o) add(Ap.o && A.o < Ap.o * 0.97 ? 'WATCH' : 'WIN', `${rpN(A.o)} orders from ads`, Ap.o ? `vs ${rpN(Ap.o)} in the ${nm} before.` : `at ${rp$2(A.o ? A.r / A.o : 0)} an order.`);
  const next = [], nx = (t, b) => { if (next.length < 5) next.push([t, b]); };
  if (best && worst && best !== worst && best.roas > worst.roas * 1.2) nx(`Move budget toward ${best.name}`, `${best.name} returned ${rpX(best.roas)} and ${worst.name} ${rpX(worst.roas)}. Shift spend in steps toward ${best.name}, with your approval.`);
  else if (best && best.roas >= 1 && (!best.roasP || best.roas >= best.roasP * 0.95)) nx(`Scale ${best.name} in steps`, `Returns held at ${rpX(best.roas)} on ${rp$(best.s)}. Raise the budget gradually, with your approval.`);
  paidRows.filter(x => x.roasP && x.roas < x.roasP * 0.85).slice(0, 1).forEach(x => nx(`Refresh ${x.name} creative`, `Returns moved from ${rpX(x.roasP)} to ${rpX(x.roas)}. New creative and angles to lift them back.`));
  paidRows.filter(x => x.s > 0 && !x.o).slice(0, 1).forEach(x => nx(`Rework ${x.name} creative and audiences`, `${rp$(x.s)} spent without an order. Test new creative and audiences before adding budget.`));
  if (cpaP && cpa && rpUp(cpa, cpaP) > 0.15) nx('Bring cost per order back down', `${rp$2(cpa)} per order vs ${rp$2(cpaP)}. Tighten audiences and lean on the ads that convert.`);
  if (R.email.length) nx(share < 0.15 ? 'Build out email and SMS flows' : 'Keep growing the list', share < 0.15 ? `Klaviyo made ${Math.round(share * 100)}% of revenue. Flows like abandoned cart and browse abandonment catch buyers the ads already found.` : `Klaviyo made ${rp$(E.r)}, ${Math.round(share * 100)}% of revenue. More sign-ups before the next push grow it further.`);
  if (A.o) nx('Bring back recent shoppers', `${rpN(A.o)} orders came from ads this ${U}. Retarget recent visitors and buyers into the next ${U}.`);
  if (next.length < 3 && A.s) nx('Keep testing creative', `Fresh creative each ${U} keeps returns from fading as the same people see the ads.`);
  const after = addD(pd(R.to), 1), nextHead = R.unit === 'week' ? 'Into next week' : R.unit === 'quarter' ? `Into Q${Math.floor(after.getMonth() / 3) + 1}` : R.unit === 'year' ? `Into ${after.getFullYear()}` : after.getDate() === 1 ? 'Into ' + after.toLocaleDateString('en-US', { month: 'long' }) : 'The month ahead';
  return { all, allP, roas, roasP, cpa, cpaP, share, best, bestDay, paidRows, cover, sumHead, keyHead, calls, next, nextHead, trend };
}

/* The slides, in the skill's order. Channels without numbers are left out. */
function repSlides(R) {
  const T = repStory(R), A = R.ads.cur, Ap = R.ads.prev, E = R.mail.cur, Ep = R.mail.prev, prevLbl = rpD(R.pfrom) + ' – ' + rpD(R.pto), curLbl = rpD(R.from) + ' – ' + rpD(R.to);
  const chNames = R.chans.map(k => CHN[k] || k).join(' + '), out = [], add = (body, red, style = '') => out.push([body, !!red, style]);
  const cName = esc(R.c.name || 'Client');
  add(`<div style="flex:1"></div><p style="font-size:32px;color:${RP.DARK};text-transform:uppercase;letter-spacing:2px">${cName} · ${esc(chNames)} · ${rpD(R.from)} – ${rpD(R.to, 1)}</p>${R.sample ? `<p style="font-size:28px;color:${RP.DARK};font-weight:600;letter-spacing:1px">SAMPLE NUMBERS, NOT REAL RESULTS</p>` : ''}<h1 style="font-size:200px;font-weight:500;line-height:0.92;letter-spacing:-8px;text-transform:uppercase;color:${RP.DARK}">${esc(T.cover[0])}<br/>${esc(T.cover[1])}</h1>`, true, 'gap:40px');

  // 1 Summary
  const t4 = [[rp$(T.all), R.paid.length && R.email.length ? 'Revenue, ads + email' : 'Revenue', true, T.allP ? rpChg(T.all, T.allP) + ' vs the previous ' + R.nm : '']];
  if (R.paid.length) t4.push([rp$(A.s), 'Ad spend', false, Ap.s ? rpChg(A.s, Ap.s) + ' vs ' + prevLbl : ''], [rpX(T.roas), 'Return on ad spend', false, `${rp$(A.r)} from ads`]);
  if (R.email.length) t4.push([rp$(E.r), 'Email + SMS revenue', false, T.all ? Math.round(T.share * 100) + '% of revenue, via Klaviyo' : '']);
  else if (R.paid.length) t4.push([rpN(A.o), 'Orders from ads', false, A.o ? rp$2(T.cpa) + ' per order' : '']);
  const p1 = `From ${rpD(R.from)} to ${rpD(R.to)}, ${R.paid.length && R.email.length ? 'ads and email' : R.paid.length ? 'the ads' : 'email and SMS'} brought in ${rp$(T.all)}, ${T.trend(T.all, T.allP)}.${A.s ? ` For every dollar spent on ads, the ads brought back ${rp$2(T.roas)}.` : ''}`;
  const p2 = [T.best ? `${T.best.name} led the ads with ${rp$(T.best.r)} at ${rpX(T.best.roas)}.` : '', T.bestDay && T.bestDay.all ? `The best day was ${rpD(T.bestDay.date)}, with ${rp$(T.bestDay.all)}.` : '', R.email.length && E.r ? `Email and SMS added ${rp$(E.r)}, ${Math.round(T.share * 100)}% of the total.` : ''].filter(Boolean).join(' ');
  const bold = [...T.paidRows.filter(x => x.s || x.r).map(x => `${x.name} ${rpN(x.o)} order${x.o === 1 ? '' : 's'} at ${rpX(x.roas)}`), ...(R.email.length ? [`email + SMS ${rp$(E.r)}`] : [])];
  const pin = R.paid.includes('pinterest') ? ' Pinterest uses 30-day click / engagement / view attribution.' : '';
  const srcNote = `${R.paid.length ? 'Ad platforms' + (R.email.length ? ' through Windsor.ai, Klaviyo direct' : ' through Windsor.ai') : 'Klaviyo, campaigns and flows'}, ${curLbl} vs ${prevLbl}. Each platform credits itself, so the same order can count twice.${pin}`;
  add(`${rHead('1.0 — Summary', esc(T.sumHead))}${rTiles(t4)}<div style="display:grid;grid-template-columns:1fr 1fr;gap:64px">${rP(p1)}${rP(p2 || '&#160;')}</div>${bold.length ? rP('<b>' + bold.join(', ').replace(/, ([^,]*)$/, bold.length > 1 ? ', and $1' : ', $1') + '.</b>') : ''}${rNote(srcNote)}`, false, 'gap:40px');

  // 2 Key metrics, 12 rows at most
  const rows = [], row = (l, a, b, fmt, costly, neutral) => rows.length < 12 && rows.push([[l, ''], [b == null ? '—' : fmt(b), S_], [fmt(a), ''], [rpChg(a, b), rChgSt(a, b, costly, neutral)]]);
  if (R.paid.length) { row('Ad spend', A.s, Ap.s, rp$2, false, true); row('Revenue from ads', A.r, Ap.r, rp$2); row('Return on ad spend', T.roas, T.roasP, rpX); row('Orders from ads', A.o, Ap.o, rpN); row('Cost per order', T.cpa, T.cpaP, rp$2, true); row('Average order', A.o ? A.r / A.o : 0, Ap.o ? Ap.r / Ap.o : 0, rp$2); }
  if (R.email.length) { row('Email + SMS revenue', E.r, Ep.r, rp$2); row('Email + SMS orders', E.o, Ep.o, rpN); }
  if (R.paid.length && R.email.length) row('Total revenue', T.all, T.allP, rp$2);
  if (R.paid.length > 1) T.paidRows.forEach(x => row(`${x.name} spend`, x.s, x.p.s, rp$2, false, true));
  add(`${rHead('2.0 — Key metrics', esc(T.keyHead))}${rTbl(['Metric', prevLbl, curLbl, 'Change'], rows, '1.6fr 1fr 1fr 1fr', 21)}`, false, 'gap:24px');

  // 3 Day by day
  let phases;
  if (R.n === 7 && R.unit === 'week') {
    const by = [...R.days].sort((a, b) => b.all - a.all), we = R.days.filter(d => [0, 6].includes(pd(d.date).getDay())), wd = R.days.filter(d => ![0, 6].includes(pd(d.date).getDay()));
    const sum = l => l.reduce((t, d) => ({ all: t.all + d.all, s: t.s + d.s, o: t.o + d.o }), { all: 0, s: 0, o: 0 });
    const line = (lbl, l) => { const t = sum(l); return `<b>${lbl}:</b> ${rp$(t.all)}${t.o ? ` with ${rpN(t.o)} orders from ads` : ''}${t.s ? ` on ${rp$(t.s)} of spend` : ''}.`; };
    phases = [line(`Best day, ${pd(by[0].date).toLocaleDateString('en-US', { weekday: 'long' })} ${rpD(by[0].date)}`, [by[0]]), line(`Slowest, ${pd(by[6].date).toLocaleDateString('en-US', { weekday: 'long' })} ${rpD(by[6].date)}`, [by[6]]), we.length ? line('Weekend', we) : '', line(`Weekdays, ${wd.length} days`, wd)].filter(Boolean);
  } else {
    // A quarter reads by month, a year by quarter, a month in four stretches.
    const keyOf = R.n > 100 ? (d => pd(d.date).getFullYear() * 4 + Math.floor(pd(d.date).getMonth() / 3)) : R.n > 40 ? (d => pd(d.date).getFullYear() * 12 + pd(d.date).getMonth()) : null, groups = [];
    if (keyOf) R.days.forEach(d => { const k = keyOf(d), g = groups[groups.length - 1]; if (g && g.k === k) g.l.push(d); else groups.push({ k, l: [d] }); });
    else { const cuts = [0, 7, 14, 22, R.n]; cuts.slice(0, 4).forEach((x, i) => groups.push({ l: R.days.slice(x, cuts[i + 1]) })); }
    phases = groups.filter(g => g.l.length).slice(-4).map(({ l }) => { const t = l.reduce((a, d) => ({ all: a.all + d.all, s: a.s + d.s, o: a.o + d.o, r: a.r + d.r }), { all: 0, s: 0, o: 0, r: 0 });
      return `<b>${rpD(l[0].date)} – ${rpD(l[l.length - 1].date)}:</b> ${rp$(t.all)}${t.o ? ` from ${rpN(t.o)} ad orders` : ''}${t.s ? ` at ${rpX(t.r / t.s)}` : ''}.`; });
  }
  add(`${rHead('3.0 — Day by day', esc(T.bestDay && T.bestDay.all ? rpD(T.bestDay.date) + ' was the high point' : 'Day by day'))}${rChart(R)}<div style="display:grid;grid-template-columns:repeat(${phases.length},1fr);gap:44px">${phases.map(rP).join('')}</div>`, false, 'gap:26px');

  // 4 One slide per ad channel
  let sec = 4;
  T.paidRows.filter(x => x.s || x.r || x.o).forEach(x => {
    const cpo = x.o ? x.s / x.o : 0, cpoP = x.p.o ? x.p.s / x.p.o : 0, aov = x.o ? x.r / x.o : 0, aovP = x.p.o ? x.p.r / x.p.o : 0;
    const r = [['Spend', x.s, x.p.s, rp$2, false, true], ['Revenue', x.r, x.p.r, rp$2], ['Orders', x.o, x.p.o, rpN], ['Return on ad spend', x.roas, x.roasP, rpX], ['Cost per order', cpo, cpoP, rp$2, true], ['Average order', aov, aovP, rp$2]]
      .map(([l, a, b, f, c, n]) => [[l, ''], [f(b), S_], [f(a), ''], [rpChg(a, b), rChgSt(a, b, c, n)]]);
    const head = x.o ? `${x.name} at ${rpX(x.roas)}` : `${x.name}, building`;
    const note = { meta: 'Meta Ads, default attribution, synced through Windsor.ai.', google: 'Google Ads conversions, synced through Windsor.ai.', pinterest: 'Pinterest Ads, synced through Windsor.ai. 30-day click / engagement / view attribution, which credits more orders than Meta\'s window.' }[x.k] || `${x.name}, synced through Windsor.ai.`;
    add(`${rHead(`${sec++}.0 — ${esc(x.name)}`, esc(head))}${rTiles([[rp$(x.r), 'Revenue', true, `${rpN(x.o)} orders`], [rpX(x.roas), 'Return on ad spend', false, `${rp$2(x.s)} spend`], [x.o ? rp$2(cpo) : '—', 'Cost per order', false, cpoP ? 'was ' + rp$2(cpoP) : ''], [x.o ? rp$2(aov) : '—', 'Average order', false, curLbl]], 64)}${rTbl(['Metric', prevLbl, curLbl, 'Change'], r, '1.6fr 1fr 1fr 1fr', 21)}${rNote(note)}`, false, 'gap:30px');
  });

  // Klaviyo
  if (R.email.length) {
    const k = R.ch.klaviyo || { d: [] }, rpo = E.o ? E.r / E.o : 0, rpoP = Ep.o ? Ep.r / Ep.o : 0;
    const bestE = [...R.days].sort((a, b) => b.er - a.er)[0];
    const r = [['Attributed revenue', E.r, Ep.r, rp$2], ['Orders', E.o, Ep.o, rpN], ['Revenue per order', rpo, rpoP, rp$2]].map(([l, a, b, f]) => [[l, ''], [f(b), S_], [f(a), ''], [rpChg(a, b), rChgSt(a, b)]]);
    add(`${rHead(`${sec++}.0 — Klaviyo`, esc(T.all && T.share >= 0.2 ? `Email and SMS made ${Math.round(T.share * 100)}%` : `${rp$(E.r)} from email and SMS`))}${rTiles([[rp$(E.r), 'Attributed revenue', true, Ep.r ? rpChg(E.r, Ep.r) + ' vs ' + prevLbl : ''], [rpN(E.o), 'Orders', false, 'credited to campaigns and flows'], [E.o ? rp$2(rpo) : '—', 'Revenue per order', false, rpoP ? 'was ' + rp$2(rpoP) : ''], [T.all ? Math.round(T.share * 100) + '%' : '—', 'Share of revenue', false, bestE && bestE.er ? 'best day ' + rpD(bestE.date) : '']], 64)}${rTbl(['Metric', prevLbl, curLbl, 'Change'], r, '1.6fr 1fr 1fr 1fr', 21)}${rNote('Klaviyo Placed Order, revenue credited to campaigns and flows, synced direct from Klaviyo. Klaviyo\'s attribution window overlaps with the ad platforms.')}`, false, 'gap:30px');
  }

  // Callouts, 3×2
  const WW = T.calls.map(([k, t, b]) => `<div style="display:flex;flex-direction:column;gap:10px;border-top:1px solid ${RP.RULE};padding-top:18px"><p style="font-size:19px;color:${k === 'WIN' ? RP.GREEN : k.startsWith('ACTION') ? RP.RED : RP.AMBER};font-weight:600;letter-spacing:1px">${k}</p><p style="font-size:28px;font-weight:600;line-height:1.15">${esc(t)}</p><p style="font-size:21px;color:${RP.SOFT};line-height:1.4">${esc(b)}</p></div>`).join('');
  if (WW) add(`${rHead(`${sec++}.0 — Callouts`, 'What\'s working, what to watch')}<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:34px 48px">${WW}</div>`, false, 'gap:36px');

  // What's next
  const RR = T.next.map(([t, b], i) => `<div style="display:flex;gap:32px;border-top:1px solid ${RP.RULE};padding-top:16px"><p style="width:80px;font-size:44px;font-weight:500;color:${RP.RED};line-height:1">${String(i + 1).padStart(2, '0')}</p><div style="flex:1;display:flex;flex-direction:column;gap:6px"><p style="font-size:30px;font-weight:600">${esc(t)}</p><p style="font-size:24px;color:${RP.SOFT};line-height:1.35">${esc(b)}</p></div></div>`).join('');
  if (RR) add(`${rHead(`${sec++}.0 — What's next`, esc(T.nextHead))}<div style="display:flex;flex-direction:column;gap:14px">${RR}</div>`, false, 'gap:36px');

  // Close
  const FT = [[rp$(T.all), 'Revenue']]; if (R.paid.length) FT.push([rpX(T.roas), 'Return on ad spend'], [rpN(A.o), 'Orders from ads']); if (R.email.length) FT.push([rp$(E.r), 'Email + SMS revenue']);
  const fc = FT.slice(0, 4).map(([v, l], i) => `<div style="display:flex;flex-direction:column;gap:12px;border-top:${i ? 1 : 4}px solid ${RP.DARK};padding-top:22px;width:386px"><p style="font-size:68px;font-weight:500;letter-spacing:-2px;line-height:1;color:${RP.DARK}">${v}</p><p style="font-size:24px;color:${RP.DARK};text-transform:uppercase;letter-spacing:1px">${l}</p></div>`).join('');
  add(`<p style="font-size:24px;color:${RP.DARK};text-transform:uppercase;letter-spacing:2px;font-weight:500">${cName} · ${rpD(R.from)} – ${rpD(R.to, 1)}</p><div style="display:flex;gap:40px">${fc}</div><div style="flex:1"></div><h1 style="font-size:200px;font-weight:500;line-height:0.92;letter-spacing:-8px;text-transform:uppercase;color:${RP.DARK}">Keep<br/>the pace.</h1>`, true, 'gap:28px');
  return { slides: out, T };
}

/* Top creatives report: a cover, the ten's totals, two slides of five creatives with
   their pictures, and a table of all ten. R.ads is already ranked, each with .img (a data
   URL, or empty when the picture couldn't be fetched). */
const RANK_BY = { roas: 'ROAS', r: 'revenue', o: 'purchases', s: 'spend' };
function crSlides(R) {
  const out = [], add = (body, red, style = '') => out.push([body, !!red, style]), L = R.ads, cName = esc(R.c.name || 'Client');
  const T = L.reduce((a, x) => ({ s: a.s + x.s, r: a.r + x.r, o: a.o + x.o }), { s: 0, r: 0, o: 0 }), roas = x => (x.s ? x.r / x.s : 0);
  const rankNote = R.by === 'roas' ? `Ranked by return on ad spend among creatives that spent at least ${rp$(R.floor)}; below that they follow by revenue.` : `Ranked by ${RANK_BY[R.by] || 'revenue'}.`;
  add(`<div style="flex:1"></div><p style="font-size:32px;color:${RP.DARK};text-transform:uppercase;letter-spacing:2px">${cName} · Meta · ${rpD(R.from)} – ${rpD(R.to, 1)}</p><h1 style="font-size:200px;font-weight:500;line-height:0.92;letter-spacing:-8px;text-transform:uppercase;color:${RP.DARK}">Top ${L.length}<br/>creatives</h1>`, true, 'gap:40px');
  const share = R.all.s ? Math.round(T.s / R.all.s * 100) : 0, best = L[0];
  add(`${rHead('1.0 — The top ' + L.length, `${rp$(T.r)} from ${L.length} creatives`)}${rTiles([[rp$(T.r), 'Revenue', true, R.all.r ? Math.round(T.r / R.all.r * 100) + '% of all Meta revenue' : ''], [rp$(T.s), 'Ad spend', false, share ? share + '% of all Meta spend' : ''], [rpX(roas(T)), 'Return on ad spend', false, R.all.s ? 'all Meta ads: ' + rpX(roas(R.all)) : ''], [rpN(T.o), 'Purchases', false, T.o ? rp$2(T.s / T.o) + ' per purchase' : '']])}${best ? rP(`<b>${esc(best.name || best.id)}</b> led with ${rp$(best.r)} in revenue at ${rpX(roas(best))} on ${rp$(best.s)} spend.`) : ''}${rNote(rankNote + ' Revenue and purchases are what Meta attributes, through Windsor.ai, out of ' + R.count + ' creatives that ran in this range.')}`, false, 'gap:40px');
  const card = (x, n) => `<div style="display:flex;flex-direction:column;gap:14px;min-width:0">${x.img ? `<img src="${x.img}" style="display:block;width:100%;height:300px;object-fit:cover;border-radius:14px;background:#262626"/>` : `<div style="height:300px;border-radius:14px;background:#262626;display:flex;align-items:center;justify-content:center;font-size:18px;color:${RP.MUTED};text-transform:uppercase;letter-spacing:1px">No preview</div>`}
    <p style="font-size:18px;color:${RP.RED};letter-spacing:2px">#${n}</p><p style="font-size:24px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:-8px">${esc(x.name || x.id)}</p>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px 16px;border-top:1px solid ${RP.RULE};padding-top:14px">${[[x.s ? rpX(roas(x)) : '—', 'ROAS', 1], [rp$(x.r), 'Revenue'], [rp$(x.s), 'Spend'], [rpN(x.o), 'Purchases']].map(([v, l, red]) => `<div><p style="font-size:34px;font-weight:500;letter-spacing:-1px;line-height:1;color:${red ? RP.RED : RP.LIGHT}">${v}</p><p style="font-size:15px;color:${RP.SOFT};text-transform:uppercase;letter-spacing:1px;margin-top:6px">${l}</p></div>`).join('')}</div></div>`;
  for (let i = 0; i < L.length; i += 5) {
    const part = L.slice(i, i + 5);
    add(`${rHead(`${2 + i / 5}.0 — Creatives ${i + 1}–${i + part.length}`, i ? 'The rest of the ten' : 'The best of the range')}<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:32px">${part.map((x, j) => card(x, i + j + 1)).join('')}</div>`, false, 'gap:40px');
  }
  const rows = L.map((x, i) => [[String(i + 1), S_], [esc(x.name || x.id), 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding-right:24px'], [rp$(x.s)], [rp$(x.r)], [x.s ? rpX(roas(x)) : '—', RD_], [rpN(x.o)], [x.o ? rp$2(x.s / x.o) : '—'], [x.i ? (x.c / x.i * 100).toFixed(2) + '%' : '—']]);
  add(`${rHead(`${2 + Math.ceil(L.length / 5)}.0 — All ten`, 'Side by side')}${rTbl(['#', 'Creative', 'Spend', 'Revenue', 'ROAS', 'Purchases', 'Per purchase', 'CTR'], rows, '50px 3fr 1fr 1fr 0.8fr 0.9fr 1fr 0.8fr', 20)}`, false, 'gap:24px');
  return out;
}

/* One slide as the template's .s/.c/.f frame */
function repFrame(R, [body, red, st], i) {
  const bg = red ? RP.RED : RP.DARK, fg = red ? RP.DARK : RP.LIGHT, rc = red ? '#c7271d' : RP.RULE;
  const y1 = pd(R.from).getFullYear(), y2 = pd(R.to).getFullYear();
  const foot1 = esc((R.c.name || 'Client').slice(0, 22)) + '<br/>' + (R.paid.length && R.email.length ? 'Paid + Klaviyo' : R.paid.length ? 'Paid media' : 'Klaviyo');
  const foot2 = rpD(R.from) + ' – ' + rpD(R.to) + '<br/>' + (y1 === y2 ? y2 : y1 + '–' + String(y2).slice(2)) + (R.sample ? ' · sample' : '');
  const logo = WORDMARK.replace('<svg class="wm"', `<svg style="height:28px;width:auto;display:block;color:${fg}"`);
  return `<div class="s" style="background:${bg};color:${fg}"><div class="c" style="border-color:${rc};${st}">${body}</div><div class="f" style="border-color:${red ? '#1a1a1a' : RP.RULE};color:${fg}">${logo}<p style="margin-left:72px;width:270px">${foot1}</p><p style="width:270px">${foot2}</p><p style="margin-left:auto">${String(i + 1).padStart(2, '0')}</p></div></div>`;
}
const REP_CSS = `*{margin:0;padding:0;box-sizing:border-box}.s{width:1920px;height:1080px;position:relative;overflow:hidden;font-family:"Inter Tight",Inter,system-ui,sans-serif;font-feature-settings:"tnum"}.c{position:absolute;left:128px;right:128px;top:72px;bottom:112px;border-top:1px solid;padding-top:60px;display:flex;flex-direction:column}.f{position:absolute;left:0;right:0;bottom:0;height:112px;border-top:1px solid;display:flex;align-items:center;padding:0 128px;font-size:22px;text-transform:uppercase;line-height:1.2}b{font-weight:600}`;

/* Slide → JPEG: the slide's HTML inside an SVG image, drawn on a canvas. The font goes in as data so the image needs nothing outside itself. */
let repFont = null;
async function repFontCss() {
  if (repFont !== null) return repFont;
  try { const b = await (await fetch('/fonts/inter-tight-latin.woff2')).blob(); const u = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
    repFont = `@font-face{font-family:"Inter Tight";src:url(${u}) format("woff2");font-weight:400 700}`; } catch (e) { repFont = ''; }
  return repFont;
}
/* Slides are drawn at twice their layout size, 3840×2160 (4K), and stored losslessly
   (Flate, like a PNG) so text and edges stay sharp. JPEG is only the fallback for
   browsers without CompressionStream. */
const REP_SCALE = 2, REP_W = 1920 * REP_SCALE, REP_H = 1080 * REP_SCALE;
async function repImage(html, font) {
  const host = document.createElement('div'); host.innerHTML = `<style>${font}${REP_CSS}</style>${html}`;
  const xhtml = new XMLSerializer().serializeToString(host);
  // The SVG's own size is 4K and its viewBox the 1920×1080 layout, so the slide is rendered at 4K, not scaled up afterwards.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${REP_W}" height="${REP_H}" viewBox="0 0 1920 1080"><foreignObject x="0" y="0" width="1920" height="1080">${xhtml}</foreignObject></svg>`;
  const img = new Image(); img.decoding = 'sync'; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode(); await new Promise(r => setTimeout(r, 60));
  const cv = document.createElement('canvas'); cv.width = REP_W; cv.height = REP_H; const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, REP_W, REP_H); await new Promise(r => setTimeout(r, 30)); ctx.drawImage(img, 0, 0, REP_W, REP_H);
  if (typeof CompressionStream === 'function') {
    const px = ctx.getImageData(0, 0, REP_W, REP_H).data, rgb = new Uint8Array(REP_W * REP_H * 3);
    for (let i = 0, j = 0; i < px.length; i += 4, j += 3) { rgb[j] = px[i]; rgb[j + 1] = px[i + 1]; rgb[j + 2] = px[i + 2]; }
    const z = await new Response(new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
    return { data: new Uint8Array(z), filter: 'FlateDecode' };
  }
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.95));
  return { data: new Uint8Array(await blob.arrayBuffer()), filter: 'DCTDecode' };
}
/* A PDF of full-page images, 1440×810 pt (the 1920×1080 layout at 96 dpi), each image 3840×2160. */
function repPdf(jpegs, title) {
  const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
  const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; put(`${n} 0 obj\n`); body(); put('\nendobj\n'); };
  put('%PDF-1.4\n'); put(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
  const n = jpegs.length, kids = jpegs.map((_, i) => `${4 + i * 3} 0 R`).join(' ');
  const pdfStr = s => '(' + String(s).replace(/[^\x20-\x7e]/g, '').replace(/[\\()]/g, m => '\\' + m) + ')';
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`));
  obj(3, () => put(`<< /Title ${pdfStr(title)} /Producer (Pace HQ) /Creator (Pace HQ client report) >>`));
  jpegs.forEach((j, i) => {
    const p = 4 + i * 3, c = p + 1, im = p + 2, cs = 'q 1440 0 0 810 0 0 cm /Im0 Do Q';
    obj(p, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1440 810] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${c} 0 R >>`));
    obj(c, () => put(`<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`));
    obj(im, () => { put(`<< /Type /XObject /Subtype /Image /Width ${REP_W} /Height ${REP_H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${j.filter} /Length ${j.data.length} >>\nstream\n`); put(j.data); put('\nendstream'); });
  });
  const total = 4 + n * 3, x = len;
  put(`xref\n0 ${total}\n0000000000 65535 f \n` + Array.from({ length: total - 1 }, (_, i) => String(offs[i + 1]).padStart(10, '0') + ' 00000 n \n').join(''));
  put(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${x}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

