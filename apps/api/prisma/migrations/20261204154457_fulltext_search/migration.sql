-- ────────────────────────────────────────────────────────────────
-- 1. Ajout des colonnes searchVector (nullable, remplie par trigger)
-- ────────────────────────────────────────────────────────────────
ALTER TABLE "DocumentChunk" ADD COLUMN "searchVector" tsvector;
ALTER TABLE "Document" ADD COLUMN "searchVector" tsvector;

-- ────────────────────────────────────────────────────────────────
-- 2. Trigger pour DocumentChunk
-- ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_chunk_search_vector()
RETURNS trigger AS $$
BEGIN
  NEW."searchVector" := to_tsvector('french', coalesce(NEW."content", ''));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER chunk_search_vector_trigger
BEFORE INSERT OR UPDATE OF "content" ON "DocumentChunk"
FOR EACH ROW EXECUTE FUNCTION update_chunk_search_vector();

-- ────────────────────────────────────────────────────────────────
-- 3. Trigger pour Document
-- ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_document_search_vector()
RETURNS trigger AS $$
BEGIN
  NEW."searchVector" := to_tsvector('french',
    coalesce(NEW."name", '') || ' ' || coalesce(NEW."metadata"::text, '')
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER document_search_vector_trigger
BEFORE INSERT OR UPDATE OF "name", "metadata" ON "Document"
FOR EACH ROW EXECUTE FUNCTION update_document_search_vector();

-- ────────────────────────────────────────────────────────────────
-- 4. Backfill des lignes existantes
-- ────────────────────────────────────────────────────────────────
UPDATE "DocumentChunk"
SET "searchVector" = to_tsvector('french', coalesce("content", ''));

UPDATE "Document"
SET "searchVector" = to_tsvector('french',
  coalesce("name", '') || ' ' || coalesce("metadata"::text, '')
);

-- ────────────────────────────────────────────────────────────────
-- 5. Index GIN
-- ────────────────────────────────────────────────────────────────
CREATE INDEX "DocumentChunk_searchVector_idx" ON "DocumentChunk" USING GIN ("searchVector");
CREATE INDEX "Document_searchVector_idx" ON "Document" USING GIN ("searchVector");