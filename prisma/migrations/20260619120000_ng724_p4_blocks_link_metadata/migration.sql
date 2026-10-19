-- NG-724-P4: Blocks link metadata (required_status for MOBA dependency graph)
ALTER TABLE "EntityRelationship" ADD COLUMN IF NOT EXISTS "metadata" JSONB NOT NULL DEFAULT '{}';
