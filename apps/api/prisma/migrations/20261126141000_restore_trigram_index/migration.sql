-- Restaure l'index GIN trigram sur "Document"."name".
--
-- Cet index est géré manuellement, hors de schema.prisma : il dépend de
-- l'extension pg_trgm et de la classe d'opérateurs gin_trgm_ops. La migration
-- 20261116145400_tags_and_metadata avait supprimé l'index créé par
-- 0006_tags_and_metadata ; celle-ci le rétablit.
--
-- IF NOT EXISTS rend la migration sûre sur les bases où l'index aurait été
-- recréé manuellement entre-temps ; elle est donc additive et ne casse pas
-- les bases existantes.
CREATE INDEX IF NOT EXISTS "Document_name_trgm_idx"
  ON "Document" USING GIN ("name" gin_trgm_ops);