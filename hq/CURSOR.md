# Pace HQ

Pace's internal workspace at **pacestrat.com/hq**: overview, calendar with assignments, client hubs (assets, info, links, work), board, reports, integrations, team, roles and logins. Signed-in accounts only.

It started as a Claude artifact. The browser app is still plain HTML, CSS and JavaScript with no build step. It now runs on the site's own Next.js + Payload backend.

## Files

| File | What it is |
|---|---|
| `hq/index.html` | The app shell. The server writes who is signed in into `<!--PACE_ME-->`. |
| `hq/login.html` | The sign-in page at `/hq/login`. |
| `hq/styles.css` | All styles. Brand tokens are the `:root` block at the top. |
| `hq/app.js` | The whole app. Vanilla JS. |
| `hq/platform.js` | The only browser file that talks to the server. Gives `app.js` its five services. |
| `hq/data/live-export.json` | What was saved in the Claude version (the five roles). Loaded on the owner's first visit to an empty workspace. |
| `hq/data/example-workspace.json` | Example clients, team, assignments and numbers, for testing. |
| `src/app/(hq)/hq/**` | The routes: shell, login, the gated static files and `/hq/api/*`. |
| `src/lib/hq.ts` | Server rules: who can read and write what. |
| `src/lib/access.ts` | Admin vs Team accounts, shared with the site CMS. |

`hq/` is not in `public/`, so none of it is served to anyone who isn't signed in. `next.config.mjs` ships the folder with the functions that read it.

## Logins

Every login is a Payload user (`users` collection), the same accounts as `/admin`. The **Account type** field splits them:

* **Admin**: edits the website in `/admin` and owns Pace HQ (sees and changes everything there).
* **Team**: Pace HQ only. Sent to "unauthorized" at `/admin`, and blocked from site content in the API.
* **Client**: the client portal (`/portal`) only, for one client. Never an admin and never a Pace HQ user (`src/lib/access.ts`): every `/hq` page and API, uploads and the Claude connector refuse it, and `/hq` sends it on to `/portal`. Made and removed in HQ, never in `/admin`. See Client portal below.

New logins default to Team. Accounts that existed before HQ were set to Admin by the migration.

**Inviting someone:** in HQ, Team, add the teammate with their email, then click **Send invite**. That makes a Team login with a random password nobody knows, and emails them a one-time link (`/hq/welcome?t=…`, 7 days) where they choose their own password and land in HQ. If email isn't set up (see Email invites below) or sending fails, HQ shows the link and a welcome note to copy instead. A forgotten password works the same way: open **Set up login** on their card and **Send new password link**. No password is ever sent or shown.

A login is linked to a team seat when the seat's email matches the login's email, or when the owner links it by hand. A Team login with no seat sees only the team and roles, so it can pick a seat for the owner to confirm. It can't see any client data.

## How app.js talks to the server

`app.js` asks for five services with `window.claude.use(name)`, the interface from the artifact. `platform.js` provides them:

| Service | Backed by |
|---|---|
| `db` | `/hq/api/db`. GET returns every document the account may read, plus a `rev`. PUT writes one, DELETE removes one. POST (owner only) loads many at once. Other people's changes arrive by polling every 5 seconds while the tab is visible. |
| `user` | `window.PACE_ME`, `/hq/api/users` (names, search), `/hq/api/invite` (owner: create login and send a one-time set-password link), Payload's `PATCH /api/users/:id` (own password) and `/api/users/logout`. |
| `assets` | Uploads go to the private `hq-files` collection (R2 in production, `media/hq` locally). The app stores the id and opens `/hq/api/file/<id>`. |
| `mcp` | Windsor.ai, relayed through `/hq/api/windsor`. `null` until `WINDSOR_API_KEY` is set on the server. |
| `sample` | `null` for now. Ask Claude and "Draft with Claude" stay hidden. |

Keep this interface. New backend code goes in `platform.js` or server routes, never in `app.js`.

## Data model

Every document is a row in the hidden `hq-docs` collection: `path` (for example `clients/nightshift`), `col` and `data` (JSON). Its REST API is closed. Only `/hq/api/*` reads and writes it.

| Path | Fields |
|---|---|
| `team/{id}` | `name`, `role` (job title), `roleId`, `email` (login email), `invitedAt`, `uid` (linked account id, optional), `order` |
| `roles/{id}` | `name`, `desc`, `order`, `perms` with eleven booleans: `tasks, ownTasks, clients, assets, removeClients, perf, money, reports, integrations, ai, portal` |
| `people/{accountId}` | A teammate's own profile: `member` (team id), `name`, `photo` (hq-files id), `joinedAt`, `updatedAt` |
| `claims/{accountId}` | A seat request: `member`, `at` |
| `clients/{id}` | `name, industry, status, lead, team[], channels[], since, budget, goalRoas, feePct, site, accounts{}, brief{}, notes, contacts[], assets[], links[], onboarding[]` |
| `tasks/{id}` | `title, client, type, date, who[], status, note` |
| `reports/{id}` | `client, name, cadence, next, to[], sections[], on` |
| `integrations/{id}` | `status, steps{}, note`. `integrations/windsor` also has `accounts, fields, lastSync, lastResult` |
| `ctodo/{id}` | A client to-do: `cid, title, note, due, done, doneAt, doneBy, by (seat), at` |
| `metrics/{clientId}` | `start, days, ch{ meta, google, pinterest, ... : { s[], r[], o[] } }, syncedAt` |

Documents with `example: true` are example data, removed by **Clear examples**.

## Who can do what (enforced in `src/lib/hq.ts`)

* **Owner** (Admin account): everything.
* `team`, `roles`: owner only.
* `claims/{id}`, `people/{id}`: only your own account id.
* `clients`: needs `clients`. With only `assets`, you can change a client's assets list and nothing else. Deleting needs `removeClients`.
* `tasks`: `tasks` for anything. With only `ownTasks`, you can update assignments you're on, but not reassign or delete them.
* `reports`: `reports`. `integrations` and `metrics`: `integrations`.
* `ctodo` (client to-dos): `clients`. Client logins (`/hq/api/portal`): `portal`.
* No roles at all means every linked teammate can do everything, same as the app.
* Reading: every linked teammate reads the whole workspace. `perf` and `money` are hidden by the page, not the server. Strip those fields in `readable()` if that matters.

## Phones and tablets

At 860px and under the sidebar is hidden behind a bottom tab bar (Overview, Calendar, Clients, Board, More) and a slim top bar with search. "More" slides the sidebar up as a sheet. The page scrolls as a document, not inside `.panel`. At 640px and under:

* The calendar renders as a list of days (`.agenda`), not the month or week grid.
* The board shows one status at a time, switched with `.lanes`.
* Tables inside `.tw` become stacked rows. `labelTables()` copies each column heading onto its cells as `data-l`, so new tables get this for free. The permission matrix is hidden; role cards list their permissions instead.
* Modals open as bottom sheets with the Save row pinned.

Use `PHONE` (640px) and `TOUCH` (no hover, or a coarse pointer) in app.js when markup or copy has to differ. Drag and drop doesn't work on touch screens, so copy there says "tap". Check new screens at 390px and 360px.

## Claude connector (MCP)

Teammates add Pace HQ to their own Claude app (Settings → Connectors → Add custom connector, URL `https://<site>/hq/mcp`) and use it on their own Claude plan. No Anthropic API key is involved. HQ is both the MCP server and the OAuth 2.1 server that signs Claude in. The steps are shown in HQ under Settings → Claude.

* `src/app/(hq)/hq/mcp/route.ts`: the MCP endpoint (Streamable HTTP, stateless JSON, no SSE). Without a valid token it answers 401 with `WWW-Authenticate: Bearer resource_metadata=…`, which starts Claude's sign-in.
* `src/lib/hq-mcp.ts`: the tools (`hq_overview`, `list_clients`, `get_client`, `list_assignments`, `create_assignment`, `update_assignment`, `list_kill_list`, `add_kill_item`, `update_kill_item`, `update_client`). Every read and write goes through `canWrite`/`hasPerm` in `src/lib/hq.ts`, so Claude can do exactly what the person can. Budgets and fees need `money`, performance and reports need `perf`. Add a tool there, not a new route. Whenever the app gains a new kind of thing (like the Kill List), give the connector tools for it too, or Claude can't see it. Kill List tools follow the app's rules: only the people a to-do is for check it off, and with several people each checks off their own part.
* `src/app/(hq)/.well-known/…`: discovery (RFC 9728 protected resource, RFC 8414 authorization server).
* `src/app/(hq)/hq/oauth/{register,authorize,token}`: dynamic client registration, the sign-in and Allow page (`hq/consent.html`), and code and refresh exchange. PKCE S256 is required. Only Claude's callbacks are accepted: `https://*.claude.ai`, `https://*.claude.com` and `http://localhost` (Claude Code).
* `src/lib/hq-oauth.ts`: client ids, codes and tokens are HMAC signed with `PAYLOAD_SECRET` (rotating it signs everyone out of Claude). Each approved connection is an `hq-docs` row at `oauth/<id>` with col `oauth`. `loadDocs` only reads workspace collections, so these never reach the browser. Access tokens last an hour, refresh tokens rotate on every use and expire after 90 days unused. Codes are single use: a replayed code deletes its connection.
* `/hq/api/connections`: list and disconnect (your own; the owner sees and can cut everyone's). Deleting the row cuts Claude off at its next request.
* Who may connect: the owner, and linked teammates whose role has **Ask Claude** (`ai`). Checked when signing in, on every refresh and on every tool call, so turning the permission off stops Claude straight away.
* Dates in tools use `HQ_TIMEZONE` (default America/New_York).

## Local development

`npm run dev`, then open `http://localhost:3000/hq` and sign in with your `/admin` login. On an empty workspace the owner's first visit loads `data/live-export.json`.

Owner console helpers: `paceDev.loadExample()` replaces the workspace with the example one, `paceDev.loadLive()` adds the live export, `paceDev.dump()` shows everything.

If the local dev schema push makes an existing login a Team account, set it back to Admin in `/admin`, Users, or in SQLite: `update users set account_type='admin'`.

## Windsor.ai

`src/app/(hq)/hq/api/windsor/route.ts` holds the key (`WINDSOR_API_KEY`, server only) and answers the three calls the Integrations page makes through `mcp.callTool('Windsor.ai', …)`: `get_connectors` (Meta, Google Ads and Pinterest accounts, from `account_id,account_name` over the last year), `get_fields` (`/{connector}/fields`), `get_data` (`/{connector}` with `select_accounts`, `date_from`, `date_to`). Running it needs the `integrations` permission. A Windsor call slower than 18s answers `{ status: 'pending' }` and the page asks again. A field setting may list several Windsor fields with commas; each is pulled separately and summed. Pinterest counts checkouts from clicks and views: `total_click_checkout,total_view_checkout` and their `_value` fields. Never `transactions` / `transactionrevenue` / `conversions` for Pinterest: in Windsor those count every Pinterest Tag event (page visits, add to carts), which put Pinterest ROAS in the hundreds. `windsorFields` (hq-windsor.ts, used by the hourly sync and reports) and `wFields` (app.js) swap a saved all-events setting for the checkout fields; the hourly sync saves the swap. Synced numbers land in `metrics/{clientId}` and everyone sees them.

Hourly sync: `netlify/functions/hq-windsor.mts` runs at half past every hour and calls `/hq/api/windsor/run` (same PAYLOAD_SECRET token as the report run). `src/lib/hq-windsor-sync.ts` does what Sync now does (`ACT.wSync`; keep the two in step): 180 days to yesterday in `integrations/windsor.tz` (saved by the last manual sync; New York if none), every client matched to a loaded account, written to `metrics/{clientId}` with other channels kept and shifted. It has a 20s budget; a platform Windsor is still preparing is left as it was and picked up next hour (Windsor caches the work). Each run is recorded on `integrations/windsor.lastAuto` (`at, ok, clients, rows, waiting[], errors[], error`), shown on the Integrations card when something needs a word; a run that wrote numbers also sets `lastSync`.

## Google Calendar

`src/lib/hq-gcal.ts` copies every calendar item (`tasks/{id}` with a date, from 60 days back on, never samples) to a "Pace HQ" Google calendar as an all-day event: "Client · Title" (✓ when done), type, status, assignees, notes and a link back. Assigned teammates' emails are added as guests (`sendUpdates=none`, so no invite emails), which puts the item on their own calendars. One-way: edits made in Google are replaced.
- Setup: a Google Cloud OAuth client (Web application) with redirect `https://www.pacestrat.com/hq/api/gcal/callback`, in Netlify env as `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`. Scope is `calendar.app.created`: the app can only touch the calendar it made.
- Connect: `/hq/api/gcal/connect` (integrations permission; random state in a 10-minute cookie) → Google → `/hq/api/gcal/callback`, which stores the refresh token AES-GCM encrypted at `gcal/token` (col `secret`, with the account email and calendar id), makes the calendar, copies what it can, and returns to `#integrations?gcal=<outcome>` (read by `route()` into `GUI.back`).
- Pushes: `syncSoon` runs after every save through `/hq/api/db` and the Claude connector (`next/server` `after`). `netlify/functions/hq-gcal.mts` runs at quarter past each hour (`/hq/api/gcal/run`, cron token) as a backstop, also catching client renames and team email changes. Event ids are `hq` + sha256 of the task id, so pushes are safe to repeat; `gcal/state` (secret) keeps a fingerprint per task to skip unchanged ones.
- `POST /hq/api/gcal { action: 'sync' | 'disconnect' }`. Disconnect revokes the token at Google and deletes `gcal/*`; the calendar stays in Google. `integrations/gcal` holds only status, email and `lastSync` / `lastResult`.
- Tests: `GOOGLE_OAUTH_BASE`, `GOOGLE_TOKEN_URL`, `GOOGLE_REVOKE_URL`, `GOOGLE_CALENDAR_BASE` point at a stand-in Google outside production.

## Klaviyo (direct, not through Windsor)

Windsor’s plan allows three connectors (Meta, Pinterest, Google), so Klaviyo uses each client’s own read-only private key. `src/app/(hq)/hq/api/klaviyo/route.ts` checks a key with Klaviyo (it must read Metrics), then stores it AES-GCM encrypted (key derived from `PAYLOAD_SECRET`) in `hq-docs` at `klaviyo/{clientId}`, col `secret`. `loadDocs` never reads that col, so neither the page nor the Claude connector can see keys; the page only gets the last four characters. Sync posts `/api/metric-aggregates` on the store’s “Placed Order” metric (Shopify’s first), `sum_value` and `count` by day, grouped by `$attributed_message`, and drops rows with no message (orders Klaviyo didn’t earn). It lands as the `klaviyo` channel in `metrics/{clientId}` with source `klaviyo`, lined up with the Windsor channels already there. Klaviyo has no spend, so it never counts toward ROAS (see `OWNED`). `KLAVIYO_API_BASE` points the route at a stand-in Klaviyo for tests, outside production only. Needs the `integrations` permission.

## Needs attention, per client

`clientAlerts(c, full)` is the one place alerts for a client are worked out. The Overview calls it for every client and shows pacing, ROAS drop, ROAS goal and unmapped accounts. The client page’s Needs attention tab calls it with `full` and adds that client’s overdue and due-soon assignments, reports due in two days, unfinished onboarding, sample or stale (over 3 days) numbers, and any ad channel with spend but no orders this week. `ALERT_GATE` hides each kind from roles without the permission behind it. Each item opens what it’s about: the assignment, Performance (filtered to the channel), Work, Reports or Integrations.

## Client report PDF

The deck code lives in `hq/deck.js` (loaded before `app.js`, and also by the public report page), built from `repBuild({ c, m, chans, from, to, pfrom, pto, unit, rolling })` so it covers 7/30-day downloads and weekly, monthly, quarterly and yearly reports.

**Report PDF** on a client page (needs `perf` and synced numbers) builds the PACE client deck from the team’s `pace-client-report` skill: 1920×1080 slides, red cover and close, dark body slides, the skill’s type scale, colours and footer. The sections are summary, key metrics (12 rows at most), day by day (an SVG chart of revenue vs ad spend), one slide per ad channel, Klaviyo, six callouts (WIN / WATCH / ACTION NEEDED, at the skill’s 15% threshold), what’s next, then the close. It covers the last 7 or 30 days against the period before, from `metrics/{clientId}`, which keeps 60 days. The copy is generated from the numbers under the skill’s standing rules: never suggest pausing, move budget “in steps” and “with your approval”, and make no claims the numbers can’t back. Goals, pacing and fees never go in the deck; the modal shows them as internal notes. All of it lives in `hq/app.js` (`repData`, `repStory`, `repSlides`). Each slide is serialized as XHTML into an SVG `foreignObject`, with Inter Tight inlined as a data URL, drawn to a canvas at 4K (3840×2160, the SVG sized at 2× with the 1920×1080 layout as its viewBox so it renders sharp rather than scaling up), stored losslessly with Flate (JPEG only where CompressionStream is missing), and written by `repPdf` into a plain PDF of full-page images (1440×810 pt). Nothing is installed and nothing leaves the browser. The skill’s own pieces that need data HQ doesn’t sync yet (ad creatives, campaign tables, Pinterest pins, Klaviyo flow and campaign tables, Shopify store totals) aren’t in this deck.

## Top bar chip

At 860px and under, the chip in the top bar names the current section and opens `#pages-menu`, built in `drawPages()` from the visible sidebar links, so a hidden section (Reports without `perf`) is hidden there too.

## Desktop app

HQ installs as a desktop app (PWA). `/hq/manifest.webmanifest` and `/hq/sw.js` are public routes; icons are in `public/hq-app/`. The service worker caches nothing: it only answers a failed page load with an offline screen, so data is always live. app.js registers it with scope `/hq`, shows **Install desktop app** in the sidebar when Chrome or Edge offers install (`beforeinstallprompt`), sets the window title per page, and puts a badge on the app icon: your open Kill List items plus your assignments due today or late. Updates arrive with each deploy; nothing to reinstall. A window left open finds out too: `hqVersion()` (hq-files.ts) fingerprints index.html, app.js, platform.js and styles.css, the page gets it as `window.PACE_V`, and app.js asks `/hq/api/version` every 5 minutes and on focus. On a new release it reloads quietly if the window is in the background with nothing half typed, otherwise shows a Pace HQ has been updated · Reload bar.

## Person filter (under the logo)

A pill under the sidebar logo picks a teammate (`UI.scope`, kept in localStorage `pacehq.scope`, per browser). Then `clientList()` returns only clients where they are the account lead or on the account team, and `taskList()` only work on those clients plus anything assigned to them, so every page that reads those (Overview, Calendar, Clients, Board, Reports, alerts, nav counts) narrows with it. A second pill lists their clients. Pickers and lookups use `allClients()`, so a new assignment can still go to any client. A bar on each page says who you are filtered to, with Show everyone.

## Needs attention: ROAS floor

`clientAlerts` raises a red ROAS alert when a client's paid ROAS over the last 7 synced days is under `ROAS_FLOOR` (2.5x), with at least `ROAS_MIN_SPEND` ($100) spent that week; email-only clients never trip it. It replaces the week-over-week ROAS warning for that client. Alerts sort by level, then lowest ROAS first; the Overview card shows 7 with Show all (`UI.alAll`).

## Assignment type colors

Each type has one color (`TCOL` in app.js): Launch red, Creative purple, Media blue, Email & SMS teal, Report amber, Meeting pink, Admin grey. Calendar chips are tinted with it and carry a bar in it (`--tc`); a color key above the calendar (`.tkey`, `ACT.calType`) doubles as the type filter; board cards show a dot. Overdue is a red dot on the chip's corner. Google Calendar events get Google's nearest event color (`GCOLOR` in hq-gcal.ts). Change both maps together.

## Kill List

The page above Board (`#kill`): a shared team to-do list. Docs are `kill/{id}` = `{ text, who (list of team ids; older items hold one id as a string, read through kWho), by, at, done, doneAt, doneBy, doneWho, note }`. `note` is an optional description (2000 characters): added with + Details on the add form or in Edit, shown under the to-do with line breaks and clickable links (`killDesc`; text is escaped first), three lines until clicked (`UI.killOpen` remembers which are open across redraws). A to-do for two or more people shows a check per person (`kParts`, `CHG.killPart`): each ticks only their own, saved as `doneWho = { teamId: when }`, and `done` turns true once everyone has (an older item marked done without `doneWho` counts as everyone). Each row has Edit (`ACT.killEdit` → `FORMS.killEdit`: wording and who it's for; checks already made carry over to whoever stays, a to-do whose remaining people have all checked off becomes killed, adding someone reopens it) and Delete. `canWrite` enforces the checks: nobody can add or remove anyone else's check (removing a person from the to-do is an edit, not a check), and with two or more people `done` must match everyone having checked. The app badge counts only to-dos where your own part is open (`kOwes`). Anyone with a team seat can add, check off, delete and clear, whatever their role (`canWrite` case `kill`; the app gates it with the `seat` need). Accounts without a seat are refused.

## Email invites

`src/lib/hq-mail.ts` sends through Resend's REST API when `RESEND_API_KEY` and `HQ_MAIL_FROM` are set (server env, the sender on a domain verified in Resend). Invite tokens are 32 random bytes; only their SHA-256 is stored, in hq-docs at `invite/<hash>` with `col: 'secret'`, so the workspace never loads them. A newer link for the same email replaces the old one, using it deletes it, and expired ones are deleted when tried. `/hq/welcome` (`hq/welcome.html`) reads the token, `POST /hq/api/invite/accept` sets the password (Team logins only, never admin ones), then the page signs in through `/api/users/login`.

## Date ranges

The Overview and client pages each have a range picker (`period('ov')`, `period('cl')`, kept in localStorage `pacehq.range`): last 7/14/30/90 days, month to date, last month, custom. Ranges end yesterday and compare with the same number of days before (last month with the month before). `kpP`, `seriesP` and `rollupP` index the daily arrays by date; `gapNote` says when the synced numbers don't cover the range. Windsor and Klaviyo syncs keep 180 days (`WDAYS`).

## Client Integrations and Meta ads tabs

Client pages have an Integrations tab (Meta, Google, Pinterest through Windsor: connected, mapped but not synced, ID not found, or missing; Klaviyo from `linked` on `GET /hq/api/klaviyo`; TikTok and YouTube have no sync yet). Clients with a Meta account ID get a Meta ads tab: `GET /hq/api/meta?client&from&to` (perf permission) pulls ad sets and ads from Windsor's facebook connector, using the purchase and revenue fields set on the Integrations page, plus a thumbnail and preview link field when Windsor offers one. Cached 10 minutes per client and range.


Meta ads and Netlify time limit: `/hq/api/meta` waits on Windsor at most 19 seconds (Netlify ends requests at 26). If Windsor is still preparing, the route answers `202 { pending: true }`. The tab (`metaLoad`) asks again every 2.5 seconds for up to three minutes, showing how long it has been working, and Windsor answers from its cache once ready. The fields list (for creative pictures) gets 4 seconds and keeps loading in the background for next time.

Meta ads kept warm (`src/lib/hq-meta-ads.ts`): every finished pull is saved as a `secret` doc `metaads/<client>/<from>_<to>`, shared by all server instances (an in-memory cache was per instance, so the tab often started cold). `/hq/api/meta` answers from a saved pull at once, with `stale: true` when it is over two hours old; the page shows it and `metaBg` fetches `fresh=1` behind it. `netlify/functions/hq-meta-warm.mts` calls `/hq/api/meta/warm` (cron token) at :05, :20, :35 and :50: for every non-paused client with a Meta account it asks Windsor once for the last 30 days (the default range), so Windsor starts preparing big accounts and the next run collects them; pulls are redone after 90 minutes, and saved pulls whose range ended over a week ago are deleted. The hourly Windsor sync (daily numbers) does not fetch ad-level data.

Creative pictures: each Top creatives card shows the ad's picture (Windsor's `thumbnail_url`, a Facebook CDN image; videos give their cover frame). The `.crv .th` box is positioned and the image absolutely fills it: with the old grid centering the image shrank to 0x0 and lazy loading never fetched it. Class names are `crv`, `crvs`, `crv-n` and `crv-big` on purpose: ad blockers hide anything classed `ad` or `ads`, which left the cards blank. Clicking a picture (`ACT.adView`, reading `AD_SHOWN`) opens it large with its numbers and an "Open the ad on Facebook" link.

Top creatives PDF: a "Top creatives" button in the client header and "Top 10 report" on the Meta ads tab (`ACT.crRep`/`crGo`) build a PDF in the client report style (`crSlides` in deck.js: cover, totals of the ten, two slides of five with pictures, a table). It uses the client page's range and the same ranking as the tab (`adRank`/`adFloor`). Pictures come through `/hq/api/meta/img?u=` (perf permission, fbcdn.net over https only, no redirects, 12 MB cap), because Facebook's image servers don't let pages read their pictures, and are shrunk to 640px.
## Scheduled report emails

`reports/{id}` = `{ client, name, cadence (weekly|monthly|quarterly|yearly), next, to[], sections[], note, tz, on, lastSent, history[] }`. `netlify/functions/hq-reports.mts` runs hourly and calls `/hq/api/reports/run` with a token derived from PAYLOAD_SECRET. `src/lib/hq-reports.ts` sends every switched-on report whose `next` has come, once it's 8am in its `tz`: weekly covers the 7 days before the send date, the others the previous calendar month, quarter or year, each against the period before. Numbers come fresh from Windsor and Klaviyo for exactly that period (synced numbers if a platform fails and they cover it; otherwise the send fails, is recorded on the report, and retries next hour). A sent report moves `next` on one cadence. Replies go to the account lead. The Reports page has Preview (the real email, nothing sent) and Send now (doesn't move the schedule) through `POST /hq/api/reports`.

Each report has a style, `view`: **stat** (the numbers in the email) or **presentation** (the email adds a button to the full PACE deck). A presentation send saves that period’s daily numbers at `deck/<sha256 of a random token>` (`col: secret`, never loaded into the workspace) and links `/report/<token>` (`src/app/(hq)/report/[token]/route.ts`, `hq/report.html`), which draws the deck with `hq/deck.js` and offers the PDF in the browser. Sent links last 90 days, preview links one day; the hourly run deletes expired ones. The deck never shows goals, fees or pacing.

## New and existing clients, and the ROAS floor on client pages

The Clients page has two add buttons. **New client** saves `isNew: true` and `addedAt` (today), with the onboarding checklist and status Onboarding. **Existing client** saves `isNew: false`, status Active and no checklist. A new client wears a "New client" mark (`newTag`) on its card, its list row and its page for its first 30 days (`NEW_DAYS`), then the mark goes away. Existing clients, and clients from before this, never show it. The notification reads "New client: X" or "Client added: X".

The Clients page has its own date range (`period('cls')`). It drives a quick look (ad spend, revenue, blended ROAS, and how many clients are under 2.5x) plus the Spend and ROAS on every card and row. A client under the ROAS floor (`lowRoas`: the same 7-day test as the red alert, under 2.5x on at least $100) gets a red card or row with the reason, and a red notice at the top of its page linking to Performance.

## Notifications (the bell)

The bell beside the wordmark (sidebar on desktop, top bar on phones) opens a panel with All and Unread tabs and a person filter. Clicking a notification opens its page and marks it read. The dot beside each one toggles read or unread, and the panel also has Mark all read and Clear read. **Push:** "Turn on notifications for this device" subscribes the browser to Web Push (`src/lib/hq-push.ts`, `/hq/api/push`). That works on Android, on desktop, and on iPhone or iPad (iOS 16.4+) once Pace HQ is on the Home Screen. In a Safari tab the button explains how to get it there. The VAPID keys are made on first use and kept at `push/vapid` (`col: secret`, private key sealed). Each device is stored at `push/sub/<hash>`, sealed. Every new unread notification is pushed to the devices of the person it is for, and a device the push service reports gone (404/410) is deleted. Only the browsers' push services are accepted as endpoints. The service worker shows each push (`push` in `src/app/(hq)/hq/sw.js/route.ts`), and clicking one focuses the app and posts `{ hqGo: href }`. Without push, a new notification shows as a toast while the app is in front. A hidden app does not poll.

Each notification is the document `inbox/{id}` = `{ to (team id), kind, title, sub, href, at, by, about[], read }`. The server writes them in `src/lib/hq-notify.ts`, after the response. **Everyone on the team hears about everything.** Each event is written once per seat and worded for that reader ("Olive assigned you and Kai", "You assigned yourself"). The person who made the change gets their copy already read, so it never counts as new, unless they gave the work to themselves (an assignment, a Kill List to-do, a client lead or team spot: events with `assign: true`). Then their copy is new and pushed like anyone's, and everyone else reads it as "Olive took on Note to self" rather than "Olive assigned Olive". `by` is who made the change, and `about` is who it concerns: the people on an assignment or to-do, a client's lead and team, the new lead. The panel's person filter (Everyone, You, each teammate) shows the notifications where that person is `by` or in `about`. `readable()` sends each person only their own copies, owners included, and `canWrite()` lets that person change only `read` or delete one. `POST /hq/api/inbox` `{ read: true }` or `{ clear: true }` handles them all at once. Each person keeps the newest 150, at most 60 days old. The owner's bulk replace in the db route leaves inbox documents alone.

What makes a notification (`about` in brackets):
- **Assignments.** Created [the people on it]. People added [those added]. Date moved [the people on it]. Set to In review [the people on it and the client's lead]. Set to Done [the people on it]. Deleted [the people who were on it].
- **Kill List.** Added [the people it's for]. People added [those added]. Done [whoever added it and the people it's for].
- **Clients.** New client [its lead and team]. New lead [the lead]. Someone added to the client's team [that person].
- **ROAS.** After each hourly Windsor sync (`notifyRoas`), using the same test as the red alert (7-day paid ROAS under 2.5x on at least $100), when a client drops under and again when it's back over [the client's lead and team]. `notify/roas` (`col: secret`) remembers which clients are under, so nobody hears twice.
- **Reports.** Sent, or failed to send [the client's lead and team]. A failed Send now is unread for whoever pressed it too.

**Discord.** With `DISCORD_WEBHOOK_URL` set on Netlify, every event is also posted once to that Discord channel (`src/lib/hq-discord.ts`). Posts are worded for the team as a whole ("Olive assigned Sam and Kai") and link into HQ. Mentions are switched off, so nothing can ping @everyone. The URL is a secret: it stays in the environment and never goes into the workspace, the repo or a response. The Integrations page shows whether it is set and has Send a test message (`/hq/api/discord`, integrations permission). A Discord failure is logged and never blocks saving.

Hooks: the db route PUT and DELETE, and `save()` in `hq-mcp.ts`, call `notifyChange`. `syncWindsor` calls `notifyRoas`. `sendReport` calls `notifyReport`. A new rule goes in `notesFor()`.

## Client portal

Clients sign in at `/portal/login` and see one client: theirs. Code: `src/lib/hq-portal.ts` (rules and the field-by-field view), `src/app/(hq)/portal/*` (page, sign-in, welcome, `/portal/api/data|todo|meta|file`), `hq/portal.html` + `hq/portal.js` (the page; shares `deck.js` and `styles.css`).

* **Which client:** kept server-side at `portal/<user id>` = `{ cid, email, name, by, at, joined, seen }` (col `secret`, never in the workspace, not editable through `/hq/api/db`). One client per login.
* **What they see** (`portalView`): name, industry, channels, ROAS goal, brand brief, assets, links, numbers (never sample ones), their to-dos, the lead's name, and a Top ads page (the same Meta pull as HQ, saved pulls first). Never notes, budget, fee, pacing, account IDs, contacts, onboarding, assignments, other clients or the team. Uploaded assets open through `/portal/api/file/<id>`, and `hq-files` read access lets a client login open only files on its own client's Assets list. Add a field to the portal only by adding it in `portalView`.
* **Team side:** each client has a **Client portal** tab (to-dos, logins, "See what they see") and **Client logins** (`#logins`) lists all of them. Inviting makes a client login with a random password and emails a one-time `/portal/welcome?t=…` link (invite kind `portal`, worded for the client); without email set up, the link is shown to pass on. Resend makes a new link (a new-password email once they've joined). Remove deletes the account, its link and any waiting link. An email that is a team or admin login can't be a client login, and a client login can't be invited as a teammate.
* **To-dos:** the team adds them in HQ (`clients` permission); the client checks them off in the portal (`/portal/api/todo`, only its own client's), and the client's lead and team plus whoever added it get a notification.
* **Preview:** `/portal?as=<client id>` for an HQ account with `perf` shows exactly the client's portal, read only.
* **Login/welcome pages** are HQ's `login.html`/`welcome.html`, reworded by `portalAuthPage` (`window.PACE_PORTAL` sends them to `/portal`).
* **Database:** the `client` account type is migration `20261212_120000_client_portal` (adds the enum value; `scripts/migrate.mjs` checks it landed).

## Next steps

1. **Ask Claude inside HQ**: the in-app drawer still needs `/hq/api/claude` calling the Anthropic API with a server key (billed per use), plus `sample(input, { onText })` in `platform.js`. Teammates can already use HQ from their own Claude through the connector above.
2. Optional: push updates over Server-Sent Events instead of polling.

## Copy rules

No em dashes, en dashes or spaced hyphens as separators in anything a user reads. "Page owner" is fine and means an Admin account.

## Load speed

* App files are cached per release, never across one. The `/hq` page writes `?v=<hqVersion()>` onto `styles.css`, `platform.js`, `deck.js` and `app.js`; `[file]/route.ts` answers a matching `v` with `private, max-age=31536000, immutable`, anything else with `no-cache`. A deploy changes the fingerprint, so the page asks for new URLs and nobody runs old code; the service worker still caches nothing. If you add a file to the app, add it to `hqVersion()` and to the page's rewrite, or it won't update after a deploy.
* The workspace starts loading in `<head>` (`window.PACE_DB0`, injected by the `/hq` route) while the files load; `platform.js` uses it for the first load.
* The 5-second change check (`GET /hq/api/db?rev=`) uses `quickRev`: the count of workspace docs, the latest `updatedAt`, and the account's id and `updatedAt`. Any add, edit or delete moves it. Only then is the workspace loaded and filtered. Never write hq-docs rows without Payload (it keeps `updatedAt`), or open windows won't see the change.
