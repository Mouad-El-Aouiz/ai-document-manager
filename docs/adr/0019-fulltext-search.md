# ADR-0019 — Recherche full-text

- **Statut :** Accepté
- **Date :** 2026-12-04
- **Portée :** Phase 4 (Recherche)

## Contexte

Les chunks indexés doivent être interrogeables par mots-clés, avant d'ajouter la recherche vectorielle et hybride.

## Décision

### 1. Colonnes tsvector générées

- `DocumentChunk.searchVector` = `to_tsvector('french', content)` (GENERATED STORED)
- `Document.searchVector` = `to_tsvector('french', name || ' ' || metadata::text)` (GENERATED STORED)
- Index GIN sur les deux.

**Pourquoi `french` config :** le projet est français. Le stemmer FR gère bien les mots français (`contrat` → `contrat`, `contrats` → `contrat`) et laisse les mots anglais intacts. Les stop words FR (`le`, `la`, `de`) sont filtrés, ce qui améliore le ranking.

**Pourquoi généré (STORED) :** toujours synchronisé avec la source, aucun trigger à maintenir, aucun risque de désynchro.

### 2. `websearch_to_tsquery` pour les requêtes

- Supporte `"phrase exacte"`, `word1 OR word2`, `-exclude`
- Ne throw jamais (ignore les caractères invalides)
- Paramétré via `$1` (pas d'injection SQL)

### 3. Ranking

- `ts_rank(searchVector, query)` (float8)
- Ordonné par `rank DESC, id DESC`
- Pagination par curseur `(rank, id)` encodé en base64

**Pourquoi cursor et pas offset :** les offsets sont instables si de nouveaux chunks sont insérés entre deux pages. Le curseur `(rank, id)` reste stable.

### 4. Scope de 7.1

- Recherche sur **chunks uniquement**.
- La recherche sur le **titre du document** sera intégrée en 7.3 (hybride) via un `title_boost` (RRF).

## Conséquences

- **Positives :** recherche FR/EN fonctionnelle, ranking par pertinence, filtres tenant-natifs.
- **Négatives :** `websearch_to_tsquery('french', 'le')` renvoie une requête vide (stop word) → 0 résultat. C'est un comportement standard mais surprenant. Documenté dans le README.
