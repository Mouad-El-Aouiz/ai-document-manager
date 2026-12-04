# ADR-0018 — Conventions du pipeline IA

- **Statut :** Accepté
- **Date :** 2026-12-03
- **Portée :** Phase 3 (Pipeline IA)

## Contexte

Le pipeline transforme un fichier en chunks indexés. Il doit être robuste, observable, et récupérable en cas d'échec.

## Décision

### 1. Cycle de vie d'une version

PENDING_UPLOAD → UPLOADED → PROCESSING → READY
↓
FAILED (avec errorCode)

- L'auto-trigger se fait à `UPLOADED → PROCESSING`.
- Les images restent `UPLOADED` (skip, pas de `FAILED`).

### 2. Codes d'erreur stables

| Code                 | Origine                              |
| -------------------- | ------------------------------------ |
| `NO_TEXT_LAYER`      | `NoTextLayerError` (PDF scanné)      |
| `CORRUPTED_FILE`     | `CorruptedFileError`                 |
| `UNSUPPORTED_MIME`   | `UnsupportedMimeError`               |
| `TOO_MANY_CHUNKS`    | `ChunkingError.reason`               |
| `DIMENSION_MISMATCH` | `EmbeddingError` (validation Ollama) |
| `PROCESSING_ERROR`   | Catch-all                            |

### 3. Retry

- BullMQ : 3 tentatives, backoff exponentiel (5s → 10s → 20s).
- Échec final → statut `FAILED` en base + audit log.
- Reprocess manuel via `POST /reprocess`.

### 4. Idempotence

- Re-traitement = `deleteByVersion` + `insertMany`.
- Si la version est déjà `READY`, le job sort (no-op).
- Aucun doublon possible.

### 5. Dimension figée

- 768 dimensions partout (DB, Zod, Ollama).
- Tout embedding hors dimension → `DIMENSION_MISMATCH` + `FAILED`.

### 6. Audit

- `DOCUMENT_PROCESSING_STARTED`, `COMPLETED`, `FAILED`.
- Écrits dans la même transaction que le changement de statut.

### 7. S3 & DB

- Le téléchargement S3 est **hors transaction**.
- L'insertion en base est **dans une transaction courte**.
- Aucun appel Ollama dans une transaction.

## Conséquences

- **Positives :** pipeline résilient, observable, idempotent.
- **Négatives :** dépendance à Ollama (peut être down), latence de traitement variable selon la taille du fichier.
