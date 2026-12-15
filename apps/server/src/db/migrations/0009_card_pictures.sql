CREATE TABLE "card_pictures" (
	"version_id" text PRIMARY KEY NOT NULL,
	"author" text NOT NULL,
	"file_id" text NOT NULL,
	"png" "bytea" NOT NULL,
	"hash" text NOT NULL,
	"updated" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "card_pictures_by_file" ON "card_pictures" USING btree ("author","file_id");