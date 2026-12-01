# ADR-0013 — Abstraction EmbeddingProvider et modèle nomic-embed-text

- **Statut :** Accepté
- **Date :** 2026-12-01
- **Portée :** Phase 3 (Pipeline IA)

## Contexte

Le pipeline doit transformer les chunks de texte en vecteurs (embeddings) pour la recherche sémantique. En dev, on utilise Ollama local. En prod (budget 0), on utilisera une API gratuite (Gemini/Groq). L'interface doit permettre le changement sans réécrire le pipeline.

## Décision

### 1. Interface unique

- `EmbeddingProvider` définit `embedOne`, `embedBatch`, `dimension`, `modelName`.
- Localisé dans `packages/shared`, consommé par l'API et le worker.

### 2. Modèle nomic-embed-text (768 dimensions)

- Modèle open-source performant pour le texte, tourne sur Ollama.
- Dimension figée à 768 dans le schéma Prisma (`vector(768)`).
- **Strictement interdit** de mélanger les dimensions entre dev et prod. La validation Zod rejette tout vecteur qui n'a pas 768 floats.

### 3. Implémentation Ollama

- Fetch natif (pas de SDK).
- Batching par 10 (configurable) pour éviter les timeouts.
- Retry automatique : 3 tentatives avec backoff (1s, 2s), timeout 30s par requête.
- Validation Zod du payload Ollama.

### 4. FakeEmbeddingProvider

- Génère des vecteurs déterministes basés sur un hash SHA-256.
- Utilisé pour les tests unitaires et E2E (pas de réseau).
- Normalisé L2 (comme un vrai modèle).

## Conséquences

- **Positives :** Découplage fort, tests rapides, dimension garantie.
- **Négatives :** Dépendance à Ollama en local (ajout au docker-compose).
