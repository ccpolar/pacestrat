import { createHash } from 'crypto'
import { getPayload } from 'payload'

import config from '@payload-config'
import { hqFile } from '@/lib/hq-files'

export const dynamic = 'force-dynamic'

/* The online report a presentation-view email links to. The link carries a random
   token; only its SHA-256 is stored (hq-docs deck/<hash>, col "secret", never loaded
   into the workspace). The page draws the PACE deck from that period's saved daily
   numbers with hq/deck.js, the same code as the Report PDF in HQ, and offers the PDF. */

const HEAD = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' }
const js = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

async function page(deck: string, body: string, status = 200) {
  const tpl = (await hqFile('report.html'))!.body
  return new Response(tpl.replace('<!--DECK-->', () => deck).replace('<!--BODY-->', () => body), { status, headers: HEAD })
}
const gone = () => page('', '<div class="gone"><h1>This report link has expired</h1><p>Report links work for 90 days. Reply to the report email and your Pace team will send a fresh one.</p></div>', 404)

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(token)) return gone()
  const payload = await getPayload({ config })
  const hash = createHash('sha256').update(token).digest('hex')
  const res = await payload.find({ collection: 'hq-docs', where: { path: { equals: 'deck/' + hash } }, limit: 1, depth: 0, overrideAccess: true })
  const d = (res.docs[0] as unknown as { data?: Record<string, unknown> } | undefined)?.data
  if (!d || !(Date.parse(String(d.expires)) > Date.now())) return gone()

  const deckJs = (await hqFile('deck.js'))!.body.replace(/<\/script/gi, '<\\/script')
  const viewer = `
const D = window.DECK, R = repBuild(D), built = repSlides(R), slides = built.slides, $ = s => document.querySelector(s);
document.title = (D.c.name || 'Client') + ' · ' + D.title + ' · Pace';
$('#t').textContent = (D.c.name || 'Client') + ' · ' + D.title;
$('#p').textContent = rpD(R.from) + ' – ' + rpD(R.to, 1) + (D.preview ? ' · preview for the Pace team' : '');
$('#logo').outerHTML = WORDMARK;
const box = $('#deck'); box.innerHTML = '<style>' + REP_CSS + '</style>' + slides.map((s, i) => '<div class="slide">' + repFrame(R, s, i) + '</div>').join('');
const fit = () => document.querySelectorAll('.slide').forEach(el => { el.firstElementChild.style.transform = 'scale(' + el.clientWidth / 1920 + ')'; });
fit(); addEventListener('resize', fit);
$('#dl').onclick = async e => {
  const b = e.currentTarget; if (b.disabled) return; b.disabled = true;
  try {
    const font = await repFontCss(), imgs = [];
    for (let i = 0; i < slides.length; i++) { b.textContent = 'Slide ' + (i + 1) + ' of ' + slides.length; imgs.push(await repImage(repFrame(R, slides[i], i), font)); }
    const safe = s => String(s).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const name = safe(D.c.name || 'Client') + '_' + safe(D.title) + '_' + safe(rpD(R.from)) + '-' + safe(rpD(R.to)) + '_' + pd(R.to).getFullYear() + '.pdf';
    const url = URL.createObjectURL(repPdf(imgs, (D.c.name || 'Client') + ' — ' + D.title + ', ' + rpD(R.from) + ' – ' + rpD(R.to, 1)));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60e3); b.textContent = 'Download again';
  } catch (err) { console.error(err); b.textContent = 'Try Chrome or Edge for the PDF'; }
  b.disabled = false;
};`
  return page(`<script>${deckJs}</script><script>window.DECK=${js(d)}</script>`,
    `<div class="bar"><span id="logo"></span><div class="t"><b id="t"></b><small id="p"></small></div><button id="dl" type="button">Download PDF</button></div>
<div class="deck" id="deck"></div>
<p class="foot">Each platform credits itself for the orders it touched, so the same order can count on more than one channel. This link was sent to you by your Pace team and works until ${new Date(String(d.expires)).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}.</p>
<script>${viewer.replace(/<\/script/gi, '<\\/script')}</script>`)
}
