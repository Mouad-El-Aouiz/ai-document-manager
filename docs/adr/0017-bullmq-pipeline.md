# ADR-0017 — Pipeline d'orchestration BullMQ

- **Statut :** Accepté
- **Date :** 2026-12-02
- **Portée :** Phase 3 (Pipeline IA)

## Contexte

Le traitement des documents (extraction + chunking + embeddings) est long. Il doit être asynchrone, résistant aux pannes, et ne pas bloquer l'API.

## Décision

### 1. Queue dédiée

- `document-processing` est séparée de `maintenance`.
- Concurrence de 2 workers pour ne pas saturer Ollama.

### 2. Déclenchement auto

- `completeUpload` publie immédiatement un job après succès.
- Job : `attempts: 3`, `backoff: exponential(5000)`.

### 3. Idempotence

- Le worker supprime les chunks existants (`deleteMany`) avant d'insérer.
- Si la version est `READY`, le job sort sans rien faire.

### 4. Gestion des erreurs

- Les erreurs d'extraction sont mappées vers `errorCode` (`NO_TEXT_LAYER`, `CORRUPTED_FILE`, `UNSUPPORTED_MIME`).
- Si les 3 tentatives échouent, la version reste `FAILED`.
- Route `POST /reprocess` pour relancer manuellement.

### 5. S3 & DB

- Téléchargement S3 hors transaction.
- Insertion en base (`$executeRaw`) dans une transaction courte, avec `Prisma.join` pour la performance.

## Conséquences

- **Positives :** API non bloquante, retry automatique, résilience.
- **Négatives :** le worker consomme de la RAM et du CPU.
