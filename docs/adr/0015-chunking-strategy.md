# ADR-0015 — Stratégie de chunking

- **Statut :** Accepté
- **Date :** 2026-12-01
- **Portée :** Phase 3 (Pipeline IA)

## Contexte

Les documents doivent être découpés en chunks avant l'embedding. Chaque chunk doit être assez grand pour contenir une idée complète, mais assez petit pour respecter les limites du modèle (`nomic-embed-text` : 8192 tokens max, mais performances optimales à 512).

## Décision

### 1. Chunking token-based (pas char-based)

- Utilisation de `js-tiktoken` avec l'encoder `cl100k_base`.
- Taille cible : 512 tokens (configurable via `CHUNK_SIZE_TOKENS`).
- Overlap : 64 tokens (configurable via `CHUNK_OVERLAP_TOKENS`).

**Pourquoi token-based :** la limite d'Ollama est exprimée en tokens. Le char-based conduirait à des dépassements.

**Pourquoi `cl100k_base` et pas un tokenizer nomic :** nomic-embed-text ne fournit pas de tokenizer JS officiel. `cl100k_base` est une approximation avec < 5% d'écart sur du texte latin. Acceptable pour notre cas.

### 2. Priorité aux frontières sémantiques

Ordre de préférence pour la coupe :

1. Fin de paragraphe (`\n\n`)
2. Fin de phrase (`.`, `!`, `?`, `;`)
3. Dernier espace
4. Coupe forcée

On ne coupe **jamais** dans la première moitié du chunk cible (min 50% de la taille visée), sauf si aucun point de coupe n'existe.

### 3. Garde-fous

- Texte < 10 caractères → `[]` (pas de chunk, sera `FAILED` avec `NO_TEXT_LAYER`).
- `chunks.length > MAX_CHUNKS_PER_DOCUMENT` (5000 par défaut) → `ChunkingError` avec `reason = 'TOO_MANY_CHUNKS'`.

### 4. Overlap et déduplication

- L'overlap est calculé en tokens (64 par défaut).
- Le curseur avance d'au moins 1 caractère (protection contre les boucles infinies si le texte n'a pas d'espaces).

## Conséquences

- **Positives :** compatible avec les limites du modèle, chunks sémantiquement cohérents.
- **Négatives :** ajout de `js-tiktoken` (~500 Ko). Le décodage peut être 2x plus lent que l'encodage, mais reste négligeable sur 100 Mo max.
