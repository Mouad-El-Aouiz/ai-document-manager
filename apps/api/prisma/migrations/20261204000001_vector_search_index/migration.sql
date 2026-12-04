-- ────────────────────────────────────────────────────────────────
-- Index HNSW sur les embeddings pour la recherche vectorielle.
-- Paramètres par défaut pgvector (m=16, ef_construction=64).
-- À ajuster si > 100k chunks (augmenter m ou ef_construction).
--
-- Distance cosinus (<=>) car les embeddings nomic-embed-text sont
-- normalisés L2 (cf. doc du modèle) : cosinus et L2 donnent le même
-- classement, mais cosinus est plus robuste aux variations de norme.
-- ────────────────────────────────────────────────────────────────
CREATE INDEX "DocumentChunk_embedding_hnsw_idx"
  ON "DocumentChunk"
  USING hnsw ("embedding" vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);