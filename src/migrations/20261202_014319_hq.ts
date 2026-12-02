import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_users_account_type" AS ENUM('admin', 'team');
  CREATE TABLE "hq_docs" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"path" varchar NOT NULL,
  	"col" varchar NOT NULL,
  	"data" jsonb NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "hq_files" (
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
  
  ALTER TABLE "users" ADD COLUMN "account_type" "enum_users_account_type" DEFAULT 'team' NOT NULL;
  -- Every login that exists before Pace HQ is a site admin: keep it that way.
  UPDATE "users" SET "account_type" = 'admin';
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "hq_docs_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "hq_files_id" integer;
  CREATE UNIQUE INDEX "hq_docs_path_idx" ON "hq_docs" USING btree ("path");
  CREATE INDEX "hq_docs_col_idx" ON "hq_docs" USING btree ("col");
  CREATE INDEX "hq_docs_updated_at_idx" ON "hq_docs" USING btree ("updated_at");
  CREATE INDEX "hq_docs_created_at_idx" ON "hq_docs" USING btree ("created_at");
  CREATE INDEX "hq_files_updated_at_idx" ON "hq_files" USING btree ("updated_at");
  CREATE INDEX "hq_files_created_at_idx" ON "hq_files" USING btree ("created_at");
  CREATE UNIQUE INDEX "hq_files_filename_idx" ON "hq_files" USING btree ("filename");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_hq_docs_fk" FOREIGN KEY ("hq_docs_id") REFERENCES "public"."hq_docs"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_hq_files_fk" FOREIGN KEY ("hq_files_id") REFERENCES "public"."hq_files"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_hq_docs_id_idx" ON "payload_locked_documents_rels" USING btree ("hq_docs_id");
  CREATE INDEX "payload_locked_documents_rels_hq_files_id_idx" ON "payload_locked_documents_rels" USING btree ("hq_files_id");`)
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
