"""Embedder — thin wrapper around sentence-transformers for semantic search.

Architecture:
    Provides a simple embedding interface used by RAGRetriever for semantic
    similarity matching. Gracefully degrades if sentence-transformers is not
    installed, allowing the system to fall back to exact-hash-only matching.

    The singleton pattern ensures all components use the same model version,
    preventing embedding drift across requests.

What to customize:
    - Change the model name/ID in ``_get_model`` (default: all-MiniLM-L6-v2, 384-dim).
    - Replace with a different embedding provider (OpenAI, Cohere, etc.)
      by implementing the same ``embed`` / ``embed_batch`` interface.
    - Adjust ``batch_size`` in ``embed_batch`` for throughput tuning.

Pattern:
    Singleton + Adapter — single model instance shared across the application,
    with a clean interface that can be swapped for alternative providers.
"""

from __future__ import annotations

import structlog

log = structlog.get_logger()

# Lazy load — sentence-transformers is a heavy import
_model_instance = None


def _get_model():
    """Lazy-load the sentence-transformers model."""
    global _model_instance
    if _model_instance is not None:
        return _model_instance

    try:
        from sentence_transformers import SentenceTransformer

        _model_instance = SentenceTransformer("all-MiniLM-L6-v2")
        log.info("embedder_loaded", model="all-MiniLM-L6-v2", dim=384)
        return _model_instance
    except ImportError:
        log.warning("sentence_transformers_not_installed")
        return None
    except Exception as e:
        log.error("embedder_load_error", error=str(e))
        return None


class Embedder:
    """Generates 384-dim embeddings using all-MiniLM-L6-v2.

    Gracefully returns None if sentence-transformers is not installed,
    so the RAG system falls back to exact-hash-only matching.

    Usage::

        embedder = get_embedder()
        if embedder.is_available:
            vec = embedder.embed("some text")   # list[float] | None
            vecs = embedder.embed_batch(["a", "b"])  # list[list[float] | None]
    """

    def __init__(self) -> None:
        self._available: bool | None = None

    @property
    def is_available(self) -> bool:
        if self._available is None:
            self._available = _get_model() is not None
        return self._available

    def embed(self, text: str) -> list[float] | None:
        """Compute embedding for a single text string.

        Returns 384-dim float list, or None if embedder unavailable or text is empty.
        """
        if not text or not text.strip():
            return None

        model = _get_model()
        if model is None:
            return None

        try:
            embedding = model.encode(text, normalize_embeddings=True)
            return embedding.tolist()
        except Exception as e:
            log.warning("embed_error", error=str(e), text=text[:50])
            return None

    def embed_batch(self, texts: list[str]) -> list[list[float] | None]:
        """Compute embeddings for multiple texts.

        Returns list of 384-dim float lists. Failed entries are None.
        """
        model = _get_model()
        if model is None:
            return [None] * len(texts)

        try:
            embeddings = model.encode(texts, normalize_embeddings=True, batch_size=32)
            return [e.tolist() for e in embeddings]
        except Exception as e:
            log.warning("embed_batch_error", error=str(e), count=len(texts))
            return [None] * len(texts)


_global_embedder: Embedder | None = None


def get_embedder() -> Embedder:
    """Get the singleton Embedder instance.

    Ensures all components use the same model version,
    preventing embedding drift across requests.
    """
    global _global_embedder
    if _global_embedder is None:
        _global_embedder = Embedder()
    return _global_embedder
