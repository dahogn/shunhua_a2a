ALTER TABLE "Agent" ADD COLUMN "lastChangeId" TEXT, ADD COLUMN "snapshotId" TEXT;
ALTER TABLE "Invocation" ADD COLUMN "agentVersion" TEXT,
    ADD COLUMN "changeId" TEXT, ADD COLUMN "snapshotId" TEXT;

CREATE TABLE "AgentChange" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "spaceId" TEXT NOT NULL REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "targetId" TEXT NOT NULL,
    "targetName" TEXT NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL,
    "syncedAt" TIMESTAMP(3),
    "supersededAt" TIMESTAMP(3),
    "kind" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "previousVersion" TEXT,
    "risky" BOOLEAN NOT NULL,
    "differences" JSONB NOT NULL
);

CREATE INDEX "AgentChange_spaceId_targetId_detectedAt_idx"
    ON "AgentChange"("spaceId", "targetId", "detectedAt");
CREATE INDEX "AgentChange_spaceId_detectedAt_idx" ON "AgentChange"("spaceId", "detectedAt");
