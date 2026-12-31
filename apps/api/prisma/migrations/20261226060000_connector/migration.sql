BEGIN;
ALTER TABLE "Agent" ADD COLUMN "connectorHash" TEXT;
CREATE UNIQUE INDEX "Agent_connectorHash_key" ON "Agent" ("connectorHash");
CREATE UNIQUE INDEX "Agent_direct_card_key" ON "Agent" ("spaceId", "cardUrl")
  WHERE "connectorHash" IS NULL;
DROP INDEX "Agent_spaceId_cardUrl_key";
COMMIT;
