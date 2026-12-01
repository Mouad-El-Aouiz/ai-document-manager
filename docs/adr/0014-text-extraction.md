# ADR-0014 — Extraction de texte

- **Statut :** Accepté
- **Date :** 2026-12-01
- **Portée :** Phase 3 (Pipeline IA)

## Contexte

Le pipeline doit transformer un fichier (PDF, DOCX, XLSX, TXT) en texte brut avant le chunking et l'embedding.

## Décision

### 1. Moteurs par format

| Format     | Librairie        | Raison                                         |
| ---------- | ---------------- | ---------------------------------------------- |
| PDF        | `pdfjs-dist`     | Moteur Firefox, gère les PDF complexes, pur JS |
| DOCX       | `mammoth`        | Best-of-breed pour l'extraction Word → texte   |
| XLSX       | `xlsx` (SheetJS) | Standard de facto, gère toutes les feuilles    |
| TXT/MD/CSV | Lecture directe  | `Buffer.toString('utf-8')`                     |

### 2. Interface `TextExtractor`

- `supportedMimeTypes: readonly string[]`
- `extract(buffer, mimeType): Promise<ExtractedText>`
- Registre `ExtractorRegistry.get(mimeType)` → extracteur ou throw `UnsupportedMimeError`.

### 3. Détection des cas d'erreur

- **PDF scanné** : si le texte extrait est vide après trim → `NoTextLayerError`.
- **Fichier corrompu** : erreur de parsing → `CorruptedFileError` avec `cause` préservée.
- **MIME non supporté** : `UnsupportedMimeError`.

Le pipeline mappe ces erreurs vers `DocumentVersion.errorCode` :

- `NO_TEXT_LAYER` → `NoTextLayerError`
- `CORRUPTED_FILE` → `CorruptedFileError`
- `UNSUPPORTED_MIME` → `UnsupportedMimeError`

### 4. Hors périmètre

- **OCR** : les PDF scannés échouent explicitement. Point d'extension : brancher `tesseract.js` ou un service cloud.
- **Streaming** : les fichiers sont chargés en RAM (limite 100 Mo déjà imposée par l'upload).
- **Formats exotiques** : RTF, ODT, HTML → `UNSUPPORTED_MIME`.

## Conséquences

- **Positives :** pipeline simple et déterministe, erreurs explicites, ajout de formats trivial.
- **Négatives :** ajout de 3 dépendances lourdes (~15 Mo). Acceptable pour une API Node.
