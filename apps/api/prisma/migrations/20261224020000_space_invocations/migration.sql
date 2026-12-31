ALTER TABLE "Invocation"
  ADD CONSTRAINT "Invocation_spaceId_fkey"
  FOREIGN KEY ("spaceId") REFERENCES "Space"("id") ON DELETE CASCADE ON UPDATE CASCADE;
