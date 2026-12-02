import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

// Written to be safe to run twice: scripts/migrate.mjs re-runs it if it was
// ever recorded as applied without its schema landing.
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  DO $$ BEGIN
    CREATE TYPE "public"."enum_users_account_type" AS ENUM('admin', 'team');
  EXCEPTION WHEN duplicate_object THEN NULL; END $$;

  CREATE TABLE IF NOT EXISTS "hq_docs" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"path" varchar NOT NULL,
  	"col" varchar NOT NULL,
  	"data" jsonb NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  CREATE TABLE IF NOT EXISTS "hq_files" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"url" varchar,
  	"thumbnail_u_r_l" varchar,
  	"filename" varchar,
  	"mime_type" varchar,
  	"filesize" numeric,
  	"width" numeric,
  	"height" numeric,
  	"focal_x" numeric,
  	"focal_y" numeric
  );

  -- Every login that exists before Pace HQ is a site admin. Only when the
  -- column is first added, so a re-run can never promote a Team login.
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'account_type') THEN
      ALTER TABLE "users" ADD COLUMN "account_type" "enum_users_account_type" DEFAULT 'team' NOT NULL;
      UPDATE "users" SET "account_type" = 'admin';
    END IF;
  END $$;

  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "hq_docs_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "hq_files_id" integer;
  CREATE UNIQUE INDEX IF NOT EXISTS "hq_docs_path_idx" ON "hq_docs" USING btree ("path");
  CREATE INDEX IF NOT EXISTS "hq_docs_col_idx" ON "hq_docs" USING btree ("col");
  CREATE INDEX IF NOT EXISTS "hq_docs_updated_at_idx" ON "hq_docs" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "hq_docs_created_at_idx" ON "hq_docs" USING btree ("created_at");
  CREATE INDEX IF NOT EXISTS "hq_files_updated_at_idx" ON "hq_files" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "hq_files_created_at_idx" ON "hq_files" USING btree ("created_at");
  CREATE UNIQUE INDEX IF NOT EXISTS "hq_files_filename_idx" ON "hq_files" USING btree ("filename");
  DO $$ BEGIN
    ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_hq_docs_fk" FOREIGN KEY ("hq_docs_id") REFERENCES "public"."hq_docs"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  DO $$ BEGIN
    ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_hq_files_fk" FOREIGN KEY ("hq_files_id") REFERENCES "public"."hq_files"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL; END $$;
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_hq_docs_id_idx" ON "payload_locked_documents_rels" USING btree ("hq_docs_id");
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_hq_files_id_idx" ON "payload_locked_documents_rels" USING btree ("hq_files_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "hq_docs" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "hq_files" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "hq_docs" CASCADE;
  DROP TABLE "hq_files" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_hq_docs_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_hq_files_fk";
  
  DROP INDEX "payload_locked_documents_rels_hq_docs_id_idx";
  DROP INDEX "payload_locked_documents_rels_hq_files_id_idx";
  ALTER TABLE "users" DROP COLUMN "account_type";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "hq_docs_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "hq_files_id";
  DROP TYPE "public"."enum_users_account_type";`)
}
