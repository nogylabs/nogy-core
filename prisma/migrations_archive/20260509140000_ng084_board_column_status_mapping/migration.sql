-- NG-084 Phase 5: BoardColumnStatusMapping join; remove BoardColumn.statusMapping JSON.

CREATE TABLE "BoardColumnStatusMapping" (
    "id" TEXT NOT NULL,
    "boardColumnId" TEXT NOT NULL,
    "boardId" TEXT NOT NULL,
    "statusId" TEXT NOT NULL,
    "orderIndex" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BoardColumnStatusMapping_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BoardColumnStatusMapping_boardId_statusId_key" ON "BoardColumnStatusMapping"("boardId", "statusId");

CREATE UNIQUE INDEX "BoardColumnStatusMapping_boardColumnId_statusId_key" ON "BoardColumnStatusMapping"("boardColumnId", "statusId");

CREATE INDEX "BoardColumnStatusMapping_boardColumnId_idx" ON "BoardColumnStatusMapping"("boardColumnId");

CREATE INDEX "BoardColumnStatusMapping_boardId_idx" ON "BoardColumnStatusMapping"("boardId");

ALTER TABLE "BoardColumnStatusMapping" ADD CONSTRAINT "BoardColumnStatusMapping_boardColumnId_fkey" FOREIGN KEY ("boardColumnId") REFERENCES "BoardColumn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BoardColumnStatusMapping" ADD CONSTRAINT "BoardColumnStatusMapping_boardId_fkey" FOREIGN KEY ("boardId") REFERENCES "Board"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BoardColumnStatusMapping" ADD CONSTRAINT "BoardColumnStatusMapping_statusId_fkey" FOREIGN KEY ("statusId") REFERENCES "ActivityStatus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "BoardColumnStatusMapping" ("id", "boardColumnId", "boardId", "statusId", "orderIndex")
SELECT gen_random_uuid()::text, bc."id", bc."boardId", j.elem, (j.ord - 1)::int
FROM "BoardColumn" bc
CROSS JOIN LATERAL jsonb_array_elements_text(
  CASE
    WHEN bc."statusMapping" IS NULL THEN '[]'::jsonb
    WHEN jsonb_typeof(bc."statusMapping"::jsonb) = 'array' THEN bc."statusMapping"::jsonb
    ELSE '[]'::jsonb
  END
) WITH ORDINALITY AS j(elem, ord);

ALTER TABLE "BoardColumn" DROP COLUMN "statusMapping";
