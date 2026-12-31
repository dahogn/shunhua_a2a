ALTER TABLE "Space" ADD COLUMN "retentionSeconds" INTEGER
  CHECK ("retentionSeconds" BETWEEN 0 AND 315360000);

ALTER TABLE "Invocation"
  ADD COLUMN "bodyExpiresAt" TIMESTAMP(3),
  ADD COLUMN "bodyRemoved" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "contextId" TEXT,
  ADD COLUMN "taskId" TEXT;

ALTER TABLE "PlaygroundConversation" ADD COLUMN "titleExpiresAt" TIMESTAMP(3);

CREATE INDEX "Invocation_expiring" ON "Invocation" ("bodyExpiresAt")
  WHERE NOT "bodyRemoved" AND "bodyExpiresAt" IS NOT NULL;
CREATE INDEX "PlaygroundConversation_expiring" ON "PlaygroundConversation" ("titleExpiresAt")
  WHERE title <> '' AND "titleExpiresAt" IS NOT NULL;

-- 流接收期间可能收紧期限。追加帧与清理同一调用互斥，禁止迟到的帧写回正文。
CREATE FUNCTION check_frame_retention() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  removed boolean;
  deadline timestamp;
BEGIN
  IF NEW.payload = '{}'::jsonb THEN RETURN NEW; END IF;
  SELECT "bodyRemoved", "bodyExpiresAt" INTO removed, deadline
    FROM "Invocation" WHERE id = NEW."invocationId" FOR SHARE;
  IF removed OR deadline <= (clock_timestamp() AT TIME ZONE 'UTC') THEN
    NEW.payload := '{}'::jsonb;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER frame_retention BEFORE INSERT ON "InvocationEvent"
  FOR EACH ROW EXECUTE FUNCTION check_frame_retention();
