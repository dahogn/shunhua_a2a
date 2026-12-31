ALTER TABLE "PlaygroundConversation" ADD COLUMN "archived" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "PlaygroundConversation_spaceId_userId_archived_updatedAt_idx"
  ON "PlaygroundConversation"("spaceId", "userId", "archived", "updatedAt");

-- 登记会话可能晚于请求帧提交。即使上游尚未返回首帧，也要让发起者看到关联。
CREATE TRIGGER conversation_attached AFTER UPDATE OF "conversationId" ON "Invocation"
FOR EACH ROW WHEN (NEW."conversationId" IS NOT NULL) EXECUTE FUNCTION notify_invocation();
