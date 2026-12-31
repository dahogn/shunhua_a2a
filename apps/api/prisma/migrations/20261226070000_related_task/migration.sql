CREATE INDEX "Invocation_spaceId_targetId_caller_taskId_startedAt_idx"
    ON "Invocation"("spaceId", "targetId", "caller", "taskId", "startedAt");
