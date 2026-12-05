-- DropIndex
DROP INDEX "Document_searchVector_idx";

-- DropIndex
DROP INDEX "DocumentChunk_embedding_hnsw_idx";

-- DropIndex
DROP INDEX "DocumentChunk_searchVector_idx";

-- AlterTable
ALTER TABLE "DocumentChunk" ALTER COLUMN "startOffset" DROP DEFAULT,
ALTER COLUMN "endOffset" DROP DEFAULT;
