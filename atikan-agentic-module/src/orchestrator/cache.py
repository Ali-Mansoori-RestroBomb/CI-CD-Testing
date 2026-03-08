"""CacheRepository — result caching with quality tracking and feedback loops.

Architecture:
    Provides two lookup strategies for cached resolution results:
    1. Exact hash: SHA256 of normalized query text. O(1) via index.
    2. Fuzzy:      Cosine similarity on embedding column (requires pgvector).

    Includes quality tracking:
    - Answer quality feedback (approved / edited / rejected).
    - Effectiveness scoring for retrieval ranking.
    - Low-quality pruning to keep the cache healthy.
    - Bulk warm-up for pre-populating the cache.

    This is an abstract/reference implementation. The actual storage backend
    (PostgreSQL + pgvector, Redis, in-memory, etc.) should be injected or
    subclassed.

What to customize:
    - Inject your ORM model via the ``cache_model`` parameter, or subclass
      and override the query methods for your storage backend.
    - Adjust ``SOURCE_QUALITY_TIERS`` for your resolution sources.
    - Override ``record_feedback`` for custom quality tracking logic.
    - Implement ``get_fuzzy`` with your vector similarity backend.

Pattern:
    Repository + Quality Gate — abstracts storage with built-in quality
    signals that improve retrieval accuracy over time via feedback loops.
"""

from __future__ import annotations

import hashlib
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Protocol, runtime_checkable

import structlog

log = structlog.get_logger()


def _hash_question(text: str) -> str:
    """SHA256 hash of normalized question text."""
    normalized = text.lower().strip()
    return hashlib.sha256(normalized.encode()).hexdigest()


# =============================================================================
# Quality tracking
# =============================================================================


@dataclass
class ResultQuality:
    """Quality signals tracked for each cached result.

    Combines explicit feedback (approved/edited/rejected) with implicit
    signals (hit count, confidence, source model) to produce an
    effectiveness score used for retrieval ranking.
    """

    times_used: int = 0
    times_approved: int = 0
    times_edited: int = 0
    times_rejected: int = 0
    avg_confidence: float = 0.0
    last_used_at: datetime | None = None
    effectiveness_score: float = 0.5
    feedback_count: int = 0

    @property
    def is_reliable(self) -> bool:
        """A result is reliable if effectiveness >= 0.6 and has feedback."""
        return self.effectiveness_score >= 0.6 and self.feedback_count >= 1

    @property
    def needs_review(self) -> bool:
        """A result needs review if it has been edited multiple times."""
        return self.times_edited >= 2


# =============================================================================
# Source quality tiers
# =============================================================================

SOURCE_QUALITY_TIERS: dict[str, float] = {
    "manual": 1.0,
    "static_map": 0.95,
    "llm+reviewed": 0.9,
    "deterministic": 0.85,
    "indexed:profile": 0.8,
    "indexed:context_doc": 0.75,
    "indexed:resolution_log": 0.7,
    "llm_fast": 0.6,
    "llm_standard": 0.65,
    "llm": 0.6,
}


def get_source_quality(source_model: str | None) -> float:
    """Return quality tier score for a given source model string."""
    if not source_model:
        return 0.5

    if source_model in SOURCE_QUALITY_TIERS:
        return SOURCE_QUALITY_TIERS[source_model]

    for prefix, score in sorted(SOURCE_QUALITY_TIERS.items(), key=lambda x: -len(x[0])):
        if source_model.startswith(prefix):
            return score

    return 0.5


# =============================================================================
# Cache entry protocol — your ORM model should satisfy this interface
# =============================================================================


@runtime_checkable
class CacheEntry(Protocol):
    """Protocol for cache entry objects returned by the repository."""

    question_raw: str
    question_hash: str
    answer: str
    confidence: float | None
    source_model: str | None
    input_type: str | None
    context_label: str | None
    scope_id: str | None
    embedding: Any
    hit_count: int
    answer_quality: str | None
    times_seen: int | None


# =============================================================================
# The repository
# =============================================================================


class CacheRepository:
    """Abstract cache repository with exact-hash and fuzzy lookup.

    This is a reference implementation using in-memory storage.
    For production, subclass and override with your database backend.

    Connection pooling: this class does NOT own its session/connection.
    The caller is responsible for lifecycle management.

    Usage::

        repo = CacheRepository()
        await repo.store(question_raw="...", answer="...", ...)
        exact = await repo.get_exact("same question")
        fuzzy = await repo.get_fuzzy(embedding=[...], threshold=0.9)
    """

    _MAX_PRUNE_BATCH = 500
    _MAX_WARM_BATCH = 200

    def __init__(self) -> None:
        # In-memory store — replace with DB session in subclass
        self._store: dict[str, dict[str, Any]] = {}

    async def get_exact(
        self,
        question_text: str,
        scope_id: str | None = None,
    ) -> Any | None:
        """Exact SHA256 hash match.

        Override with your database query. When ``scope_id`` is provided,
        returns scope-specific results first, falling back to global entries.

        Returns the cached entry or None.
        """
        qhash = _hash_question(question_text)
        entry = self._store.get(qhash)
        if entry is None:
            return None

        # Scope filtering
        if scope_id and entry.get("scope_id") and entry["scope_id"] != scope_id:
            return None

        # Skip rejected entries
        if entry.get("answer_quality") == "rejected" and (entry.get("times_seen", 1)) >= 3:
            return None

        # Increment hit count
        entry["hit_count"] = entry.get("hit_count", 0) + 1
        entry["last_hit_at"] = datetime.now(timezone.utc)

        log.debug("cache_exact_hit", hash=qhash[:12])
        return _DictEntry(entry)

    async def get_fuzzy(
        self,
        embedding: list[float],
        threshold: float = 0.8,
        input_type: str | None = None,
        scope_id: str | None = None,
    ) -> Any | None:
        """Fuzzy semantic similarity search on embedding column.

        Override with your pgvector/FAISS/etc. query.
        The default in-memory implementation returns None (no vector support).

        Returns the best match above threshold, or None.
        """
        # Default: no vector support in-memory
        # Subclass and implement with your vector DB
        return None

    async def store(
        self,
        question_raw: str,
        input_type: str | None,
        answer: str,
        confidence: float,
        source_model: str,
        context_label: str | None = None,
        embedding: list[float] | None = None,
        embedding_model: str = "all-MiniLM-L6-v2",
        scope_id: str | None = None,
    ) -> None:
        """Store a new result in the cache.

        Override with your database insert. When ``scope_id`` is provided,
        the entry is scoped for multi-tenant isolation.
        """
        qhash = _hash_question(question_raw)
        normalized = question_raw.lower().strip()

        self._store[qhash] = {
            "question_hash": qhash,
            "question_raw": question_raw,
            "question_normalized": normalized,
            "input_type": input_type,
            "answer": answer,
            "confidence": confidence,
            "source_model": source_model,
            "context_label": context_label,
            "embedding": embedding,
            "embedding_model": embedding_model if embedding else None,
            "scope_id": scope_id,
            "hit_count": 0,
            "times_seen": 1,
            "answer_quality": None,
            "created_at": datetime.now(timezone.utc),
            "last_hit_at": None,
        }

        log.debug("cache_stored", hash=qhash[:12], input_type=input_type)

    # ── Feedback & quality tracking ──────────────────────────────────────

    async def record_feedback(
        self,
        question_text: str,
        outcome: str,
        scope_id: str | None = None,
    ) -> bool:
        """Update quality signals based on feedback.

        Args:
            question_text: The original question text (hashed for lookup).
            outcome:       One of "approved", "edited", "rejected".
            scope_id:      Scope identifier for multi-tenant isolation.

        Returns:
            True if the entry was found and updated, False otherwise.
        """
        qhash = _hash_question(question_text)
        entry = self._store.get(qhash)
        if not entry:
            return False

        quality_map = {
            "approved": "good",
            "edited": "needs_edit",
            "rejected": "rejected",
        }
        new_quality = quality_map.get(outcome, entry.get("answer_quality"))

        # Progressive quality updates
        current = entry.get("answer_quality")
        if current == "good" and outcome == "approved":
            new_quality = "good"
        elif current == "needs_edit" and outcome == "approved":
            new_quality = "good"
        elif current == "good" and outcome == "rejected":
            new_quality = "needs_edit"

        entry["answer_quality"] = new_quality
        entry["times_seen"] = (entry.get("times_seen") or 1) + 1
        entry["last_hit_at"] = datetime.now(timezone.utc)

        log.info(
            "feedback_recorded",
            hash=qhash[:12],
            outcome=outcome,
            previous_quality=current,
            new_quality=new_quality,
        )
        return True

    async def get_effectiveness(
        self,
        question_text: str,
        scope_id: str | None = None,
    ) -> float:
        """Compute effectiveness score for a cached result.

        Returns 0.0-1.0 based on approval/rejection history.
        Returns 0.5 (neutral) if no entry found.
        """
        qhash = _hash_question(question_text)
        entry = self._store.get(qhash)
        if not entry:
            return 0.5

        quality = entry.get("answer_quality", "")
        source = entry.get("source_model", "")
        times_used = entry.get("hit_count", 0)

        if quality == "good":
            effectiveness = 0.9
        elif quality == "needs_edit":
            effectiveness = 0.5
        elif quality == "rejected":
            effectiveness = 0.1
        else:
            effectiveness = get_source_quality(source)

        if times_used >= 5 and quality != "rejected":
            effectiveness = min(1.0, effectiveness + 0.05)

        return round(effectiveness, 3)

    # ── Bulk operations ──────────────────────────────────────────────────

    async def bulk_warm(self, entries: list[dict[str, Any]]) -> int:
        """Pre-populate cache from known Q&A pairs.

        Each entry: {"question": str, "input_type": str, "answer": str, "confidence": float}
        Skips entries that already exist (by hash).

        Returns count of entries stored.
        """
        if not entries:
            return 0

        if len(entries) > self._MAX_WARM_BATCH:
            log.warning(
                "bulk_warm_truncated",
                requested=len(entries),
                limit=self._MAX_WARM_BATCH,
            )
            entries = entries[: self._MAX_WARM_BATCH]

        stored = 0
        for entry in entries:
            question = entry.get("question", "").strip()
            answer = entry.get("answer", "").strip()
            if not question or not answer:
                continue

            qhash = _hash_question(question)
            if qhash in self._store:
                continue

            await self.store(
                question_raw=question,
                input_type=entry.get("input_type"),
                answer=answer,
                confidence=entry.get("confidence", 1.0),
                source_model="static_map",
            )
            stored += 1

        log.info("cache_warmed", stored=stored, total=len(entries))
        return stored

    async def prune_low_quality(
        self,
        threshold: float = 0.2,
        min_feedback_count: int = 3,
    ) -> int:
        """Remove results that consistently get rejected.

        Returns the number of entries pruned.
        """
        prune_keys: list[str] = []

        for qhash, entry in self._store.items():
            if entry.get("answer_quality") == "rejected":
                times_seen = entry.get("times_seen", 1)
                if times_seen >= min_feedback_count:
                    prune_keys.append(qhash)

        for key in prune_keys[: self._MAX_PRUNE_BATCH]:
            del self._store[key]

        if prune_keys:
            log.info("cache_pruned", pruned=len(prune_keys), threshold=threshold)

        return len(prune_keys)

    def get_stats(self) -> dict[str, Any]:
        """Aggregate cache statistics."""
        total = len(self._store)
        quality_counts = {"good": 0, "needs_edit": 0, "rejected": 0, "unknown": 0}
        total_hits = 0

        for entry in self._store.values():
            q = entry.get("answer_quality")
            if q in quality_counts:
                quality_counts[q] += 1
            else:
                quality_counts["unknown"] += 1
            total_hits += entry.get("hit_count", 0)

        return {
            "total_entries": total,
            **{f"quality_{k}": v for k, v in quality_counts.items()},
            "avg_hit_count": round(total_hits / max(total, 1), 1),
        }


# =============================================================================
# Helper: dict-backed entry that satisfies attribute access
# =============================================================================


class _DictEntry:
    """Wraps a dict to provide attribute-style access for cache entries."""

    def __init__(self, data: dict[str, Any]) -> None:
        self._data = data

    def __getattr__(self, name: str) -> Any:
        try:
            return self._data[name]
        except KeyError:
            raise AttributeError(f"No attribute '{name}'")
