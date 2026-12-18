-- AlterTable
ALTER TABLE "PortalGrant" ADD COLUMN     "emailNotifications" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "PortalDelivery" (
    "id" TEXT NOT NULL,
    "requestRef" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "recipientKind" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "providerId" TEXT,

    CONSTRAINT "PortalDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PortalDelivery_state_dueAt_idx" ON "PortalDelivery"("state", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "PortalDelivery_requestRef_event_recipientKind_recipientId_key" ON "PortalDelivery"("requestRef", "event", "recipientKind", "recipientId");

-- AddForeignKey
ALTER TABLE "PortalDelivery" ADD CONSTRAINT "PortalDelivery_requestRef_fkey" FOREIGN KEY ("requestRef") REFERENCES "ServiceRequest"("publicRef") ON DELETE CASCADE ON UPDATE CASCADE;

