-- AlterTable
ALTER TABLE "ActivityForm" ADD COLUMN "defaultAssigneeUserId" TEXT;
ALTER TABLE "ActivityForm" ADD COLUMN "errorMessage" TEXT;

-- CreateIndex
CREATE INDEX "ActivityForm_defaultAssigneeUserId_idx" ON "ActivityForm"("defaultAssigneeUserId");

-- AddForeignKey
ALTER TABLE "ActivityForm" ADD CONSTRAINT "ActivityForm_defaultAssigneeUserId_fkey"
  FOREIGN KEY ("defaultAssigneeUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
