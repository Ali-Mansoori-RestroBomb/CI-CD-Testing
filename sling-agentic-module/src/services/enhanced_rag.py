"""Enhanced RAG service -- hybrid retrieval with multi-signal scoring.

PURPOSE:
    Provides a production-ready RAG (Retrieval-Augmented Generation) pipeline
    that combines multiple retrieval sources with hybrid re-ranking. This is the
    core retrieval layer that feeds context into LLM prompts.

ARCHITECTURE:
    1. Exact match from a cache/knowledge base (highest confidence)
    2. Fuzzy semantic match with hybrid re-ranking (embedding + keyword + recency)
    3. Supplemental context from domain knowledge files
    4. Query expansion for broader recall
    5. Circuit breaker on embedding service for resilience

CUSTOMIZATION POINTS:
    - _QUERY_EXPANSIONS: Replace with domain-specific synonym mappings
      (e.g., medical terms, legal terminology, product names)
    - HybridScorer weights: Tune the 6-signal weights for your domain
    - RetrievalContext.format_for_llm: Customize the context formatting
      for your LLM prompt structure
    - EnhancedRAG.retrieve: Add or remove retrieval sources
    - _RetrievalMetrics: Extend with domain-specific counters

EXAMPLE DIRECTIONS:
    - E-commerce: Expand queries with product synonyms, score by purchase history
    - Legal: Expand with legal citations, weight recency heavily for case law
    - Customer support: Expand with product names, score by ticket resolution rate
    - Healthcare: Expand with medical terminology, weight source authority
"""
from __future__ import annotations

import math
import re
import time
import threading
import uuid
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Protocol

import structlog

log = structlog.get_logger()


# ---------------------------------------------------------------------------
# Retrieval metrics -- lightweight counters for observability (thread-safe)
# ---------------------------------------------------------------------------

class _RetrievalMetrics:
    """Thread-safe counters for RAG retrieval quality tracking.

    Tracks hit rates, latency percentiles, and source distribution so
    operators can monitor retrieval health without external tooling.
    Counters are monotonic and can be scraped by Prometheus / StatsD.
    """

    def __init__(self, max_latency_samples: int = 1000):
        self._lock = threading.Lock()
        self.total_queries = 0
        self.cache_hits = 0
        self.cache_misses = 0
        self.hybrid_used = 0
        self.expansion_used = 0
        self.embedding_failures = 0
        self.circuit_open_skips = 0
        self._max_latency_samples = max_latency_samples
        self._latencies_ms: list[int] = []

    def record_query(
        self,
        cache_hit: bool,
        hybrid_used: bool,
        expansion_used: bool,
        latency_ms: int,
    ) -> None:
        with self._lock:
            self.total_queries += 1
            if cache_hit:
                self.cache_hits += 1
            else:
                self.cache_misses += 1
            if hybrid_used:
                self.hybrid_used += 1
            if expansion_used:
                self.expansion_used += 1
            if len(self._latencies_ms) >= self._max_latency_samples:
                self._latencies_ms.pop(0)
            self._latencies_ms.append(latency_ms)

    def record_embedding_failure(self) -> None:
        with self._lock:
            self.embedding_failures += 1

    def record_circuit_open(self) -> None:
        with self._lock:
            self.circuit_open_skips += 1

    def snapshot(self) -> dict:
        """Return a point-in-time snapshot safe for JSON serialization."""
        with self._lock:
            p50 = p99 = 0
            if self._latencies_ms:
                sorted_lat = sorted(self._latencies_ms)
                p50 = sorted_lat[len(sorted_lat) // 2]
                p99 = sorted_lat[int(len(sorted_lat) * 0.99)]
            return {
                "total_queries": self.total_queries,
                "cache_hit_rate": round(
                    self.cache_hits / max(1, self.total_queries), 3
                ),
                "hybrid_use_rate": round(
                    self.hybrid_used / max(1, self.total_queries), 3
                ),
                "embedding_failures": self.embedding_failures,
                "circuit_open_skips": self.circuit_open_skips,
                "latency_p50_ms": p50,
                "latency_p99_ms": p99,
            }


# Module-level singleton -- importable for monitoring endpoints
retrieval_metrics = _RetrievalMetrics()


# ---------------------------------------------------------------------------
# Protocols -- define the interfaces your implementations must satisfy
# ---------------------------------------------------------------------------

class EmbedderProtocol(Protocol):
    """Protocol for embedding providers. Implement this for your embedding backend."""

    @property
    def is_available(self) -> bool: ...

    def embed(self, text: str) -> list[float] | None: ...


class CacheRepositoryProtocol(Protocol):
    """Protocol for the answer/knowledge cache backend.

    CUSTOMIZE: Implement this with your database (PostgreSQL + pgvector,
    Pinecone, Weaviate, Redis, etc.).
    """

    async def get_exact(
        self, question: str, *, user_id: uuid.UUID | None = None
    ) -> Any | None: ...

    async def get_fuzzy_candidates(
        self,
        embedding: list[float],
        threshold: float,
        *,
        field_type: str | None = None,
        user_id: uuid.UUID | None = None,
        limit: int = 10,
    ) -> list[tuple]: ...

    async def store(
        self,
        question_raw: str,
        answer: str,
        confidence: float,
        source_model: str,
        *,
        field_type: str | None = None,
        company_context: str | None = None,
        embedding: list[float] | None = None,
        user_id: uuid.UUID | None = None,
    ) -> None: ...


class ContextLoaderProtocol(Protocol):
    """Protocol for supplemental context loading (domain knowledge files, etc.).

    CUSTOMIZE: Implement this to load context from markdown files,
    databases, APIs, or any other source.
    """

    def load_context(self, query: str, metadata: dict | None = None) -> str: ...


class CircuitBreakerProtocol(Protocol):
    """Protocol for circuit breaker implementation."""

    def allow_request(self) -> bool: ...
    def record_success(self) -> None: ...
    def record_failure(self, error: Exception) -> None: ...


# ---------------------------------------------------------------------------
# Query expansion -- domain-specific synonym/related term mapping
# ---------------------------------------------------------------------------
# CUSTOMIZE: Replace these expansions with terms relevant to your domain.
# Examples:
#   - Medical: "hypertension" -> ["high blood pressure", "HTN", "elevated BP"]
#   - Legal: "breach of contract" -> ["contract violation", "non-performance"]
#   - E-commerce: "laptop" -> ["notebook", "portable computer", "chromebook"]

_QUERY_EXPANSIONS: dict[str, list[str]] = {
    # --- Example: Technology domain ---
    "python": ["python developer", "python programming", "python engineer"],
    "javascript": ["js", "frontend developer", "node.js", "typescript"],
    "machine learning": ["ml", "deep learning", "ai", "data science"],
    "cloud": ["aws", "gcp", "azure", "cloud computing"],
    "docker": ["containerization", "containers", "kubernetes"],

    # --- Example: General knowledge ---
    "experience": ["background", "work history", "professional experience"],
    "remote": ["work from home", "distributed", "hybrid"],

    # CUSTOMIZE: Add your domain-specific expansions here.
    # The key is a trigger term found in the query; the value is a list of
    # related terms to also search for. Keep max_expansions reasonable (3-5)
    # to avoid flooding results with noise.
}


def expand_query(query: str, max_expansions: int = 5) -> list[str]:
    """Expand a query with synonyms and related terms.

    Returns a list of expanded query variants (including the original).
    Expansions are scored by how well they match the original query
    and capped at max_expansions to avoid noise.
    """
    query_lower = query.lower().strip()
    expansions: list[str] = [query]
    seen: set[str] = {query_lower}

    for trigger, related_terms in _QUERY_EXPANSIONS.items():
        if trigger in query_lower:
            for term in related_terms:
                term_lower = term.lower()
                if term_lower not in seen and term_lower not in query_lower:
                    expansions.append(term)
                    seen.add(term_lower)

    return expansions[: max_expansions + 1]


# ---------------------------------------------------------------------------
# Hybrid Scorer -- multi-signal ranking
# ---------------------------------------------------------------------------

@dataclass
class ScoredCandidate:
    """A candidate answer with component scores from HybridScorer."""

    content: str
    source: str
    raw_similarity: float
    keyword_score: float
    recency_score: float
    source_quality_score: float
    context_match_score: float
    effectiveness_score: float
    composite_score: float
    metadata: dict = field(default_factory=dict)


class HybridScorer:
    """Multi-signal scorer combining semantic, keyword, recency,
    source quality, and context match signals for retrieval ranking.

    CUSTOMIZATION:
        Adjust the default weights to reflect what matters most in your domain:
        - High semantic_weight: Good for free-text queries with semantic nuance
        - High keyword_weight: Good for technical/exact-match domains
        - High recency_weight: Good for rapidly changing information
        - High source_quality_weight: Good when source authority varies widely
        - High context_weight: Good when retrieval context strongly filters results
        - High effectiveness_weight: Good when you have feedback loop data

    Weights are auto-normalized to sum to 1.0.
    """

    def __init__(
        self,
        semantic_weight: float = 0.35,
        keyword_weight: float = 0.25,
        recency_weight: float = 0.10,
        source_quality_weight: float = 0.10,
        context_weight: float = 0.10,
        effectiveness_weight: float = 0.10,
    ):
        total = (
            semantic_weight + keyword_weight + recency_weight
            + source_quality_weight + context_weight + effectiveness_weight
        )
        self.w_semantic = semantic_weight / total
        self.w_keyword = keyword_weight / total
        self.w_recency = recency_weight / total
        self.w_source = source_quality_weight / total
        self.w_context = context_weight / total
        self.w_effectiveness = effectiveness_weight / total

    def score_candidates(
        self,
        query: str,
        candidates: list[tuple[Any, float]],
        retrieval_ctx: dict | None = None,
    ) -> list[ScoredCandidate]:
        """Score a list of candidates using all signals.

        Args:
            query: The original question/search text.
            candidates: List of (cache_entry, cosine_distance) tuples.
                Each cache_entry must have attributes: content/answer,
                question_raw, created_at, source_model, and any metadata.
            retrieval_ctx: Optional context dict for context-matching boost.
                CUSTOMIZE: Define what context signals matter for your domain.

        Returns:
            List of ScoredCandidate sorted by composite_score descending.
        """
        if not candidates:
            return []

        query_terms = self._tokenize(query)
        scored: list[ScoredCandidate] = []
        now = datetime.now(timezone.utc)

        for entry, cosine_distance in candidates:
            # 1. Semantic similarity (convert distance to similarity)
            semantic_sim = max(0.0, 1.0 - cosine_distance)

            # 2. Keyword overlap (BM25-like)
            # CUSTOMIZE: Access your entry's text fields here
            answer_text = f"{getattr(entry, 'question_raw', '')} {getattr(entry, 'answer', getattr(entry, 'content', ''))}"
            keyword_score = self._keyword_overlap(query_terms, answer_text)

            # 3. Recency boost
            created_at = getattr(entry, "created_at", None)
            recency_score = self._recency_score(created_at, now)

            # 4. Source quality
            # CUSTOMIZE: Implement your own source quality scoring.
            # Example: user-verified > expert-reviewed > auto-generated
            source_quality_score = self._get_source_quality(entry)

            # 5. Context match
            # CUSTOMIZE: Implement domain-specific context matching
            context_match_score = self._context_match(entry, retrieval_ctx)

            # 6. Effectiveness (from feedback history)
            # CUSTOMIZE: Implement based on your feedback loop data
            effectiveness_score = self._get_effectiveness(entry)

            composite = (
                self.w_semantic * semantic_sim
                + self.w_keyword * keyword_score
                + self.w_recency * recency_score
                + self.w_source * source_quality_score
                + self.w_context * context_match_score
                + self.w_effectiveness * effectiveness_score
            )

            scored.append(ScoredCandidate(
                content=getattr(entry, "answer", getattr(entry, "content", "")),
                source="rag_fuzzy_hybrid",
                raw_similarity=semantic_sim,
                keyword_score=keyword_score,
                recency_score=recency_score,
                source_quality_score=source_quality_score,
                context_match_score=context_match_score,
                effectiveness_score=effectiveness_score,
                composite_score=round(composite, 4),
                metadata={
                    "original_question": getattr(entry, "question_raw", ""),
                    "source_model": getattr(entry, "source_model", ""),
                },
            ))

        scored.sort(key=lambda s: s.composite_score, reverse=True)
        return scored

    # -- Component scoring methods -----------------------------------------

    @staticmethod
    def _tokenize(text: str) -> Counter:
        """Tokenize text into term frequencies (lowercased, alpha-only)."""
        tokens = re.findall(r"[a-z0-9]+", text.lower())
        stop = {
            "a", "an", "the", "is", "are", "was", "were", "be", "been",
            "do", "does", "did", "to", "of", "in", "for", "on", "at",
            "by", "or", "and", "it", "i", "we", "you", "your", "my",
        }
        return Counter(t for t in tokens if t not in stop and len(t) > 1)

    @staticmethod
    def _keyword_overlap(query_terms: Counter, document_text: str) -> float:
        """Compute BM25-like keyword overlap score (0-1)."""
        if not query_terms:
            return 0.0
        doc_tokens = set(re.findall(r"[a-z0-9]+", document_text.lower()))
        matched_weight = 0.0
        total_weight = 0.0
        for term, count in query_terms.items():
            weight = 1.0 + math.log(1 + count)
            total_weight += weight
            if term in doc_tokens:
                matched_weight += weight
        return matched_weight / total_weight if total_weight > 0 else 0.0

    @staticmethod
    def _recency_score(created_at: datetime | None, now: datetime) -> float:
        """Score recency: newer entries score higher. Half-life of 90 days."""
        if created_at is None:
            return 0.3
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        age_days = max(0, (now - created_at).total_seconds() / 86400)
        half_life = 90.0
        return math.exp(-0.693 * age_days / half_life)

    @staticmethod
    def _get_source_quality(entry: Any) -> float:
        """Score the quality/authority of the source.

        CUSTOMIZE: Implement your own source quality tiers.
        Example tiers:
            - user_verified: 1.0 (user explicitly approved this answer)
            - expert_reviewed: 0.9
            - auto_generated: 0.7
            - template_default: 0.5
        """
        # Default implementation: return a moderate score
        source = getattr(entry, "source_model", "") or ""
        if "verified" in source.lower():
            return 1.0
        if "expert" in source.lower():
            return 0.9
        return 0.7

    @staticmethod
    def _context_match(entry: Any, retrieval_ctx: dict | None) -> float:
        """Score how well a candidate matches the retrieval context.

        CUSTOMIZE: Define what context signals matter for your domain.
        Example signals:
            - category_match: Does the entry match the query category?
            - source_type_match: Does the entry come from the right source?
            - scope_match: Is the entry scoped to the right entity/project?
        """
        if retrieval_ctx is None:
            return 0.5
        # Default: return neutral score. Override with domain logic.
        return 0.5

    @staticmethod
    def _get_effectiveness(entry: Any) -> float:
        """Score based on historical effectiveness (feedback loop).

        CUSTOMIZE: Implement based on your feedback data.
        Example: track how often this answer was accepted vs. rejected
        by users, and compute an effectiveness ratio.
        """
        return 0.5  # Default neutral


# ---------------------------------------------------------------------------
# Result dataclasses
# ---------------------------------------------------------------------------

@dataclass
class EnhancedRAGResult:
    """A single result from the enhanced RAG pipeline."""

    content: str
    source: str  # e.g., "cache_exact", "cache_fuzzy_hybrid", "context_loader", "expanded"
    relevance_score: float
    metadata: dict = field(default_factory=dict)


@dataclass
class RetrievalContext:
    """Complete retrieval context assembled from all sources."""

    results: list[EnhancedRAGResult]
    total_sources_queried: int
    latency_ms: int
    cache_hit: bool
    query_expansions: list[str] = field(default_factory=list)
    hybrid_scoring_used: bool = False

    def format_for_llm(self, max_tokens: int = 3000) -> str:
        """Format results into a context string for LLM prompt injection.

        CUSTOMIZE: Adjust the header, formatting, and token budget
        to match your LLM prompt structure.

        Results are sorted by relevance (descending) and truncated to fit
        within the token budget.
        """
        if not self.results:
            return ""

        parts: list[str] = []
        current_length = 0

        for r in sorted(self.results, key=lambda x: x.relevance_score, reverse=True):
            entry = (
                f"[{r.source}] (relevance: {r.relevance_score:.2f})\n"
                f"{r.content}\n"
            )
            entry_word_count = len(entry.split())

            if current_length + entry_word_count > max_tokens:
                break

            parts.append(entry)
            current_length += entry_word_count

        if not parts:
            return ""

        # CUSTOMIZE: Change this header to match your domain
        header = "## Retrieved Context (from knowledge base and past interactions)"
        return header + "\n\n" + "\n---\n".join(parts)


# ---------------------------------------------------------------------------
# Enhanced RAG pipeline
# ---------------------------------------------------------------------------

class EnhancedRAG:
    """Enhanced RAG pipeline combining multiple retrieval sources.

    ARCHITECTURE:
        This class orchestrates retrieval from multiple sources:
        1. Cache/knowledge base (exact + fuzzy via embeddings)
        2. Hybrid re-ranking with HybridScorer
        3. Query expansion for broader recall
        4. Supplemental context from domain knowledge loader
        5. Circuit breaker on embedding service

    CUSTOMIZATION:
        - Inject your own embedder, cache repository, context loader,
          and circuit breaker implementations via the constructor.
        - Override retrieve() to add/remove retrieval sources.
        - Adjust thresholds (fuzzy_threshold, composite score cutoffs).

    USAGE:
        ```python
        rag = EnhancedRAG(
            embedder=my_embedder,
            cache_repo_factory=lambda session: MyCacheRepo(session),
            context_loader=MyContextLoader(),
            circuit_breaker=MyCircuitBreaker(),
        )
        ctx = await rag.retrieve("How do I configure logging?", session=db)
        prompt_context = ctx.format_for_llm()
        ```
    """

    def __init__(
        self,
        embedder: EmbedderProtocol | None = None,
        cache_repo_factory: Any = None,
        context_loader: ContextLoaderProtocol | None = None,
        circuit_breaker: CircuitBreakerProtocol | None = None,
        fuzzy_threshold: float = 0.88,
        enable_hybrid_scoring: bool = True,
        enable_query_expansion: bool = True,
    ):
        """Initialize the Enhanced RAG pipeline.

        Args:
            embedder: Embedding provider (must implement EmbedderProtocol).
                CUSTOMIZE: Provide your sentence-transformers, OpenAI, or
                other embedding model wrapper.
            cache_repo_factory: Callable(session) -> CacheRepositoryProtocol.
                CUSTOMIZE: Provide a factory that creates your cache repository
                from a database session.
            context_loader: Optional loader for supplemental context (domain
                knowledge files, wikis, etc.).
            circuit_breaker: Optional circuit breaker for the embedding service.
            fuzzy_threshold: Cosine similarity threshold for fuzzy matching.
            enable_hybrid_scoring: Whether to use multi-signal hybrid scoring.
            enable_query_expansion: Whether to expand queries with synonyms.
        """
        self._embedder = embedder
        self._cache_repo_factory = cache_repo_factory
        self._context_loader = context_loader
        self._hybrid_scorer = HybridScorer() if enable_hybrid_scoring else None
        self._enable_expansion = enable_query_expansion
        self._circuit_breaker = circuit_breaker
        self._fuzzy_threshold = fuzzy_threshold

    async def retrieve(
        self,
        query: str,
        session: Any,
        *,
        max_results: int = 5,
        user_id: uuid.UUID | None = None,
        retrieval_ctx: dict | None = None,
        # CUSTOMIZE: Add domain-specific parameters here, e.g.:
        # category: str | None = None,
        # entity_id: str | None = None,
    ) -> RetrievalContext:
        """Retrieve relevant context from all sources.

        This is the main entry point for RAG retrieval. It combines:
        1. Cache lookup (exact + fuzzy)
        2. Hybrid re-ranking (if enabled)
        3. Query expansion (if enabled)
        4. Supplemental context loading
        5. Deduplication and ranking

        CUSTOMIZE: Add or remove retrieval stages as needed for your domain.
        """
        start = time.monotonic()
        all_results: list[EnhancedRAGResult] = []
        cache_hit = False
        sources_queried = 0
        query_expansions: list[str] = []
        hybrid_used = False

        # ---- 0. Query expansion -----------------------------------------
        if self._enable_expansion:
            query_expansions = expand_query(query, max_expansions=4)

        # ---- 1. Cache retrieval (exact + fuzzy) -------------------------
        if self._cache_repo_factory is not None:
            try:
                repo = self._cache_repo_factory(session)
                sources_queried += 1

                # Exact match check
                exact = await repo.get_exact(query, user_id=user_id)
                if exact:
                    cache_hit = True
                    all_results.append(EnhancedRAGResult(
                        content=getattr(exact, "answer", str(exact)),
                        source="cache_exact",
                        relevance_score=1.0,
                        metadata={"cache_hit": True},
                    ))
            except Exception as e:
                log.warning("enhanced_rag_cache_error", error=str(e))

        # Short-circuit on high-confidence exact match
        if cache_hit and all_results and all_results[0].relevance_score >= 0.95:
            latency = int((time.monotonic() - start) * 1000)
            retrieval_metrics.record_query(
                cache_hit=True, hybrid_used=False,
                expansion_used=False, latency_ms=latency,
            )
            return RetrievalContext(
                results=all_results[:max_results],
                total_sources_queried=sources_queried,
                latency_ms=latency,
                cache_hit=True,
                query_expansions=query_expansions,
                hybrid_scoring_used=False,
            )

        # ---- 1b. Hybrid re-ranking with embeddings ---------------------
        embed_available = (
            self._hybrid_scorer is not None
            and not cache_hit
            and self._embedder is not None
            and self._embedder.is_available
            and (self._circuit_breaker is None or self._circuit_breaker.allow_request())
        )

        if not embed_available and self._circuit_breaker is not None and not cache_hit:
            if not self._circuit_breaker.allow_request():
                retrieval_metrics.record_circuit_open()

        if embed_available and self._cache_repo_factory is not None:
            try:
                repo = self._cache_repo_factory(session)
                embedding = self._embedder.embed(query)  # type: ignore[union-attr]
                if embedding is None:
                    if self._circuit_breaker:
                        self._circuit_breaker.record_failure(RuntimeError("embedder returned None"))
                    retrieval_metrics.record_embedding_failure()
                else:
                    if self._circuit_breaker:
                        self._circuit_breaker.record_success()
                    candidates = await repo.get_fuzzy_candidates(
                        embedding=embedding,
                        threshold=0.70,
                        user_id=user_id,
                        limit=15,
                    )
                    if candidates:
                        scored = self._hybrid_scorer.score_candidates(  # type: ignore[union-attr]
                            query=query,
                            candidates=candidates,
                            retrieval_ctx=retrieval_ctx,
                        )
                        hybrid_used = True
                        sources_queried += 1

                        for sc in scored[:5]:
                            if sc.composite_score >= 0.45:
                                all_results.append(EnhancedRAGResult(
                                    content=sc.content,
                                    source="cache_fuzzy_hybrid",
                                    relevance_score=sc.composite_score,
                                    metadata={
                                        **sc.metadata,
                                        "semantic_sim": sc.raw_similarity,
                                        "keyword_score": sc.keyword_score,
                                    },
                                ))

                    # Try expanded queries if not enough results
                    if len(all_results) < 3 and len(query_expansions) > 1:
                        for expanded_q in query_expansions[1:3]:
                            exp_embedding = self._embedder.embed(expanded_q)  # type: ignore[union-attr]
                            if exp_embedding:
                                exp_candidates = await repo.get_fuzzy_candidates(
                                    embedding=exp_embedding,
                                    threshold=0.75,
                                    user_id=user_id,
                                    limit=5,
                                )
                                if exp_candidates:
                                    exp_scored = self._hybrid_scorer.score_candidates(  # type: ignore[union-attr]
                                        query=query,
                                        candidates=exp_candidates,
                                        retrieval_ctx=retrieval_ctx,
                                    )
                                    for sc in exp_scored[:2]:
                                        if sc.composite_score >= 0.50:
                                            all_results.append(EnhancedRAGResult(
                                                content=sc.content,
                                                source="cache_fuzzy_expanded",
                                                relevance_score=sc.composite_score * 0.95,
                                                metadata={
                                                    **sc.metadata,
                                                    "expansion_source": expanded_q,
                                                },
                                            ))
            except Exception as e:
                if self._circuit_breaker:
                    self._circuit_breaker.record_failure(e)
                retrieval_metrics.record_embedding_failure()
                log.warning("enhanced_rag_hybrid_error", error=str(e))

        # ---- 2. Supplemental context ------------------------------------
        # CUSTOMIZE: Load context from your domain knowledge source
        if self._context_loader is not None:
            try:
                context_text = self._context_loader.load_context(
                    query, metadata=retrieval_ctx,
                )
                sources_queried += 1

                if context_text and context_text.strip():
                    sections = context_text.split("\n\n---\n\n")
                    for section in sections[:2]:
                        section = section.strip()
                        if not section:
                            continue
                        all_results.append(EnhancedRAGResult(
                            content=section[:500],
                            source="context_loader",
                            relevance_score=0.70,
                            metadata={"source_type": "domain_knowledge"},
                        ))
            except Exception as e:
                log.warning("enhanced_rag_context_error", error=str(e))

        # ---- 3. Deduplicate and rank ------------------------------------
        seen_content: set[str] = set()
        unique_results: list[EnhancedRAGResult] = []

        for r in sorted(all_results, key=lambda x: x.relevance_score, reverse=True):
            content_key = r.content[:100].lower().strip()
            if content_key not in seen_content:
                seen_content.add(content_key)
                unique_results.append(r)

        latency = int((time.monotonic() - start) * 1000)

        retrieval_metrics.record_query(
            cache_hit=cache_hit,
            hybrid_used=hybrid_used,
            expansion_used=len(query_expansions) > 1,
            latency_ms=latency,
        )

        log.debug(
            "enhanced_rag_retrieved",
            query=query[:50],
            results=len(unique_results),
            cache_hit=cache_hit,
            sources=sources_queried,
            latency_ms=latency,
        )

        return RetrievalContext(
            results=unique_results[:max_results],
            total_sources_queried=sources_queried,
            latency_ms=latency,
            cache_hit=cache_hit,
            query_expansions=query_expansions,
            hybrid_scoring_used=hybrid_used,
        )

    async def store_answer(
        self,
        question: str,
        answer: str,
        confidence: float,
        source_model: str,
        session: Any,
        *,
        field_type: str | None = None,
        context_key: str | None = None,
        user_id: uuid.UUID | None = None,
    ) -> None:
        """Store a successful answer in the cache for future retrieval.

        CUSTOMIZE: Map your parameters to your cache repository's store method.
        """
        if self._cache_repo_factory is None:
            return

        repo = self._cache_repo_factory(session)

        embedding = None
        if self._embedder and self._embedder.is_available:
            try:
                embedding = self._embedder.embed(question)
            except Exception as e:
                log.warning("store_embed_error", error=str(e))

        await repo.store(
            question_raw=question,
            answer=answer,
            confidence=confidence,
            source_model=source_model,
            field_type=field_type,
            company_context=context_key,
            embedding=embedding,
            user_id=user_id,
        )
