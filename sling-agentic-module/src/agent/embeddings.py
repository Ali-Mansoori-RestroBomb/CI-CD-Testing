"""Free local embeddings (fastembed / ONNX, no torch) for Sling's semantic cache + product-help.

The model loads lazily and is a singleton. If fastembed isn't installed the callers degrade
gracefully to exact-string / keyword matching (embed() returns None, is_available() is False).
"""

import structlog

log = structlog.get_logger()

_MODEL_NAME = "BAAI/bge-small-en-v1.5"  # 384-dim, small ONNX; swap to multilingual-e5 for stronger Hinglish
_model = None
_tried = False


def _get_model():
    global _model, _tried
    if _tried:
        return _model
    _tried = True
    try:
        from fastembed import TextEmbedding
        _model = TextEmbedding(_MODEL_NAME)
        log.info("sling_embedder_loaded", model=_MODEL_NAME)
    except Exception as e:  # not installed / download failed → graceful degrade
        log.warning("sling_embedder_unavailable", error=str(e))
        _model = None
    return _model


def is_available() -> bool:
    return _get_model() is not None


def embed(text: str) -> list[float] | None:
    """One embedding vector (list[float]) or None if unavailable/empty. SYNCHRONOUS — call via
    asyncio.to_thread from async code so the first (model-loading) call doesn't block the loop."""
    if not text or not text.strip():
        return None
    m = _get_model()
    if m is None:
        return None
    try:
        vec = next(iter(m.embed([text])))
        return [float(x) for x in vec]
    except Exception as e:
        log.warning("sling_embed_error", error=str(e))
        return None


def embed_batch(texts: list[str]) -> list[list[float] | None]:
    m = _get_model()
    if m is None or not texts:
        return [None] * len(texts)
    try:
        return [[float(x) for x in v] for v in m.embed(texts)]
    except Exception as e:
        log.warning("sling_embed_batch_error", error=str(e))
        return [None] * len(texts)


def cosine(a: list[float] | None, b: list[float] | None) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = sum(x * x for x in a) ** 0.5
    nb = sum(x * x for x in b) ** 0.5
    return dot / (na * nb) if na and nb else 0.0
