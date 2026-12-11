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
CREATE INDEX "ap_kv_by_expires" ON "ap_kv" USING btree ("expires");--> statement-breakpoint
CREATE UNIQUE INDEX "ap_posts_by_version" ON "ap_posts" USING btree ("script_file_id","version");--> statement-breakpoint
CREATE INDEX "ap_posts_by_published" ON "ap_posts" USING btree ("published");