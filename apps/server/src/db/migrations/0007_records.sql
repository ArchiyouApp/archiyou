CREATE TABLE "records" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" serial NOT NULL,
	"keeper" text NOT NULL,
	"dataset" text NOT NULL,
	"owner" text NOT NULL,
	"key" text DEFAULT '' NOT NULL,
	"rev" integer NOT NULL,
	"script_file_id" text NOT NULL,
	"script_version_id" text NOT NULL,
	"script_version" text,
	"fulfillment" text NOT NULL,
	"visibility" text NOT NULL,
	"withdrawn" boolean DEFAULT false NOT NULL,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"valid_until" timestamp with time zone,
	"created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "records_revision" ON "records" USING btree ("keeper","dataset","owner","key","rev");--> statement-breakpoint
CREATE INDEX "records_by_dataset" ON "records" USING btree ("keeper","dataset","seq");--> statement-breakpoint
CREATE INDEX "records_by_owner" ON "records" USING btree ("owner","created");