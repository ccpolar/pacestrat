/* Build step: apply database migrations, and refuse to deploy if they didn't land.

   Why this exists: if anything ever ran Payload in dev mode against the
   production database, Payload leaves a "dev push" marker (a payload_migrations
   row with batch -1). After that, `payload migrate` stops to ask a yes/no
   question. A Netlify build can't answer, so it exits with success having done
   nothing, the build carries on, and new code goes live against an old schema.
   That took /admin down on 2026-12-01.

   So, on Postgres only:
   1. drop that marker row (only that row; nothing else is touched)
   2. run `payload migrate`
   3. check every migration file is recorded, and that the schema the code
      relies on is really there. Any miss fails the build, so the live site
      stays on the last good deploy. */
import { execSync } from 'node:child_process'
import { readdirSync } from 'node:fs'

import pg from 'pg'

const uri = process.env.DATABASE_URI || ''
const isPostgres = /^postgres(ql)?:\/\//.test(uri)

if (!isPostgres) {
  // Local SQLite: Payload's dev mode keeps the schema in step on its own.
  execSync('npx payload migrate', { stdio: 'inherit' })
  process.exit(0)
}

const client = new pg.Client({ connectionString: uri })
await client.connect()
const has = async sql => (await client.query(sql)).rows.length > 0

// Schema the running code needs, and the migration that creates it. Add to this
// when a migration adds something the site can't run without. Those migrations
// must be safe to run twice (IF NOT EXISTS), because of step 1b below.
const REQUIRED = [
  { table: 'users', column: 'account_type', migration: '20261202_014319_hq' },
  { table: 'hq_docs', column: 'path', migration: '20261202_014319_hq' },
  { table: 'hq_files', column: 'filename', migration: '20261202_014319_hq' },
  { enum: 'enum_users_account_type', value: 'client', migration: '20261212_120000_client_portal' },
]
const missing = async c =>
  (
    await Promise.all(
      REQUIRED.map(async r => {
        const q = r.enum
          ? await c.query(`select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = $1 and e.enumlabel = $2`, [r.enum, r.value])
          : await c.query(`select 1 from information_schema.columns where table_name = $1 and column_name = $2`, [r.table, r.column])
        return q.rows.length ? null : r
      }),
    )
  ).filter(Boolean)

if (await has(`select 1 from information_schema.tables where table_name = 'payload_migrations'`)) {
  // 1. the dev-mode marker
  const { rowCount } = await client.query(`delete from payload_migrations where batch = -1`)
  if (rowCount) console.log(`[migrate] Removed ${rowCount} dev-mode marker row(s) so migrations can run unattended.`)
  // 1b. a migration recorded as applied whose schema isn't there: run it again
  const redo = [...new Set((await missing(client)).map(r => r.migration))]
  if (redo.length) {
    const { rowCount: n } = await client.query(`delete from payload_migrations where name = any($1)`, [redo])
    if (n) console.log(`[migrate] ${redo.join(', ')} was recorded but its schema is missing. Running it again.`)
  }
}
await client.end()

execSync('npx payload migrate', { stdio: 'inherit' })

/* ---------- Verify ---------- */
const check = new pg.Client({ connectionString: uri })
await check.connect()
const problems = []

const expected = readdirSync(new URL('../src/migrations/', import.meta.url))
  .filter(f => /^\d.*\.ts$/.test(f))
  .map(f => f.replace(/\.ts$/, ''))
const recorded = new Set((await check.query(`select name from payload_migrations where batch > 0`)).rows.map(r => r.name))
for (const name of expected) if (!recorded.has(name)) problems.push(`migration ${name} is not recorded as applied`)

for (const r of await missing(check)) problems.push(r.enum ? `value ${r.value} of ${r.enum} is missing` : `column ${r.table}.${r.column} is missing`)
await check.end()

if (problems.length) {
  console.error('\n[migrate] The database is not on the schema this code needs:\n  - ' + problems.join('\n  - '))
  console.error('[migrate] Stopping the build so the live site stays on the last good deploy.\n')
  process.exit(1)
}
console.log(`[migrate] Database is up to date (${expected.length} migrations).`)
