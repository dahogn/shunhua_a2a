-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'ADMIN');

-- CreateEnum
CREATE TYPE "SpaceRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "disabled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" TEXT NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "refreshTokenExpiresAt" TIMESTAMP(3),
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Verification" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Space" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Space_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SpaceMember" (
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "SpaceRole" NOT NULL DEFAULT 'MEMBER',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "keyHash" TEXT,
    "keyPrefix" TEXT,
    "keyCipher" TEXT,
    "keyCreatedAt" TIMESTAMP(3),
    "keyUsedAt" TIMESTAMP(3),

    CONSTRAINT "SpaceMember_pkey" PRIMARY KEY ("spaceId","userId")
);

-- CreateTable
CREATE TABLE "Invitation" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Agent" (
    "id" TEXT NOT NULL,
    "managerId" TEXT,
    "cardUrl" TEXT,
    "card" JSONB,
    "search" TEXT NOT NULL DEFAULT '',
    "disabled" BOOLEAN NOT NULL DEFAULT false,
    "syncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "keyHash" TEXT,
    "keyPrefix" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "keyCipher" TEXT,
    "keyCreatedAt" TIMESTAMP(3),
    "keyUsedAt" TIMESTAMP(3),
    "activeAt" TIMESTAMP(3),
    "spaceId" TEXT NOT NULL,
    "client" BOOLEAN NOT NULL DEFAULT false,
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "upstreamCipher" TEXT,
    "cardBearer" BOOLEAN NOT NULL DEFAULT false,
    "extendedUrl" TEXT,
    "inputForms" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "Agent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayBinding" (
    "targetId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "remoteId" TEXT NOT NULL,
    "contextId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "caller" TEXT NOT NULL,

    CONSTRAINT "GatewayBinding_pkey" PRIMARY KEY ("targetId","kind","remoteId")
);

-- CreateTable
CREATE TABLE "PlaygroundConversation" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "contextId" TEXT,
    "activeTaskId" TEXT,
    "taskState" TEXT,
    "lastSendId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlaygroundConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invocation" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "caller" TEXT NOT NULL,
    "callerName" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "targetName" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "durationMs" INTEGER,
    "status" TEXT NOT NULL,
    "taskState" TEXT,
    "failure" TEXT,
    "finishedAt" TIMESTAMP(3),
    "conversationId" TEXT,
    "upstreamVersion" TEXT,

    CONSTRAINT "Invocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InvocationEvent" (
    "invocationId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "direction" TEXT NOT NULL,
    "kinds" TEXT[],
    "payload" JSONB NOT NULL,

    CONSTRAINT "InvocationEvent_pkey" PRIMARY KEY ("invocationId","sequence")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Session_token_key" ON "Session"("token");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

-- CreateIndex
CREATE INDEX "Verification_identifier_idx" ON "Verification"("identifier");

-- CreateIndex
CREATE UNIQUE INDEX "SpaceMember_keyHash_key" ON "SpaceMember"("keyHash");

-- CreateIndex
CREATE INDEX "SpaceMember_userId_idx" ON "SpaceMember"("userId");

-- CreateIndex
CREATE INDEX "Invitation_userId_idx" ON "Invitation"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Invitation_spaceId_userId_key" ON "Invitation"("spaceId", "userId");

ALTER TABLE "Agent" ADD CONSTRAINT "Agent_keyHash_key" UNIQUE ("keyHash");

-- CreateIndex
CREATE INDEX "Agent_spaceId_managerId_idx" ON "Agent"("spaceId", "managerId");

-- CreateIndex
CREATE UNIQUE INDEX "Agent_spaceId_cardUrl_key" ON "Agent"("spaceId", "cardUrl");

-- CreateIndex
CREATE INDEX "GatewayBinding_spaceId_caller_targetId_kind_idx" ON "GatewayBinding"("spaceId", "caller", "targetId", "kind");

-- CreateIndex
CREATE INDEX "PlaygroundConversation_spaceId_userId_targetId_updatedAt_idx" ON "PlaygroundConversation"("spaceId", "userId", "targetId", "updatedAt");

-- CreateIndex
CREATE INDEX "Invocation_spaceId_startedAt_idx" ON "Invocation"("spaceId", "startedAt");

-- CreateIndex
CREATE INDEX "Invocation_spaceId_finishedAt_idx" ON "Invocation"("spaceId", "finishedAt");

-- CreateIndex
CREATE INDEX "Invocation_targetId_finishedAt_idx" ON "Invocation"("targetId", "finishedAt");

-- CreateIndex
CREATE INDEX "Invocation_conversationId_startedAt_idx" ON "Invocation"("conversationId", "startedAt");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpaceMember" ADD CONSTRAINT "SpaceMember_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SpaceMember" ADD CONSTRAINT "SpaceMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Agent" ADD CONSTRAINT "Agent_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Agent" ADD CONSTRAINT "Agent_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayBinding" ADD CONSTRAINT "GatewayBinding_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlaygroundConversation" ADD CONSTRAINT "PlaygroundConversation_spaceId_userId_fkey" FOREIGN KEY ("spaceId", "userId") REFERENCES "SpaceMember"("spaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlaygroundConversation" ADD CONSTRAINT "PlaygroundConversation_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Agent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invocation" ADD CONSTRAINT "Invocation_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "PlaygroundConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InvocationEvent" ADD CONSTRAINT "InvocationEvent_invocationId_fkey" FOREIGN KEY ("invocationId") REFERENCES "Invocation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Client 开关控制调用权限。密钥可独立签发、保留和撤销，接管后仅保留摘要和前缀。
ALTER TABLE "Agent"
  ADD CONSTRAINT "Agent_key_state_check" CHECK (
    ("keyHash" IS NULL AND "keyPrefix" IS NULL AND "keyCipher" IS NULL)
    OR ("keyHash" IS NOT NULL AND "keyPrefix" IS NOT NULL)
  );

-- NOTIFY 随事务提交，仅通知空间与调用 ID。监听者按当前权限回读。
CREATE FUNCTION notify_invocation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  call_id TEXT;
  space TEXT;
BEGIN
  IF TG_TABLE_NAME = 'InvocationEvent' THEN
    call_id := NEW."invocationId";
    SELECT "spaceId" INTO space FROM "Invocation" WHERE id = call_id;
  ELSE
    call_id := NEW.id;
    space := NEW."spaceId";
  END IF;
  PERFORM pg_notify('invocations', json_build_array(space, call_id)::text);
  RETURN NEW;
END;
$$;

CREATE TRIGGER frame_committed AFTER INSERT ON "InvocationEvent"
FOR EACH ROW EXECUTE FUNCTION notify_invocation();

CREATE TRIGGER call_finished AFTER UPDATE OF "finishedAt" ON "Invocation"
FOR EACH ROW EXECUTE FUNCTION notify_invocation();
