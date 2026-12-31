ALTER TABLE "Invocation" ADD COLUMN "deadlineAt" TIMESTAMP(3);

CREATE INDEX "Invocation_running_deadlineAt_idx" ON "Invocation" ("deadlineAt")
  WHERE "status" = 'RUNNING';
