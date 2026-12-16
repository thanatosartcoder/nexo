# ADR-0004 · Búsqueda híbrida en el Context Hub

**Estado:** aceptada (2026-12-14)

**Decisión.** `search_memory` combina FTS5 (palabras clave, incluido en SQLite) con embeddings calculados localmente (transformers.js, modelo pequeño tipo MiniLM) guardados en sqlite-vec. Los resultados se fusionan con Reciprocal Rank Fusion.

**Por qué.** Es local-first, gratis y privado. Las suscripciones no ofrecen embeddings y la spec prohíbe reutilizar sus tokens. Una API aparte implicaría otra key y enviar el código a un tercero.
