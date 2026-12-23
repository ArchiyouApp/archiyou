-- Where the anchors of a script are at each preset; rows of before have none until they are made again
ALTER TABLE "script_preset_snapshots" ADD COLUMN "anchors" jsonb;