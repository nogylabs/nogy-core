-- Stable route codes for readable workspace URLs.
-- Backfill uses the last 12 hex digits of the id. A newer duplicate lengthens.

ALTER TABLE "Workspace" ADD COLUMN "routeCode" TEXT;
ALTER TABLE "Activity" ADD COLUMN "routeCode" TEXT;
ALTER TABLE "Board" ADD COLUMN "routeCode" TEXT;
ALTER TABLE "WikiPage" ADD COLUMN "routeCode" TEXT;
ALTER TABLE "Whiteboard" ADD COLUMN "routeCode" TEXT;

UPDATE "Workspace" SET "routeCode" = lower(right(replace("id", '-', ''), 12));
UPDATE "Activity" SET "routeCode" = lower(right(replace("id", '-', ''), 12));
UPDATE "Board" SET "routeCode" = lower(right(replace("id", '-', ''), 12));
UPDATE "WikiPage" SET "routeCode" = lower(right(replace("id", '-', ''), 12));
UPDATE "Whiteboard" SET "routeCode" = lower(right(replace("id", '-', ''), 12));

DO $$
DECLARE
  tbl text;
  item_id text;
  hex text;
  candidate text;
  n int;
  lens int[] := ARRAY[16, 20, 24, 32];
  taken boolean;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['Workspace', 'Activity', 'Board', 'WikiPage', 'Whiteboard']
  LOOP
    LOOP
      item_id := NULL;
      EXECUTE format(
        'SELECT id FROM %I w
         WHERE EXISTS (
           SELECT 1 FROM %I o
           WHERE o."routeCode" = w."routeCode"
             AND (o."createdAt" < w."createdAt" OR (o."createdAt" = w."createdAt" AND o.id < w.id))
         )
         ORDER BY w."createdAt", w.id
         LIMIT 1',
        tbl, tbl
      ) INTO item_id;
      EXIT WHEN item_id IS NULL;

      hex := lower(replace(item_id, '-', ''));
      candidate := NULL;
      FOREACH n IN ARRAY lens
      LOOP
        candidate := right(hex, n);
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I WHERE "routeCode" = $1)', tbl)
          INTO taken
          USING candidate;
        EXIT WHEN NOT taken;
        candidate := NULL;
      END LOOP;

      IF candidate IS NULL THEN
        RAISE EXCEPTION 'routeCode allocation failed for %.%', tbl, item_id;
      END IF;

      EXECUTE format('UPDATE %I SET "routeCode" = $1 WHERE id = $2', tbl)
        USING candidate, item_id;
    END LOOP;
  END LOOP;
END $$;

ALTER TABLE "Workspace" ALTER COLUMN "routeCode" SET NOT NULL;
ALTER TABLE "Activity" ALTER COLUMN "routeCode" SET NOT NULL;
ALTER TABLE "Board" ALTER COLUMN "routeCode" SET NOT NULL;
ALTER TABLE "WikiPage" ALTER COLUMN "routeCode" SET NOT NULL;
ALTER TABLE "Whiteboard" ALTER COLUMN "routeCode" SET NOT NULL;

CREATE UNIQUE INDEX "Workspace_routeCode_key" ON "Workspace"("routeCode");
CREATE UNIQUE INDEX "Activity_routeCode_key" ON "Activity"("routeCode");
CREATE UNIQUE INDEX "Board_routeCode_key" ON "Board"("routeCode");
CREATE UNIQUE INDEX "WikiPage_routeCode_key" ON "WikiPage"("routeCode");
CREATE UNIQUE INDEX "Whiteboard_routeCode_key" ON "Whiteboard"("routeCode");
