ALTER TABLE "PlaygroundConversation"
    ADD COLUMN "execution" TEXT NOT NULL DEFAULT 'idle',
    ADD COLUMN "receiverId" TEXT,
    ADD COLUMN "recoverAt" TIMESTAMP(3);

CREATE INDEX "PlaygroundConversation_recoverAt_idx" ON "PlaygroundConversation"("recoverAt");
