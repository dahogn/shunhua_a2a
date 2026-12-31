ALTER TABLE "Invocation"
  ADD COLUMN "firstResponseAt" TIMESTAMP(3),
  ADD COLUMN "forwardedAt" TIMESTAMP(3),
  ADD COLUMN "parentSpanId" TEXT,
  ADD COLUMN "rpcCode" INTEGER,
  ADD COLUMN "spanId" TEXT,
  ADD COLUMN "traceId" TEXT;

CREATE INDEX "Invocation_spaceId_traceId_startedAt_idx" ON "Invocation"("spaceId", "traceId", "startedAt");
