-- ────────────────────────────────────────────────────────────────
-- 1. DocumentVersion : ajout de errorCode et errorMessage
-- ────────────────────────────────────────────────────────────────
ALTER TABLE "DocumentVersion" ADD COLUMN "errorCode" TEXT;
ALTER TABLE "DocumentVersion" ADD COLUMN "errorMessage" TEXT;

-- ────────────────────────────────────────────────────────────────
-- 2. DocumentChunk : nouvelles colonnes de position
-- ────────────────────────────────────────────────────────────────
ALTER TABLE "DocumentChunk" ADD COLUMN "pageNumber" INTEGER;
ALTER TABLE "DocumentChunk" ADD COLUMN "startOffset" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "DocumentChunk" ADD COLUMN "endOffset" INTEGER NOT NULL DEFAULT 0;

-- ────────────────────────────────────────────────────────────────
-- 3. Suppression de l'ancien index unique (documentId, chunkIndex)
-- ────────────────────────────────────────────────────────────────
DROP INDEX IF EXISTS "DocumentChunk_documentId_chunkIndex_key";

-- ────────────────────────────────────────────────────────────────
-- 4. Nettoyage des chunks sans version (safe : aucun chunk réel n'existe en dev)
--    En prod, cette étape serait un no-op car le pipeline insère toujours
--    avec une version. On garde la trace explicite dans le SQL.
-- ────────────────────────────────────────────────────────────────
DELETE FROM "DocumentChunk" WHERE "documentVersionId" IS NULL;

-- ────────────────────────────────────────────────────────────────
-- 5. documentVersionId NOT NULL
-- ────────────────────────────────────────────────────────────────
ALTER TABLE "DocumentChunk" ALTER COLUMN "documentVersionId" SET NOT NULL;

-- ────────────────────────────────────────────────────────────────
-- 6. Nouvel index unique par version
-- ────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX "DocumentChunk_documentVersionId_chunkIndex_key"
  ON "DocumentChunk"("documentVersionId", "chunkIndex");

-- ────────────────────────────────────────────────────────────────
-- 7. Recréer la FK avec onDelete: Cascade (précédemment SetNull)
-- ────────────────────────────────────────────────────────────────
ALTER TABLE "DocumentChunk" DROP CONSTRAINT IF EXISTS "DocumentChunk_documentVersionId_fkey";
ALTER TABLE "DocumentChunk" ADD CONSTRAINT "DocumentChunk_documentVersionId_fkey"
  FOREIGN KEY ("documentVersionId") REFERENCES "DocumentVersion"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;