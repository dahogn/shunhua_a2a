ALTER TABLE "Invocation"
    ADD COLUMN "parentInvocationId" TEXT,
    ADD COLUMN "rootInvocationId" TEXT,
    ADD CONSTRAINT "Invocation_parentInvocationId_fkey"
        FOREIGN KEY ("parentInvocationId") REFERENCES "Invocation"("id")
        ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "Invocation_parentInvocationId_startedAt_idx"
    ON "Invocation"("parentInvocationId", "startedAt");
