-- NG-733-P4: persistent worker heartbeats. Nullable of secrets and job bodies.
-- No GRANT to nogira_worker — workers use the application tenant role (NGB-122).

CREATE TABLE IF NOT EXISTS "WorkerHeartbeat" (
    "instanceId" TEXT NOT NULL,
    "modes" TEXT NOT NULL,
    "version" TEXT NOT NULL DEFAULT '',
    "lastHeartbeatAt" TIMESTAMP(3) NOT NULL,
    "lastQueueError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkerHeartbeat_pkey" PRIMARY KEY ("instanceId")
);

CREATE INDEX IF NOT EXISTS "WorkerHeartbeat_lastHeartbeatAt_idx" ON "WorkerHeartbeat"("lastHeartbeatAt");
