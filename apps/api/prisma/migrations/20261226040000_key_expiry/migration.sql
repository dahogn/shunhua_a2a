ALTER TABLE "Agent"
  ADD COLUMN "keyExpiresAt" TIMESTAMP(3),
  ADD COLUMN "keyRevokedAt" TIMESTAMP(3),
  ADD CONSTRAINT "Agent_key_expiry_check" CHECK (
    ("keyRevokedAt" IS NULL OR "keyHash" IS NULL)
    AND ("keyExpiresAt" IS NULL OR
      ("keyHash" IS NOT NULL AND "keyCreatedAt" IS NOT NULL AND "keyExpiresAt" > "keyCreatedAt"))
  );

ALTER TABLE "SpaceMember"
  ADD COLUMN "keyExpiresAt" TIMESTAMP(3),
  ADD COLUMN "keyRevokedAt" TIMESTAMP(3),
  ADD CONSTRAINT "SpaceMember_key_expiry_check" CHECK (
    ("keyRevokedAt" IS NULL OR "keyHash" IS NULL)
    AND ("keyExpiresAt" IS NULL OR
      ("keyHash" IS NOT NULL AND "keyCreatedAt" IS NOT NULL AND "keyExpiresAt" > "keyCreatedAt"))
  );
