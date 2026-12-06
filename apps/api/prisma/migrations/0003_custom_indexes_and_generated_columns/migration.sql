-- ────────────────────────────────────────────────────────────────
-- 1. Transformer "DocumentChunk"."searchVector" en colonne générée
--    Le schéma Prisma la déclare comme Unsupported("tsvector"), donc
--    elle a été créée comme colonne NULL par 0002. On la remplace
--    par une colonne GENERATED ALWAYS AS STORED, qui sera maintenue
--    automatiquement par PostgreSQL à chaque INSERT/UPDATE.
-- ────────────────────────────────────────────────────────────────
ALTER TABLE "DocumentChunk" DROP COLUMN "searchVector";
ALTER TABLE "DocumentChunk"
ADD COLUMN "searchVector" tsvector
GENERATED ALWAYS AS (to_tsvector('french', coalesce("content", ''))) STORED;

CREATE INDEX "DocumentChunk_searchVector_idx"
  ON "DocumentChunk" USING GIN ("searchVector");

-- ────────────────────────────────────────────────────────────────
-- 2. Transformer "Document"."searchVector" en colonne générée
--    (nom du document + métadonnées, pour la recherche full-text hybride)
-- ────────────────────────────────────────────────────────────────
ALTER TABLE "Document" DROP COLUMN "searchVector";
ALTER TABLE "Document"
ADD COLUMN "searchVector" tsvector
GENERATED ALWAYS AS (
  to_tsvector('french',
    coalesce("name", '') || ' ' || coalesce("metadata"::text, '')
  )
) STORED;

CREATE INDEX "Document_searchVector_idx"
  ON "Document" USING GIN ("searchVector");

-- ────────────────────────────────────────────────────────────────
-- 3. Index HNSW pour la recherche vectorielle
--    Paramètres par défaut pgvector (m=16, ef_construction=64).
--    À ajuster si > 100k chunks.
-- ────────────────────────────────────────────────────────────────
CREATE INDEX "DocumentChunk_embedding_hnsw_idx"
  ON "DocumentChunk"
  USING hnsw ("embedding" vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);