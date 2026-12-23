-- `components` becomes `script_preset_snapshots`: its rows stay (they are what was made), and a
-- preset without parts, a failed run and one that was not done can now be kept too.
ALTER TABLE "components" RENAME TO "script_preset_snapshots";--> statement-breakpoint
ALTER INDEX "components_version_preset" RENAME TO "sps_version_preset";--> statement-breakpoint
ALTER INDEX "components_by_author" RENAME TO "sps_by_author";--> statement-breakpoint
ALTER INDEX "components_by_component" RENAME TO "sps_by_component";--> statement-breakpoint
ALTER INDEX "components_pkey" RENAME TO "script_preset_snapshots_pkey";--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ALTER COLUMN "component" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ALTER COLUMN "unit" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ALTER COLUMN "measures" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ALTER COLUMN "parts" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ALTER COLUMN "summary" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ALTER COLUMN "summary" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ALTER COLUMN "make_db" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ADD COLUMN "status" text DEFAULT 'made' NOT NULL;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ADD COLUMN "bbox" jsonb;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ADD COLUMN "metrics" jsonb;--> statement-breakpoint
ALTER TABLE "script_preset_snapshots" ADD COLUMN "code" text;
