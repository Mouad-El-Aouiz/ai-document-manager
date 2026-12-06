# ADR-0020 — Recherche vectorielle

- **Statut :** Accepté
- **Date :** 2026-12-04
- **Portée :** Phase 4 (Recherche)

## Contexte

Les chunks ont des embeddings `vector(768)`. Il faut pouvoir retrouver les chunks sémantiquement proches d'une requête, à partir de l'embedding de cette requête.

## Décision

### 1. Index HNSW

- `CREATE INDEX ... USING hnsw (embedding vector_cosine_ops) WITH (m=16, ef_construction=64)`.
- Paramètres par défaut pgvector. À ajuster si > 100k chunks.

**Pourquoi HNSW vs IVFFlat :** HNSW offre un meilleur rappel (recall) à requête comparable, et ne nécessite pas de phase de training. Le coût d'insertion est plus élevé, mais notre pipeline est en batch, pas temps réel. Pour un projet avec ~10k-100k chunks, HNSW est le bon choix.

**Pourquoi cosinus vs L2 :** nomic-embed-text normalise ses embeddings (L2). Cosinus et L2 donneraient le même classement. Cosinus est plus explicite (`similarity = 1 - distance`) et reste robuste si un futur modèle ne normalise pas.

### 2. Top-K sans pagination (7.2)

- `LIMIT min(limit, 50)`.
- Pas de curseur. Justification : HNSW ne garantit pas un ordre stable quand de nouveaux vecteurs sont insérés. Un curseur `(similarity, id)` serait instable.

**Pour la pagination :** elle sera ajoutée en 7.4 via un offset simple, avec une note « stable tant que le corpus est statique ». Ou bien en 7.3 (hybride) via RRF, qui donne un ranking plus stable.

### 3. `similarity = 1 - distance`

- `<=>` retourne `[0, 2]` (0 = identique, 2 = opposé).
- On expose `similarity ∈ [-1, 1]` (1 = identique).

### 4. Embed dans la transaction (trade-off)

- `searchVector` appelle `embeddingProvider.embedOne` **avant** le repository, mais dans la même `withTenant`.
- La transaction est read-only et l'embed prend < 200ms. Le coût (tenir une connexion) est acceptable pour ce cas.
- En 7.4, si nécessaire, on restructurera pour embed hors transaction.

### 5. `minSimilarity` optionnel

- Filtre les résultats en dessous d'un seuil.
- Utile en 7.3 (hybride) et Phase 5 (RAG) pour ne pas injecter de bruit.

## Conséquences

- **Positives :** recherche sémantique rapide et pertinente. Index unique, pas de maintenance.
- **Négatives :** pagination limitée en 7.2 (top-K only). Améliorée en 7.3/7.4.
