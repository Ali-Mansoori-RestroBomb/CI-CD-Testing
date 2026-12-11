"""Document indexer -- semantic chunking and indexing for RAG.

PURPOSE:
    Indexes documents into a vector store / knowledge cache for retrieval.
    Handles semantic chunking (splitting documents at meaningful boundaries),
    metadata enrichment, and deduplication. This is the ingestion side of
    the RAG pipeline (EnhancedRAG handles the retrieval side).

ARCHITECTURE:
    1. SemanticChunker splits documents at paragraph/section boundaries
    2. Each chunk is enriched with metadata (source type, section name, tags)
    3. Chunks are embedded and stored in the cache repository
    4. Deduplication via content hashing prevents redundant storage

CUSTOMIZATION POINTS:
    - _SECTION_PATTERNS: Replace with section headers for your document types
    - _TAG_PATTERNS: Replace with entity/keyword patterns for your domain
    - DocumentChunk: Extend with domain-specific metadata fields
    - SemanticChunker.chunk_*: Add document-type-specific chunking methods
    - DocumentIndexer._store_chunk: Adapt to your storage backend

EXAMPLE DIRECTIONS:
    - Legal: Detect clause sections, tag contract types and party names
    - Medical: Detect diagnosis sections, tag ICD codes and medications
    - Technical docs: Detect API sections, tag endpoints and methods
    - Knowledge base: Detect FAQ sections, tag topics and categories
"""
from __future__ import annotations

import re
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Protocol

import structlog

log = structlog.get_logger()


# ---------------------------------------------------------------------------
# Protocols
# ---------------------------------------------------------------------------

class EmbedderProtocol(Protocol):
    """Protocol for embedding providers."""

    @property
    def is_available(self) -> bool: ...

    def embed(self, text: str) -> list[float] | None: ...


class StorageRepositoryProtocol(Protocol):
    """Protocol for the chunk storage backend.

    CUSTOMIZE: Implement with your database (PostgreSQL + pgvector,
    Pinecone, Weaviate, Chroma, etc.).
    """

    async def get_exact(
        self, question: str, *, user_id: uuid.UUID | None = None
    ) -> Any | None: ...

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


class DocumentSourceProtocol(Protocol):
    """Protocol for loading documents to index.

    CUSTOMIZE: Implement with your document storage (database, S3, filesystem, etc.).
    """

    async def load_documents(self, entity_id: uuid.UUID) -> list[dict]:
        """Load documents for indexing.

        Each dict should have:
            - content: str (the document text)
            - doc_type: str (e.g., "article", "faq", "manual")
            - metadata: dict (any additional metadata)
        """
        ...


# ---------------------------------------------------------------------------
# Chunk dataclass with metadata enrichment
# ---------------------------------------------------------------------------

@dataclass
class DocumentChunk:
    """A semantically meaningful chunk of a document.

    CUSTOMIZE: Add domain-specific metadata fields.
    Examples:
        - Legal: clause_type, party_names, effective_date
        - Medical: icd_code, medication_names, lab_values
        - Technical: api_endpoint, http_method, version
    """

    content: str
    source: str              # e.g., "article", "faq", "manual"
    metadata: dict           # additional context
    source_type: str = ""    # more specific (e.g., "article:introduction")
    section_name: str = ""   # section header
    relevance_tags: list[str] = field(default_factory=list)
    freshness_date: datetime | None = None


# ---------------------------------------------------------------------------
# Section detection patterns -- CUSTOMIZE for your document types
# ---------------------------------------------------------------------------

# CUSTOMIZE: Replace with section header patterns for your documents.
# The key is a canonical section name; the value is a list of regex patterns
# that match that section's header line.
_SECTION_PATTERNS: dict[str, list[str]] = {
    "introduction": [
        r"(?i)^#{1,3}\s*(?:introduction|overview|about)",
        r"(?i)^(?:INTRODUCTION|OVERVIEW)\s*$",
    ],
    "details": [
        r"(?i)^#{1,3}\s*(?:details?|description|specifications?)",
        r"(?i)^(?:DETAILS?|DESCRIPTION)\s*$",
    ],
    "requirements": [
        r"(?i)^#{1,3}\s*(?:requirements?|prerequisites?)",
        r"(?i)^(?:REQUIREMENTS?)\s*$",
    ],
    "process": [
        r"(?i)^#{1,3}\s*(?:process|procedure|methodology|steps?)",
        r"(?i)^(?:PROCESS|PROCEDURE|STEPS?)\s*$",
    ],
    "results": [
        r"(?i)^#{1,3}\s*(?:results?|findings?|outcomes?|conclusions?)",
        r"(?i)^(?:RESULTS?|CONCLUSIONS?)\s*$",
    ],
    "references": [
        r"(?i)^#{1,3}\s*(?:references?|sources?|bibliography|appendix)",
        r"(?i)^(?:REFERENCES?|APPENDIX)\s*$",
    ],
    "faq": [
        r"(?i)^#{1,3}\s*(?:faq|frequently\s+asked|questions?)",
        r"(?i)^(?:FAQ|QUESTIONS?)\s*$",
    ],
}

# CUSTOMIZE: Replace with entity/keyword patterns relevant to your domain.
# These are used to auto-tag chunks for targeted retrieval.
_TAG_PATTERNS: dict[str, str] = {
    "api": r"\b(?:api|endpoint|rest|graphql|grpc)\b",
    "database": r"\b(?:database|sql|nosql|postgres|mongodb|redis)\b",
    "security": r"\b(?:security|auth|authentication|authorization|encryption)\b",
    "performance": r"\b(?:performance|latency|throughput|optimization|caching)\b",
    "deployment": r"\b(?:deploy|deployment|ci/?cd|docker|kubernetes)\b",
    "configuration": r"\b(?:config|configuration|settings|environment|env)\b",
    "error_handling": r"\b(?:error|exception|retry|fallback|circuit.?breaker)\b",
    "testing": r"\b(?:test|testing|unit.?test|integration.?test|e2e)\b",
    # CUSTOMIZE: Add domain-specific tag patterns
}

# CUSTOMIZE: Define categories for different types of content entries.
# Used for grouping and targeted retrieval.
_CONTENT_CATEGORIES: dict[str, list[str]] = {
    "how_to": ["how to", "how do", "steps to", "guide for", "tutorial"],
    "troubleshooting": ["error", "fix", "resolve", "debug", "issue", "problem"],
    "reference": ["api", "specification", "schema", "format", "syntax"],
    "conceptual": ["what is", "overview", "introduction", "concept", "architecture"],
    # CUSTOMIZE: Add your content categories
}


def _extract_relevance_tags(text: str) -> list[str]:
    """Extract relevance tags from text content using pattern matching."""
    tags = []
    text_lower = text.lower()
    for tag, pattern in _TAG_PATTERNS.items():
        if re.search(pattern, text_lower):
            tags.append(tag)
    return tags


def _categorize_content(text: str) -> str:
    """Categorize content into a known category."""
    text_lower = text.lower()
    for category, keywords in _CONTENT_CATEGORIES.items():
        for kw in keywords:
            if kw in text_lower:
                return category
    return "general"


def _detect_section(line: str) -> str | None:
    """Detect if a line is a section header. Returns section name or None."""
    for section_name, patterns in _SECTION_PATTERNS.items():
        for pattern in patterns:
            if re.match(pattern, line.strip()):
                return section_name
    return None


# ---------------------------------------------------------------------------
# Semantic chunker with section awareness
# ---------------------------------------------------------------------------

class SemanticChunker:
    """Split documents into semantically meaningful chunks.

    Supports:
    - Paragraph-boundary splitting with configurable chunk size and overlap
    - Section-aware chunking (detects section headers and keeps sections together)
    - Metadata enrichment (relevance tags, section names)

    CUSTOMIZE: Add document-type-specific chunking methods (e.g., chunk_faq,
    chunk_api_docs) that handle your document formats.

    USAGE:
        ```python
        chunker = SemanticChunker(max_chunk_size=500, overlap=50)
        chunks = chunker.chunk_text(text, source="article")
        # Or for section-aware chunking:
        chunks = chunker.chunk_by_sections(text)
        ```
    """

    def __init__(self, max_chunk_size: int = 500, overlap: int = 50):
        self.max_chunk_size = max_chunk_size
        self.overlap = overlap

    def chunk_text(
        self,
        text: str,
        source: str,
        metadata: dict | None = None,
    ) -> list[DocumentChunk]:
        """Split text into chunks at paragraph boundaries.

        Enriches each chunk with relevance_tags extracted from content.
        """
        if not text or not text.strip():
            return []

        meta = metadata or {}
        chunks: list[DocumentChunk] = []

        paragraphs = re.split(r"\n\s*\n", text)
        current_chunk = ""

        for para in paragraphs:
            para = para.strip()
            if not para:
                continue

            if (
                len(current_chunk) + len(para) + 2 > self.max_chunk_size
                and current_chunk
            ):
                tags = _extract_relevance_tags(current_chunk)
                chunks.append(DocumentChunk(
                    content=current_chunk.strip(),
                    source=source,
                    metadata=meta,
                    source_type=source,
                    relevance_tags=tags,
                    freshness_date=datetime.now(timezone.utc),
                ))
                words = current_chunk.split()
                overlap_words = words[-self.overlap :] if len(words) > self.overlap else []
                current_chunk = " ".join(overlap_words) + "\n\n" + para
            else:
                current_chunk = (current_chunk + "\n\n" + para).strip()

        if current_chunk.strip():
            tags = _extract_relevance_tags(current_chunk)
            chunks.append(DocumentChunk(
                content=current_chunk.strip(),
                source=source,
                metadata=meta,
                source_type=source,
                relevance_tags=tags,
                freshness_date=datetime.now(timezone.utc),
            ))

        return chunks

    def chunk_by_sections(
        self,
        text: str,
        metadata: dict | None = None,
    ) -> list[DocumentChunk]:
        """Chunk a document by detected sections.

        Detects section headers and creates one chunk per section.
        Falls back to paragraph-based chunking for sections that exceed
        max_chunk_size, and for documents with no detected sections.

        CUSTOMIZE: Add your own section detection patterns in _SECTION_PATTERNS.
        """
        if not text or not text.strip():
            return []

        meta = metadata or {}
        chunks: list[DocumentChunk] = []
        lines = text.split("\n")

        current_section = "header"
        current_content: list[str] = []

        for line in lines:
            detected = _detect_section(line)
            if detected:
                if current_content:
                    section_text = "\n".join(current_content).strip()
                    if section_text:
                        chunks.extend(
                            self._make_section_chunks(section_text, current_section, meta)
                        )
                current_section = detected
                current_content = [line]
            else:
                current_content.append(line)

        if current_content:
            section_text = "\n".join(current_content).strip()
            if section_text:
                chunks.extend(
                    self._make_section_chunks(section_text, current_section, meta)
                )

        # Fallback to paragraph-based if no sections detected
        if len(chunks) <= 1 and not any(c.section_name for c in chunks):
            return self.chunk_text(text, source="document", metadata=meta)

        return chunks

    def _make_section_chunks(
        self,
        section_text: str,
        section_name: str,
        metadata: dict,
    ) -> list[DocumentChunk]:
        """Create chunk(s) for a single section."""
        tags = _extract_relevance_tags(section_text)
        source_type = f"document:{section_name}"

        if len(section_text) <= self.max_chunk_size:
            return [DocumentChunk(
                content=section_text,
                source="document",
                metadata={**metadata, "section": section_name},
                source_type=source_type,
                section_name=section_name,
                relevance_tags=tags,
                freshness_date=datetime.now(timezone.utc),
            )]

        sub_chunks = self.chunk_text(
            section_text,
            source="document",
            metadata={**metadata, "section": section_name},
        )
        for sc in sub_chunks:
            sc.section_name = section_name
            sc.source_type = source_type
            sc.relevance_tags = list(set(sc.relevance_tags + tags))

        return sub_chunks

    def chunk_structured_entries(
        self,
        entries: list[dict],
        source: str = "structured",
    ) -> list[DocumentChunk]:
        """Create chunks from structured data entries (Q&A pairs, logs, etc.).

        CUSTOMIZE: Override this for your structured data format.

        Each entry dict should have:
            - question or key: str
            - answer or value: str
            - metadata: dict (optional)
        """
        chunks: list[DocumentChunk] = []

        for entry in entries:
            question = entry.get("question", entry.get("key", ""))
            answer = entry.get("answer", entry.get("value", ""))
            if not answer:
                continue

            content = f"Q: {question}\nA: {answer}" if question else answer
            category = _categorize_content(f"{question} {answer}")
            tags = _extract_relevance_tags(f"{question} {answer}")
            tags.append(category)

            entry_meta = entry.get("metadata", {})

            chunks.append(DocumentChunk(
                content=content,
                source=source,
                metadata=entry_meta,
                source_type=f"{source}:{category}",
                section_name=category,
                relevance_tags=tags,
                freshness_date=datetime.now(timezone.utc),
            ))

        return chunks


# ---------------------------------------------------------------------------
# Document indexer
# ---------------------------------------------------------------------------

class DocumentIndexer:
    """Index documents into a storage backend for RAG retrieval.

    Pulls documents from a source, chunks them semantically, embeds
    the chunks, and stores them with deduplication.

    USAGE:
        ```python
        indexer = DocumentIndexer(
            embedder=my_embedder,
            storage_factory=lambda session: MyStorageRepo(session),
            document_source=MyDocumentSource(session),
        )
        stats = await indexer.index_documents(entity_id=user_id, session=db)
        ```

    CUSTOMIZE:
        - Inject your embedder, storage factory, and document source
        - Override _store_chunk for custom storage logic
        - Add document-type-specific processing in index_documents
    """

    def __init__(
        self,
        embedder: EmbedderProtocol | None = None,
        storage_factory: Any = None,
        document_source: DocumentSourceProtocol | None = None,
    ):
        """Initialize the document indexer.

        Args:
            embedder: Embedding provider for generating vector representations.
            storage_factory: Callable(session) -> StorageRepositoryProtocol.
            document_source: Source for loading documents to index.
        """
        self._embedder = embedder
        self._storage_factory = storage_factory
        self._document_source = document_source
        self._chunker = SemanticChunker()

    async def index_documents(
        self,
        entity_id: uuid.UUID,
        session: Any,
    ) -> dict:
        """Index all documents for an entity into the storage backend.

        Returns stats about what was indexed.

        CUSTOMIZE: Add document-type-specific processing branches.
        For example, you might want to chunk FAQs differently from
        articles, or extract structured data from forms.
        """
        start = time.monotonic()
        stats = {
            "documents_processed": 0,
            "sections_indexed": 0,
            "total_chunks": 0,
            "tags_extracted": 0,
        }

        if self._storage_factory is None or self._document_source is None:
            log.warning("document_indexer_not_configured")
            return stats

        repo = self._storage_factory(session)

        # Load documents from source
        documents = await self._document_source.load_documents(entity_id)

        for doc in documents:
            content = doc.get("content", "")
            doc_type = doc.get("doc_type", "document")
            doc_metadata = doc.get("metadata", {})

            if not content or not content.strip():
                continue

            # CUSTOMIZE: Add document-type-specific chunking here.
            # Example:
            #   if doc_type == "faq":
            #       chunks = self._chunker.chunk_faq(content, metadata=doc_metadata)
            #   elif doc_type == "api_reference":
            #       chunks = self._chunker.chunk_api_docs(content, metadata=doc_metadata)

            # Default: use section-aware chunking
            chunks = self._chunker.chunk_by_sections(
                content,
                metadata={**doc_metadata, "doc_type": doc_type},
            )

            for chunk in chunks:
                stored = await self._store_chunk(chunk, repo, entity_id=entity_id)
                if stored:
                    stats["sections_indexed"] += 1
                    stats["tags_extracted"] += len(chunk.relevance_tags)

            stats["documents_processed"] += 1

        stats["total_chunks"] = stats["sections_indexed"]

        latency = int((time.monotonic() - start) * 1000)
        log.info(
            "documents_indexed",
            entity_id=str(entity_id),
            stats=stats,
            latency_ms=latency,
        )

        return stats

    async def _store_chunk(
        self,
        chunk: DocumentChunk,
        repo: Any,
        entity_id: uuid.UUID | None = None,
    ) -> bool:
        """Store a document chunk in the storage backend.

        Uses content prefix as the dedup key. Computes embedding
        for vector similarity search.

        CUSTOMIZE: Adapt the storage call to your repository's API.
        """
        question_key = chunk.content[:200]

        # Dedup check
        existing = await repo.get_exact(question_key, user_id=entity_id)
        if existing:
            return False

        # Compute embedding
        embedding = None
        if self._embedder and self._embedder.is_available:
            try:
                embedding = self._embedder.embed(chunk.content)
            except Exception as e:
                log.warning("embed_error", error=str(e))

        # Build enriched context string from metadata
        context_parts: list[str] = []
        if chunk.section_name:
            context_parts.append(f"section:{chunk.section_name}")
        if chunk.source_type:
            context_parts.append(f"type:{chunk.source_type}")
        if chunk.relevance_tags:
            context_parts.append(f"tags:{','.join(chunk.relevance_tags[:5])}")
        context_str = "|".join(context_parts) if context_parts else None

        try:
            await repo.store(
                question_raw=question_key,
                answer=chunk.content,
                confidence=chunk.metadata.get("confidence", 0.85),
                source_model=f"indexed:{chunk.source}",
                field_type=chunk.metadata.get("field_type") or chunk.section_name,
                company_context=context_str,
                embedding=embedding,
                user_id=entity_id,
            )
            return True
        except Exception as e:
            log.warning("chunk_store_error", error=str(e), source=chunk.source)
            return False
