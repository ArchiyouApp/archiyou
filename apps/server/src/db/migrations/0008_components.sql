CREATE TABLE "components" (
	"id" text PRIMARY KEY NOT NULL,
	"author" text NOT NULL,
	"file_id" text NOT NULL,
	"version_id" text NOT NULL,
	"version" text,
	"script" text NOT NULL,
	"preset" text DEFAULT '' NOT NULL,
	"component" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"variant_of" text DEFAULT '' NOT NULL,
	"unit" text NOT NULL,
	"measures" jsonb NOT NULL,
	"parts" jsonb NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"make_db" text NOT NULL,
	"created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "components_version_preset" ON "components" USING btree ("version_id","preset");--> statement-breakpoint
CREATE INDEX "components_by_author" ON "components" USING btree ("author","script");--> statement-breakpoint
CREATE INDEX "components_by_component" ON "components" USING btree ("component");