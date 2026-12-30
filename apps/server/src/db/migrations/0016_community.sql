CREATE TABLE "ap_followers" (
	"actor_id" text PRIMARY KEY NOT NULL,
	"inbox" text NOT NULL,
	"shared_inbox" text,
	"follow_id" text,
	"created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ap_keys" (
	"identifier" text NOT NULL,
	"algorithm" text NOT NULL,
	"private_key" jsonb NOT NULL,
	"public_key" jsonb NOT NULL,
	"created" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ap_keys_identifier_algorithm_pk" PRIMARY KEY("identifier","algorithm")
);
--> statement-breakpoint
CREATE TABLE "ap_kv" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"expires" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ap_posts" (
	"id" text PRIMARY KEY NOT NULL,
	"script_file_id" text NOT NULL,
	"script_author" text NOT NULL,
	"script_name" text NOT NULL,
	"version" text NOT NULL,
	"first_post_id" text,
	"published" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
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
CREATE INDEX "ap_kv_by_expires" ON "ap_kv" USING btree ("expires");--> statement-breakpoint
CREATE UNIQUE INDEX "ap_posts_by_version" ON "ap_posts" USING btree ("script_file_id","version");--> statement-breakpoint
CREATE INDEX "ap_posts_by_published" ON "ap_posts" USING btree ("published");--> statement-breakpoint
CREATE INDEX "contribution_photos_by_contribution" ON "contribution_photos" USING btree ("contribution_id","position");--> statement-breakpoint
CREATE INDEX "contributions_by_design" ON "contributions" USING btree ("script_file_id","status","created");--> statement-breakpoint
CREATE INDEX "contributions_by_author" ON "contributions" USING btree ("script_author","created");--> statement-breakpoint
CREATE INDEX "contributions_by_parent" ON "contributions" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "contributions_by_reports" ON "contributions" USING btree ("reports","last_reported");--> statement-breakpoint
CREATE UNIQUE INDEX "contributions_by_remote" ON "contributions" USING btree ("remote_uri");