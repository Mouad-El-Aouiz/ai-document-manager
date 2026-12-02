-- DropForeignKey
ALTER TABLE "DocumentChunk" DROP CONSTRAINT "DocumentChunk_documentVersionId_fkey";

-- DropIndex
DROP INDEX "Document_name_trgm_idx";

-- AlterTable
ALTER TABLE "DocumentChunk" ALTER COLUMN "startOffset" DROP DEFAULT,
ALTER COLUMN "endOffset" DROP DEFAULT;

-- AddForeignKey
ALTER TABLE "DocumentChunk" ADD CONSTRAINT "DocumentChunk_documentVersionId_fkey" FOREIGN KEY ("documentVersionId") REFERENCES "DocumentVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
