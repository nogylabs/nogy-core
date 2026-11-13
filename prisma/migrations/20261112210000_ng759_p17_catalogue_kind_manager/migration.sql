-- NG-759-P17: kind-wide PRODUCT/SERVICE catalogue managers

CREATE TABLE IF NOT EXISTS "CatalogueKindManager" (
    "userId" TEXT NOT NULL,
    "kind" "CatalogueEntityType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogueKindManager_pkey" PRIMARY KEY ("userId","kind")
);

CREATE INDEX IF NOT EXISTS "CatalogueKindManager_kind_idx" ON "CatalogueKindManager"("kind");

ALTER TABLE "CatalogueKindManager"
  ADD CONSTRAINT "CatalogueKindManager_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
