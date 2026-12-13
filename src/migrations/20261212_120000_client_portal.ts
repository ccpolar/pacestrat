import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

// Client portal logins: a third account type. Safe to run twice (IF NOT EXISTS),
// as scripts/migrate.mjs may run it again if its schema is ever found missing.
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`ALTER TYPE "public"."enum_users_account_type" ADD VALUE IF NOT EXISTS 'client';`)
}

// Postgres can't drop one value from an enum; client logins are removed in Pace HQ instead.
export async function down(_: MigrateDownArgs): Promise<void> {}
