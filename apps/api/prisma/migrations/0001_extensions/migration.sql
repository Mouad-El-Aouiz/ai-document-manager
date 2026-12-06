-- ────────────────────────────────────────────────────────────────
-- Extensions PostgreSQL requises par le projet.
-- Doivent être créées AVANT toutes les autres migrations.
-- ────────────────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;