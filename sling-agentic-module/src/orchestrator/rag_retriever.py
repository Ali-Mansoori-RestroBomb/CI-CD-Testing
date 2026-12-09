"""RAGRetriever — semantic result retrieval with smart fallback chain.

Architecture:
    Sits between the template tier (Tier 3) and the LLM fallback (Tier 4)
    as a "Tier 3.5" in the resolution cascade. Uses both exact-hash and
    semantic (embedding-based) fuzzy lookup to retrieve previously resolved
    results from the cache.

    Four retrieval modes (smart fallback chain):
    1. EXACT:       SHA256 hash match (same scope)     -> confidence 1.0
    2. FUZZY-SAME:  Fuzzy match (same context + scope) -> confidence 0.85
    3. FUZZY-CROSS: Fuzzy match (different context)    -> confidence 0.75
    4. FUZZY-GLOBAL: Fuzzy match (any scope)           -> confidence 0.60

    When RAG returns a high-confidence match, the input is resolved WITHOUT
    calling the LLM, saving cost and latency.

What to customize:
    - Inject your own ``CacheRepository`` implementation.
    - Adjust ``fuzzy_threshold`` for your embedding model's similarity scale.
    - Override ``_smart_fuzzy_chain`` for custom fallback logic.
    - Implement ``_log_audit`` for your audit trail system.

Pattern:
    Chain of Responsibility + Repository — tries progressively broader
    search scopes until a match is found or all tiers are exhausted.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass

import structlog

from src.orchestrator.cache import CacheRepository
from src.orchestrator.embedder import Embedder, get_embedder

log = structlog.get_logger()


# =============================================================================
# Retrieval context
# =============================================================================


@dataclass
class RetrievalContext:
    """Contextual signals for retrieval scoring and fallback chain.

    Passed from the resolution engine to guide the retrieval strategy.
    All fields are optional — the retriever degrades gracefully when
    context is unavailable.
    """

    context_type: str | None = None     # e.g., "technical", "business"
    domain: str | None = None           # e.g., "data_engineering"
    input_type: str = ""                # e.g., "text", "textarea"
    input_category: str = ""            # e.g., "behavioral", "identity"
    scope_level: str | None = None      # e.g., "entry", "mid", "senior"

    @property
    def has_context_type(self) -> bool:
        return bool(self.context_type)

    @property
    def has_domain(self) -> bool:
        return bool(self.domain)


# =============================================================================
# Confidence tiers
# =============================================================================

_FALLBACK_CONFIDENCE = {
    "exact_scoped": 1.0,
    "exact_global": 0.95,
    "fuzzy_same_context": 0.85,
    "fuzzy_cross_context": 0.75,
    "fuzzy_global": 0.60,
    "template": 0.50,
}


# =============================================================================
# Data structures
# =============================================================================


@dataclass
class RAGResult:
    """A retrieved result from the cache."""

    question: str
    answer: str
    confidence: float
    source: str             # "rag_exact" | "rag_fuzzy"
    similarity: float       # 1.0 for exact, cosine similarity for fuzzy
    input_type: str | None = None
    context_label: str | None = None
    retrieval_tier: str = ""
    context_match: dict | None = None


# =============================================================================
# The retriever
# =============================================================================


class RAGRetriever:
    """Semantic result retrieval using cache + embeddings.

    Usage in the resolution cascade::

        Tier 3 (templates) fails ->
        Tier 3.5 (RAG) tries exact hash, then smart fuzzy fallback chain ->
        Tier 4 (LLM) only if RAG also fails

    After Tier 4 succeeds, the answer is stored back into the cache
    so future similar queries can be answered by RAG.

    Usage::

        retriever = RAGRetriever()
        results = await retriever.retrieve(
            question="What is your experience with Python?",
            session=db_session,
            input_type="textarea",
        )
        if results:
            use(results[0].answer)
    """

    def __init__(
        self,
        embedder: Embedder | None = None,
        exact_threshold: float = 1.0,
        fuzzy_threshold: float = 0.92,
    ):
        self._embedder = embedder or get_embedder()
        self._exact_threshold = exact_threshold
        self._fuzzy_threshold = fuzzy_threshold

    async def retrieve(
        self,
        question: str,
        cache_repo: CacheRepository,
        input_type: str | None = None,
        context_label: str | None = None,
        k: int = 3,
        scope_id: str | None = None,
        retrieval_ctx: RetrievalContext | None = None,
    ) -> list[RAGResult]:
        """Retrieve matching results via the smart fallback chain.

        Tries tiers in order; returns as soon as a match is found:
        1. Exact hash match (scoped)
        2. Fuzzy match (same context, same scope)
        3. Fuzzy match (cross-context, same scope)
        4. Fuzzy match (global, any scope)

        Args:
            question:       The query text to match against.
            cache_repo:     Cache repository instance.
            input_type:     Optional input type filter.
            context_label:  Optional context label filter.
            k:              Max number of results to return.
            scope_id:       Scope identifier for multi-tenant isolation.
            retrieval_ctx:  Additional context for smart fallback.

        Returns:
            List of RAGResult sorted by similarity (descending).
        """
        start = time.monotonic()
        results: list[RAGResult] = []

        # 1. Exact hash match
        try:
            exact = await cache_repo.get_exact(question, scope_id=scope_id)
            if exact:
                tier = "exact_scoped" if getattr(exact, "scope_id", None) == scope_id else "exact_global"
                results.append(RAGResult(
                    question=exact.question_raw,
                    answer=exact.answer,
                    confidence=exact.confidence or 0.9,
                    source="rag_exact",
                    similarity=1.0,
                    input_type=exact.input_type,
                    context_label=exact.context_label,
                    retrieval_tier=tier,
                    context_match={"exact_hash": True},
                ))
                log.debug(
                    "rag_exact_hit",
                    question=question[:50],
                    tier=tier,
                    latency_ms=int((time.monotonic() - start) * 1000),
                )
                return results
        except Exception as e:
            log.warning("rag_exact_error", error=str(e))

        # 2-4. Smart fuzzy fallback chain
        if self._embedder.is_available:
            try:
                embedding = self._embedder.embed(question)
                if embedding:
                    result = await self._smart_fuzzy_chain(
                        embedding=embedding,
                        question=question,
                        cache_repo=cache_repo,
                        input_type=input_type,
                        scope_id=scope_id,
                        retrieval_ctx=retrieval_ctx,
                    )
                    if result:
                        results.append(result)
                        log.debug(
                            "rag_fuzzy_hit",
                            question=question[:50],
                            tier=result.retrieval_tier,
                            similarity=round(result.similarity, 3),
                            latency_ms=int((time.monotonic() - start) * 1000),
                        )
            except Exception as e:
                log.warning("rag_fuzzy_error", error=str(e))

        latency = int((time.monotonic() - start) * 1000)
        if not results:
            log.debug("rag_miss", question=question[:50], latency_ms=latency)

        return results[:k]

    async def _smart_fuzzy_chain(
        self,
        embedding: list[float],
        question: str,
        cache_repo: CacheRepository,
        input_type: str | None,
        scope_id: str | None,
        retrieval_ctx: RetrievalContext | None,
    ) -> RAGResult | None:
        """Execute the smart fuzzy fallback chain.

        Tier 2: Fuzzy + same context + same scope -> confidence cap 0.85
        Tier 3: Fuzzy + any context + same scope  -> confidence cap 0.75
        Tier 4: Fuzzy + global (any scope)         -> confidence cap 0.60
        """
        # Tier 2: Same context, same scope
        if scope_id and retrieval_ctx and retrieval_ctx.has_context_type:
            result = await self._fuzzy_lookup(
                embedding=embedding,
                cache_repo=cache_repo,
                input_type=input_type,
                scope_id=scope_id,
                threshold=self._fuzzy_threshold,
            )
            if result:
                if self._context_matches(result.context_label, retrieval_ctx.context_type):
                    result.retrieval_tier = "fuzzy_same_context"
                    result.confidence = min(
                        result.confidence,
                        _FALLBACK_CONFIDENCE["fuzzy_same_context"],
                    )
                    result.source = "rag_fuzzy"
                    result.context_match = {
                        "context_match": True,
                        "same_scope": True,
                        "context_type": retrieval_ctx.context_type,
                    }
                    return result

        # Tier 3: Cross-context, same scope
        if scope_id:
            result = await self._fuzzy_lookup(
                embedding=embedding,
                cache_repo=cache_repo,
                input_type=input_type,
                scope_id=scope_id,
                threshold=self._fuzzy_threshold,
            )
            if result:
                result.retrieval_tier = "fuzzy_cross_context"
                result.confidence = min(
                    result.confidence,
                    _FALLBACK_CONFIDENCE["fuzzy_cross_context"],
                )
                result.source = "rag_fuzzy"
                result.context_match = {
                    "context_match": False,
                    "same_scope": True,
                }
                return result

        # Tier 4: Global (any scope)
        result = await self._fuzzy_lookup(
            embedding=embedding,
            cache_repo=cache_repo,
            input_type=input_type,
            scope_id=None,
            threshold=max(self._fuzzy_threshold, 0.93),
        )
        if result:
            result.retrieval_tier = "fuzzy_global"
            result.confidence = min(
                result.confidence,
                _FALLBACK_CONFIDENCE["fuzzy_global"],
            )
            result.source = "rag_fuzzy"
            result.context_label = None  # Anonymize
            result.context_match = {
                "context_match": False,
                "same_scope": False,
                "global": True,
            }
            return result

        return None

    async def _fuzzy_lookup(
        self,
        embedding: list[float],
        cache_repo: CacheRepository,
        input_type: str | None,
        scope_id: str | None,
        threshold: float,
    ) -> RAGResult | None:
        """Attempt a single fuzzy retrieval at a given tier."""
        try:
            fuzzy = await cache_repo.get_fuzzy(
                embedding=embedding,
                threshold=threshold,
                input_type=input_type,
                scope_id=scope_id,
            )
            if fuzzy:
                similarity = threshold
                if hasattr(fuzzy, "embedding") and fuzzy.embedding is not None:
                    try:
                        import numpy as np
                        q_vec = np.array(embedding)
                        c_vec = np.array(fuzzy.embedding)
                        similarity = float(np.dot(q_vec, c_vec) / (
                            np.linalg.norm(q_vec) * np.linalg.norm(c_vec)
                        ))
                    except Exception:
                        similarity = threshold

                return RAGResult(
                    question=fuzzy.question_raw,
                    answer=fuzzy.answer,
                    confidence=fuzzy.confidence or 0.85,
                    source="rag_fuzzy",
                    similarity=similarity,
                    input_type=fuzzy.input_type,
                    context_label=fuzzy.context_label,
                    retrieval_tier="",
                )
        except Exception as e:
            log.debug("rag_fuzzy_tier_error", error=str(e))

        return None

    @staticmethod
    def _context_matches(context_label: str | None, context_type: str | None) -> bool:
        """Check if a cached result's context label matches the current context."""
        if not context_label or not context_type:
            return False
        return context_type.lower() in context_label.lower()

    async def store_result(
        self,
        question: str,
        answer: str,
        confidence: float,
        source_model: str,
        cache_repo: CacheRepository,
        input_type: str | None = None,
        context_label: str | None = None,
        scope_id: str | None = None,
    ) -> None:
        """Store a successful result in the cache for future RAG retrieval.

        Called after Tier 4 (LLM) successfully resolves an input.
        Computes embedding if embedder is available.
        """
        embedding = None
        if self._embedder.is_available:
            embedding = self._embedder.embed(question)

        try:
            await cache_repo.store(
                question_raw=question,
                input_type=input_type,
                answer=answer,
                confidence=confidence,
                source_model=source_model,
                context_label=context_label,
                embedding=embedding,
                scope_id=scope_id,
            )
            log.debug(
                "rag_result_stored",
                question=question[:50],
                has_embedding=embedding is not None,
            )
        except Exception as e:
            log.warning("rag_store_error", error=str(e), question=question[:50])

    def format_few_shot(
        self,
        results: list[RAGResult],
        max_examples: int = 3,
    ) -> str:
        """Format RAG results as few-shot examples for LLM prompts.

        When RAG retrieves similar (but not identical) queries,
        these are injected into the LLM prompt as examples to guide
        its response format and content.
        """
        if not results:
            return ""

        examples = []
        for i, result in enumerate(results[:max_examples]):
            sim_label = "exact" if result.source == "rag_exact" else f"sim={result.similarity:.2f}"

            tier_info = ""
            if result.retrieval_tier:
                tier_info = f", tier={result.retrieval_tier}"

            context_info = ""
            if result.context_match:
                ctx_parts = []
                if result.context_match.get("context_match"):
                    ctx_parts.append(f"ctx={result.context_match.get('context_type', '?')}")
                if result.context_match.get("same_scope"):
                    ctx_parts.append("same_scope")
                if result.context_match.get("global"):
                    ctx_parts.append("global")
                if ctx_parts:
                    context_info = f", ctx=[{', '.join(ctx_parts)}]"

            examples.append(
                f"Example {i + 1} ({sim_label}{tier_info}{context_info}):\n"
                f"  Q: {result.question}\n"
                f"  A: {result.answer}"
            )

        header = "## Similar Queries & Results (from previous resolutions)"
        return f"{header}\n" + "\n\n".join(examples)
