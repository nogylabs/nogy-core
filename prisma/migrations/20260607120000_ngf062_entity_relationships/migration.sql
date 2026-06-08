-- NGF-062 / NG-719: EntityRelationship engine

CREATE TYPE "RelationshipEndpointType" AS ENUM ('ACTIVITY', 'WIKI_PAGE', 'WHITEBOARD');

CREATE TYPE "RelationshipType" AS ENUM (
  'BLOCKS',
  'RELATES_TO',
  'DUPLICATES',
  'SPECIFICATION',
  'DESIGN',
  'REFERENCE'
);

CREATE TABLE "EntityRelationship" (
    "id" TEXT NOT NULL,
    "sourceType" "RelationshipEndpointType" NOT NULL,
    "sourceId" TEXT NOT NULL,
    "targetType" "RelationshipEndpointType" NOT NULL,
    "targetId" TEXT NOT NULL,
    "relationshipType" "RelationshipType" NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EntityRelationship_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EntityRelationship_sourceType_sourceId_targetType_targetId_key"
  ON "EntityRelationship"("sourceType", "sourceId", "targetType", "targetId");

CREATE INDEX "EntityRelationship_sourceType_sourceId_idx"
  ON "EntityRelationship"("sourceType", "sourceId");

CREATE INDEX "EntityRelationship_targetType_targetId_idx"
  ON "EntityRelationship"("targetType", "targetId");

CREATE INDEX "EntityRelationship_relationshipType_idx"
  ON "EntityRelationship"("relationshipType");

ALTER TABLE "EntityRelationship"
  ADD CONSTRAINT "EntityRelationship_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
