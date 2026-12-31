BEGIN;

-- 已有空间的管理者尚未选择展示范围。仅新建空间默认公开。
ALTER TABLE "Space"
  ADD COLUMN "description" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "listed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "listingRevision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Space" ALTER COLUMN "listed" SET DEFAULT true;

CREATE TABLE "SpaceJoinRequest" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "rejected" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SpaceJoinRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SpaceJoinRequest_spaceId_fkey" FOREIGN KEY ("spaceId")
      REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SpaceJoinRequest_userId_fkey" FOREIGN KEY ("userId")
      REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "Space_listed_createdAt_id_idx" ON "Space"("listed", "createdAt", "id");
CREATE UNIQUE INDEX "SpaceJoinRequest_spaceId_userId_key" ON "SpaceJoinRequest"("spaceId", "userId");
CREATE INDEX "SpaceJoinRequest_userId_idx" ON "SpaceJoinRequest"("userId");
CREATE INDEX "SpaceJoinRequest_spaceId_rejected_createdAt_idx"
  ON "SpaceJoinRequest"("spaceId", "rejected", "createdAt");

COMMIT;
