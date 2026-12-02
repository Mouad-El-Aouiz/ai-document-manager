# ADR-0016 — Schéma final de DocumentChunk

- **Statut :** Accepté
- **Date :** 2026-12-01
- **Portée :** Phase 3 (Pipeline IA)

## Contexte

Le chunking produit des fragments de texte rattachés à une version de document. Le schéma initial (Phase 1) était minimal : `(documentId, chunkIndex)`, sans métadonnées de position ni lien strict à une version.

## Décision

### 1. Ancrage strict à `DocumentVersion`

- `documentVersionId` devient **NOT NULL**.
- L'ancien index unique `(documentId, chunkIndex)` est remplacé par `(documentVersionId, chunkIndex)`.

**Pourquoi :** un chunk est issu d'un fichier physique (version), pas d'un conteneur logique (document). Deux versions d'un même document ont chacune leurs `chunkIndex` 0, 1, 2…

### 2. Métadonnées de position

- `pageNumber Int?` : numéro de page (PDF uniquement, nullable).
- `startOffset Int`, `endOffset Int` : offsets dans le texte original (utiles pour le highlighting et la ré-indexation).

### 3. `errorCode` et `errorMessage` sur `DocumentVersion`

- `errorCode String?` : code normalisé (`NO_TEXT_LAYER`, `CORRUPTED_FILE`, `UNSUPPORTED_MIME`, `TOO_MANY_CHUNKS`, `DIMENSION_MISMATCH`, `PROCESSING_ERROR`).
- `errorMessage String?` : message humain, max 500 chars.

**Pourquoi :** le pipeline doit signaler un échec de traitement, et le front doit pouvoir brancher une UI sur des codes stables.

### 4. Insertion vectorielle via `$executeRaw` + `Prisma.join`

- Prisma ne type pas les colonnes `Unsupported("vector(768)")`.
- On compose des fragments `Prisma.sql` sûrs (paramétrés) et on les joint pour un `INSERT INTO ... VALUES (...), (...)`.
- Le vecteur est passé sous forme de string `[0.1,0.2,...]` castée `::vector` (support natif pgvector).

### 5. Cascade sur suppression de version

- La FK `(documentVersionId) → DocumentVersion(id)` est passée de `SetNull` à `Cascade`.
- Un chunk orphelin (sans version) n'a aucune raison d'exister : si la version est purgée, les chunks le sont aussi.

### 6. Idempotence du pipeline

- Le pipeline fait toujours `deleteByVersion` puis `insertMany`.
- Re-traitement = même état final. Pas de doublons possibles.

## Conséquences

- **Positives :** isolation par version, traçabilité précise, idempotence garantie.
- **Négatives :** la migration `20261201000000_chunk_finalize` contient un `DELETE FROM "DocumentChunk" WHERE "documentVersionId" IS NULL` (safe : aucun chunk réel en dev). En prod, cette étape serait un no-op.
