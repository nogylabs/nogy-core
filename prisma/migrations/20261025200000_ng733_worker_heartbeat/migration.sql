-- NG-733-P4: persistent worker heartbeats. Nullable of secrets and job bodies.
CREATE TABLE "WorkerHeartbeat" (
    "instanceId" TEXT NOT NULL,
    "modes" TEXT NOT NULL,
    "version" TEXT NOT NULL DEFAULT '',
    "lastHeartbeatAt" TIMESTAMP(3) NOT NULL,
    "lastQueueError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkerHeartbeat_pkey" PRIMARY KEY ("instanceId")
);

CREATE INDEX "WorkerHeartbeat_lastHeartbeatAt_idx" ON "WorkerHeartbeat"("lastHeartbeatAt");

GRANT SELECT, INSERT, UPDATE ON TABLE "WorkerHeartbeat" TO nogira_worker;
