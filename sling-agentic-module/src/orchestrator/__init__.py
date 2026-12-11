"""Task orchestration module — generic, reusable pipeline for resolve → review → supervise → act.

This module provides a domain-agnostic task orchestration framework built around
a multi-tier resolution engine, pre-action validation, confidence-based routing,
dynamic context assembly, RAG retrieval, caching, and error recovery.

Originally extracted from a production job-application system, all business-specific
logic has been removed. The architectural patterns are preserved as reusable
building blocks for any task that involves:

    1. Resolving inputs to outputs (multi-tier, deterministic-first)
    2. Reviewing/validating results before acting
    3. Supervising high-risk decisions with LLM spot-checks
    4. Caching results for future retrieval
    5. Recovering gracefully from errors

Modules:
    orchestrator    — Main pipeline coordinator
    resolver        — Multi-tier resolution engine (5 tiers)
    reviewer        — Pre-action validation gate
    profile         — Entity/user data loader
    skills_loader   — Dynamic context assembly
    embedder        — Embedding service for semantic search
    rag_retriever   — RAG-based retrieval with smart fallback chain
    agent           — LLM-powered supervisor (pre-analysis + spot-checks)
    cache           — Result caching with quality tracking
    error_recovery  — Error classification and recovery strategies
"""

from src.orchestrator.orchestrator import TaskOrchestrator
from src.orchestrator.resolver import (
    MultiTierResolver,
    ResolutionInput,
    ResolutionResult,
    ConfidenceLevel,
)
from src.orchestrator.reviewer import PreActionReviewer, ReviewVerdict, ReviewReport
from src.orchestrator.profile import ProfileLoader
from src.orchestrator.skills_loader import SkillsLoader
from src.orchestrator.embedder import Embedder, get_embedder
from src.orchestrator.rag_retriever import RAGRetriever, RAGResult
from src.orchestrator.agent import OrchestratorAgent, AgentAnalysis, SpotCheckResult
from src.orchestrator.cache import CacheRepository, ResultQuality
from src.orchestrator.error_recovery import (
    ErrorRecoveryEngine,
    ErrorType,
    RecoveryAction,
    ErrorEvent,
    RecoveryResult,
)

__all__ = [
    "TaskOrchestrator",
    "MultiTierResolver",
    "ResolutionInput",
    "ResolutionResult",
    "ConfidenceLevel",
    "PreActionReviewer",
    "ReviewVerdict",
    "ReviewReport",
    "ProfileLoader",
    "SkillsLoader",
    "Embedder",
    "get_embedder",
    "RAGRetriever",
    "RAGResult",
    "OrchestratorAgent",
    "AgentAnalysis",
    "SpotCheckResult",
    "CacheRepository",
    "ResultQuality",
    "ErrorRecoveryEngine",
    "ErrorType",
    "RecoveryAction",
    "ErrorEvent",
    "RecoveryResult",
]
