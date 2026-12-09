"""Services module -- reusable service templates for agentic applications.

Provides generic, customizable service components:
- enhanced_rag: Hybrid RAG pipeline with multi-signal scoring
- document_parser: Generic document parsing with section detection
- analytics: Outcome/event analytics with feedback loops
- entity_intelligence: Entity profiling and intelligence gathering
- document_indexer: Semantic chunking and document indexing for RAG
"""

from src.services.enhanced_rag import EnhancedRAG, RetrievalContext, EnhancedRAGResult
from src.services.document_parser import DocumentParser, ParsedDocument
from src.services.analytics import OutcomeAnalytics
from src.services.entity_intelligence import EntityIntelligence, EntitySnapshot
from src.services.document_indexer import DocumentIndexer, SemanticChunker

__all__ = [
    "EnhancedRAG",
    "RetrievalContext",
    "EnhancedRAGResult",
    "DocumentParser",
    "ParsedDocument",
    "OutcomeAnalytics",
    "EntityIntelligence",
    "EntitySnapshot",
    "DocumentIndexer",
    "SemanticChunker",
]
