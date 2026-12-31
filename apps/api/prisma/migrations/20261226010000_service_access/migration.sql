ALTER TABLE "Space" ADD COLUMN "accessRevision" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "ServiceRule" (
    "spaceId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "caller" TEXT NOT NULL,
    "discover" BOOLEAN NOT NULL,
    "invoke" BOOLEAN NOT NULL,
    "observe" BOOLEAN NOT NULL,
    "readBody" BOOLEAN NOT NULL,
    CONSTRAINT "ServiceRule_pkey" PRIMARY KEY ("spaceId", "targetId", "caller"),
    CONSTRAINT "ServiceRule_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CHECK (NOT "readBody" OR "observe"),
    CHECK ("caller" NOT LIKE 'agent:%' OR NOT "observe")
);
CREATE INDEX "ServiceRule_spaceId_caller_idx" ON "ServiceRule"("spaceId", "caller");
