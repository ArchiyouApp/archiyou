CREATE TABLE "contribution_photos" (
	"id" text PRIMARY KEY NOT NULL,
	"contribution_id" text NOT NULL,
	"position" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL,
	"created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contributions" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"parent_id" text,
	"script_author" text NOT NULL,
	"script_name" text NOT NULL,
	"script_file_id" text NOT NULL,
	"script_version" text,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"rating" integer,
	"display_name" text,
	"username" text,
	"email" text,
	"status" text DEFAULT 'shown' NOT NULL,
	"hidden_by" text,
	"source" text NOT NULL,
	"remote_uri" text,
	"reports" integer DEFAULT 0 NOT NULL,
	"last_reported" timestamp with time zone,
	"edit_token" text,
	"created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_optouts" (
	"recipient" text NOT NULL,
	"scope" text NOT NULL,
	"created" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_optouts_recipient_scope_pk" PRIMARY KEY("recipient","scope")
);
--> statement-breakpoint
CREATE INDEX "contribution_photos_by_contribution" ON "contribution_photos" USING btree ("contribution_id","position");--> statement-breakpoint
CREATE INDEX "contributions_by_design" ON "contributions" USING btree ("script_file_id","status","created");--> statement-breakpoint
CREATE INDEX "contributions_by_author" ON "contributions" USING btree ("script_author","created");--> statement-breakpoint
CREATE INDEX "contributions_by_parent" ON "contributions" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "contributions_by_reports" ON "contributions" USING btree ("reports","last_reported");--> statement-breakpoint
CREATE UNIQUE INDEX "contributions_by_remote" ON "contributions" USING btree ("remote_uri");