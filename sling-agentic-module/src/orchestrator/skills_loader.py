"""SkillsLoader — dynamic context assembler for LLM-powered resolution.

Architecture:
    Loads structured .md context files and assembles optimal context based on
    task/domain/scenario signals. Works alongside ProfileLoader:
    - ProfileLoader provides raw entity data for deterministic tiers (0-3).
    - SkillsLoader provides rich context for LLM-dependent paths
      (Tier 4 + review + agent).

    Key capabilities:
    1. Domain detection:  regex on input text to identify relevant context files.
    2. Scenario detection: input classification to select scenario-specific context.
    3. Token-budget-aware context trimming: assembles within a token limit.
    4. TF-IDF-like relevance scoring: ranks files by keyword match.
    5. TTL caching: avoids re-reading files on every call.

    Directory structure expected:
        config/skills/
        ├── core/           ← Always loaded (rules, identity, strategies)
        ├── domains/        ← Loaded based on task/input domain match
        ├── entities/       ← Loaded when processing a known entity
        └── scenarios/      ← Loaded based on input classification

What to customize:
    - Define your own ``DOMAIN_PATTERNS`` and ``SCENARIO_PATTERNS``.
    - Organize your ``.md`` context files in the skills directory.
    - Adjust ``max_context_tokens`` and ``cache_ttl_seconds``.
    - Override ``_detect_domains`` or ``_detect_scenario`` for custom logic.

Pattern:
    Builder + Strategy — dynamically builds a context string from multiple
    sources, selecting the right files based on domain/scenario strategies.
"""

from __future__ import annotations

import re
import time
from pathlib import Path

import structlog

log = structlog.get_logger()

_PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent


# =============================================================================
# Domain detection patterns — customize for your domain
# =============================================================================
# Maps domain name -> list of regex patterns.
# If any pattern matches the input text, that domain's context file is included.

DOMAIN_PATTERNS: dict[str, list[str]] = {
    # Example domains — replace with your own:
    "technical": [
        r"\btechnical\b",
        r"\bengineering\b",
        r"\barchitecture\b",
        r"\bsystem\s+design\b",
        r"\balgorithm\b",
    ],
    "business": [
        r"\bbusiness\b",
        r"\bstrategy\b",
        r"\bmarket\b",
        r"\brevenue\b",
        r"\bstakeholder\b",
    ],
    "creative": [
        r"\bcreative\b",
        r"\bdesign\b",
        r"\buser\s+experience\b",
        r"\bbrand\b",
    ],
    "analytical": [
        r"\bdata\b",
        r"\banalytics\b",
        r"\bmetrics\b",
        r"\breport\b",
        r"\binsight\b",
    ],
}


# =============================================================================
# Scenario detection patterns — customize for your domain
# =============================================================================
# Maps scenario name -> list of regex patterns.
# If any pattern matches the input label/text, that scenario file is included.

SCENARIO_PATTERNS: dict[str, list[str]] = {
    "narrative": [
        r"tell\s+(me|us)\s+about",
        r"describe\s+a\s+(situation|challeng|time|project)",
        r"give\s+(me|us)?\s*an?\s+example",
    ],
    "motivation": [
        r"why\s+(are\s+you|do\s+you).*(interest|want|apply|join)",
        r"what\s+(interest|excit|attract|motivat)",
    ],
    "depth": [
        r"describe\s+your\s+(experience|approach)",
        r"explain\s+your\s+approach",
        r"how\s+would\s+you\s+(design|build|solve|approach)",
    ],
    "summary": [
        r"summarize",
        r"overview",
        r"brief\s+description",
    ],
}


# Priority order for context assembly (lower number = more important)
_PRIORITY: dict[str, int] = {
    "core/rules.md": 0,
    "core/identity.md": 1,
    "core/strategies.md": 2,
    "core/professional.md": 3,
    "core/technical.md": 4,
    # Domain files: priority 10
    # Entity files: priority 5 (high — entity-specific intel is valuable)
    # Scenario files: priority 8
}


def _estimate_tokens(text: str) -> int:
    """Rough token estimate: ~4 chars per token for English text."""
    return len(text) // 4


def _slugify(name: str) -> str:
    """Convert a name to a filename slug.

    Handles unicode by normalizing accented characters to ASCII equivalents.
    """
    import unicodedata

    slug = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    slug = slug.lower().strip()
    slug = re.sub(r"[^a-z0-9]+", "_", slug)
    slug = slug.strip("_")
    return slug


class SkillsLoader:
    """Dynamic context assembler that selects relevant .md files
    based on task/domain/scenario signals.

    NOT a replacement for ProfileLoader — works alongside it.
    ProfileLoader provides raw entity data for deterministic tiers.
    SkillsLoader provides rich context for LLM-dependent paths.

    Usage::

        loader = SkillsLoader(skills_dir="config/skills", max_context_tokens=4000)
        context = loader.assemble_context(
            task_context={"title": "...", "description": "..."},
            input_context={"input_label": "..."},
            scenario="resolution",
        )
    """

    def __init__(
        self,
        skills_dir: Path | str | None = None,
        max_context_tokens: int = 4000,
        cache_ttl_seconds: int = 300,
        domain_patterns: dict[str, list[str]] | None = None,
        scenario_patterns: dict[str, list[str]] | None = None,
    ):
        self._skills_dir = Path(skills_dir) if skills_dir else _PROJECT_ROOT / "config" / "skills"
        self._max_tokens = max_context_tokens
        self._cache_ttl = cache_ttl_seconds

        # File cache: path -> (content, loaded_at)
        self._cache: dict[str, tuple[str, float]] = {}

        # Category index: category -> [relative paths]
        self._index: dict[str, list[str]] = {}

        # Compiled regex patterns
        self._domain_re: dict[str, list[re.Pattern]] = {}
        self._scenario_re: dict[str, list[re.Pattern]] = {}

        self._raw_domain_patterns = domain_patterns or DOMAIN_PATTERNS
        self._raw_scenario_patterns = scenario_patterns or SCENARIO_PATTERNS

        self._initialized = False

    # ── Initialization ────────────────────────────────────────────────────

    def load_index(self) -> None:
        """Scan skills directory, build category index, compile patterns."""
        if not self._skills_dir.is_dir():
            log.warning("skills_dir_missing", path=str(self._skills_dir))
            self._initialized = True
            return

        self._index.clear()
        for category_dir in self._skills_dir.iterdir():
            if not category_dir.is_dir() or category_dir.name.startswith("."):
                continue
            category = category_dir.name
            files = sorted(
                str(p.relative_to(self._skills_dir))
                for p in category_dir.glob("*.md")
                if not p.name.startswith("_")
            )
            if files:
                self._index[category] = files

        # Compile domain patterns
        for domain, patterns in self._raw_domain_patterns.items():
            self._domain_re[domain] = [
                re.compile(p, re.IGNORECASE) for p in patterns
            ]

        # Compile scenario patterns
        for scenario, patterns in self._raw_scenario_patterns.items():
            self._scenario_re[scenario] = [
                re.compile(p, re.IGNORECASE) for p in patterns
            ]

        self._initialized = True
        log.info(
            "skills_index_loaded",
            categories=list(self._index.keys()),
            total_files=sum(len(v) for v in self._index.values()),
        )

    def _ensure_initialized(self) -> None:
        if not self._initialized:
            self.load_index()

    # ── File loading with caching ─────────────────────────────────────────

    def _load_file(self, relative_path: str) -> str | None:
        """Load a skills file with TTL-based caching."""
        now = time.monotonic()

        if relative_path in self._cache:
            content, loaded_at = self._cache[relative_path]
            if now - loaded_at < self._cache_ttl:
                return content

        full_path = self._skills_dir / relative_path
        if not full_path.is_file():
            return None

        try:
            content = full_path.read_text(encoding="utf-8").strip()
            self._cache[relative_path] = (content, now)
            return content
        except Exception as e:
            log.warning("skills_file_read_error", path=relative_path, error=str(e))
            return None

    # ── Domain detection ──────────────────────────────────────────────────

    def detect_domains(self, text: str) -> list[str]:
        """Detect which domain files are relevant for the given text.

        Returns list of domain names sorted by match strength (most matches first).
        """
        self._ensure_initialized()
        text_lower = text.lower()
        scores: dict[str, int] = {}

        for domain, patterns in self._domain_re.items():
            count = sum(1 for p in patterns if p.search(text_lower))
            if count > 0:
                scores[domain] = count

        return sorted(scores, key=lambda d: scores[d], reverse=True)

    # ── Scenario detection ────────────────────────────────────────────────

    def detect_scenario(self, input_label: str | None) -> str | None:
        """Detect which scenario file matches this input label."""
        if not input_label:
            return None

        self._ensure_initialized()
        label_lower = input_label.lower()

        for scenario, patterns in self._scenario_re.items():
            for p in patterns:
                if p.search(label_lower):
                    return scenario
        return None

    # ── Entity context ───────────────────────────────────────────────────

    def get_entity_context(self, entity_name: str) -> str | None:
        """Load entity-specific context if a file exists (e.g., entities/acme_corp.md)."""
        self._ensure_initialized()
        slug = _slugify(entity_name)
        path = f"entities/{slug}.md"
        return self._load_file(path)

    # ── Main context assembly ─────────────────────────────────────────────

    def assemble_context(
        self,
        task_context: dict[str, str] | None = None,
        input_context: dict[str, str] | None = None,
        scenario: str = "resolution",
        max_tokens: int | None = None,
    ) -> str:
        """Assemble the optimal context string for LLM consumption.

        Args:
            task_context:  Dict with task metadata (e.g., title, description, entity_name).
            input_context: Dict with input metadata (e.g., input_label, input_type).
            scenario:      One of "resolution", "review", "narrative".
            max_tokens:    Override default max token budget.

        Returns:
            Assembled context string, trimmed to fit token budget.

        Selection logic:
        1. ALWAYS include: core/rules.md, core/identity.md
        2. SCENARIO: Include core/strategies.md for resolution
        3. DOMAIN MATCH: Analyze task text -> select matching domain file(s)
        4. ENTITY MATCH: If entities/{slug}.md exists, include it
        5. SCENARIO MATCH: If input matches a scenario pattern, include it
        6. PROFESSIONAL: Include core/professional.md
        7. TECHNICAL: Include core/technical.md
        8. TOKEN BUDGET: Priority-trim from lowest priority to fit
        """
        self._ensure_initialized()
        budget = max_tokens or self._max_tokens
        task_ctx = task_context or {}
        input_ctx = input_context or {}

        # Build candidate list: (priority, relative_path)
        candidates: list[tuple[int, str]] = []

        # 1. Core files (always)
        candidates.append((0, "core/rules.md"))
        candidates.append((1, "core/identity.md"))

        # 2. Strategies for resolution
        if scenario in ("resolution", "review"):
            candidates.append((2, "core/strategies.md"))

        # 3. Domain match
        task_text = f"{task_ctx.get('title', '')} {task_ctx.get('description', '')}"
        domains = self.detect_domains(task_text)
        for i, domain in enumerate(domains[:2]):
            domain_path = f"domains/{domain}.md"
            candidates.append((10 + i, domain_path))

        # 4. Entity match
        entity_name = task_ctx.get("entity_name", "")
        if entity_name:
            slug = _slugify(entity_name)
            entity_path = f"entities/{slug}.md"
            if (self._skills_dir / entity_path).is_file():
                candidates.append((5, entity_path))

        # 5. Scenario-based files
        if scenario == "narrative":
            candidates.append((8, "scenarios/narrative.md"))

        # 6. Input-specific scenario
        input_label = input_ctx.get("input_label")
        detected_scenario = self.detect_scenario(input_label)
        if detected_scenario:
            scenario_path = f"scenarios/{detected_scenario}.md"
            candidates.append((8, scenario_path))

        # 7. Professional + Technical
        candidates.append((3, "core/professional.md"))
        candidates.append((4, "core/technical.md"))

        # Deduplicate by path (keep lowest priority = most important)
        seen: dict[str, int] = {}
        for priority, path in candidates:
            if path not in seen or priority < seen[path]:
                seen[path] = priority

        # Sort by priority (ascending = most important first)
        sorted_candidates = sorted(seen.items(), key=lambda x: x[1])

        # Load files and assemble within token budget
        sections: list[str] = []
        tokens_used = 0

        for path, priority in sorted_candidates:
            content = self._load_file(path)
            if not content:
                continue

            content_tokens = _estimate_tokens(content)
            if tokens_used + content_tokens > budget:
                remaining_tokens = budget - tokens_used
                if remaining_tokens > 200:
                    truncated = content[: remaining_tokens * 4]
                    sections.append(truncated + "\n\n[... truncated for context budget]")
                    tokens_used += remaining_tokens
                break

            sections.append(content)
            tokens_used += content_tokens

        assembled = "\n\n---\n\n".join(sections)

        log.debug(
            "skills_context_assembled",
            scenario=scenario,
            files_loaded=len(sections),
            tokens_used=tokens_used,
            budget=budget,
            domains_detected=domains[:2],
            input_scenario=detected_scenario,
        )

        return assembled

    # ── Convenience methods ───────────────────────────────────────────────

    def assemble_for_resolution(
        self,
        task_context: dict[str, str],
        input_label: str,
        input_type: str = "text",
    ) -> str:
        """Shorthand for resolution context."""
        return self.assemble_context(
            task_context=task_context,
            input_context={"input_label": input_label, "input_type": input_type},
            scenario="resolution",
        )

    def assemble_for_review(self, task_context: dict[str, str]) -> str:
        """Shorthand for review context."""
        return self.assemble_context(
            task_context=task_context,
            scenario="review",
            max_tokens=5000,
        )

    def assemble_for_narrative(self, task_context: dict[str, str]) -> str:
        """Shorthand for narrative/long-form context."""
        return self.assemble_context(
            task_context=task_context,
            scenario="narrative",
            max_tokens=5000,
        )

    # ── Intelligent Retrieval — TF-IDF-like keyword relevance ────────────

    def classify_input(self, question: str, input_type: str = "text") -> str:
        """Map a question/label to the best skills category for context injection.

        Returns the best matching skills category name (e.g., "scenarios/narrative",
        "core/professional", "domains/technical"). Returns "core/identity" as fallback.
        """
        self._ensure_initialized()

        # Scenario patterns first (most specific)
        detected_scenario = self.detect_scenario(question)
        if detected_scenario:
            return f"scenarios/{detected_scenario}"

        # Domain patterns
        domains = self.detect_domains(question)
        if domains:
            return f"domains/{domains[0]}"

        # Input type heuristics
        if input_type == "textarea":
            return "core/strategies"

        return "core/identity"

    def get_relevant_context(
        self,
        question: str,
        input_type: str = "text",
        top_k: int = 3,
    ) -> str:
        """Return concatenated content from the most relevant skills files.

        Uses TF-IDF-like keyword matching to score each loaded skills file
        against the question. Returns the top_k most relevant files concatenated.
        """
        self._ensure_initialized()

        if not self._index:
            return ""

        question_lower = question.lower()
        question_terms = self._tokenize(question_lower)

        if not question_terms:
            return ""

        best_category = self.classify_input(question, input_type)

        # Score each available file by keyword relevance
        scored_files: list[tuple[float, str]] = []

        for category, file_paths in self._index.items():
            for rel_path in file_paths:
                content = self._load_file(rel_path)
                if not content:
                    continue

                score = self._score_relevance(
                    question_terms, question_lower, content, rel_path, input_type,
                )

                # Category boost
                if best_category and rel_path.startswith(best_category.split("/")[0]):
                    score += 2.0
                if best_category and rel_path == f"{best_category}.md":
                    score += 3.0

                if score > 0:
                    scored_files.append((score, rel_path))

        if not scored_files:
            return ""

        scored_files.sort(key=lambda x: x[0], reverse=True)
        top_files = scored_files[:top_k]

        sections: list[str] = []
        for score, rel_path in top_files:
            content = self._load_file(rel_path)
            if content:
                sections.append(content)

        result = "\n\n---\n\n".join(sections)

        log.debug(
            "relevant_context_retrieved",
            question=question[:60],
            classified_category=best_category,
            top_files=[(round(s, 2), p) for s, p in top_files],
        )

        return result

    @staticmethod
    def _tokenize(text: str) -> set[str]:
        """Extract meaningful keywords from text, filtering stop words."""
        stop_words = frozenset({
            "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
            "have", "has", "had", "do", "does", "did", "will", "would", "could",
            "should", "may", "might", "shall", "can", "need", "must", "ought",
            "i", "me", "my", "we", "our", "you", "your", "he", "she", "it",
            "they", "them", "their", "this", "that", "these", "those", "what",
            "which", "who", "whom", "how", "when", "where", "why", "if", "then",
            "than", "so", "or", "and", "but", "not", "no", "nor", "only", "very",
            "to", "of", "in", "on", "at", "by", "for", "with", "about", "from",
            "as", "into", "through", "during", "before", "after", "above", "below",
        })
        words = set(re.findall(r"[a-z][a-z0-9]+", text.lower()))
        return words - stop_words

    @staticmethod
    def _score_relevance(
        query_terms: set[str],
        query_text: str,
        doc_content: str,
        doc_path: str,
        input_type: str,
    ) -> float:
        """Score how relevant a document is to a query using TF-IDF-like matching.

        Scoring components:
        1. Term overlap: fraction of query terms found in doc content.
        2. Phrase match bonus: contiguous phrase matches score higher.
        3. Category bonus: core files get baseline relevance.
        4. Input-type affinity: textarea boosts scenario files.
        """
        doc_lower = doc_content.lower()
        score = 0.0

        if not query_terms:
            return 0.0

        # 1. Term overlap
        matching_terms = sum(1 for t in query_terms if t in doc_lower)
        term_overlap = matching_terms / len(query_terms)
        score += term_overlap * 5.0

        # 2. Phrase match bonus
        words_list = re.findall(r"[a-z][a-z0-9]+", query_text)
        if len(words_list) >= 2:
            for i in range(len(words_list) - 1):
                bigram = f"{words_list[i]} {words_list[i+1]}"
                if bigram in doc_lower:
                    score += 2.0
        if len(words_list) >= 3:
            for i in range(len(words_list) - 2):
                trigram = f"{words_list[i]} {words_list[i+1]} {words_list[i+2]}"
                if trigram in doc_lower:
                    score += 3.0

        # 3. Category-based bonus
        category = doc_path.split("/")[0] if "/" in doc_path else ""
        if category == "core":
            score += 1.0
        if category == "scenarios":
            if input_type in ("textarea",):
                score += 1.5
        if category == "domains":
            score += 0.5

        # 4. Input-type affinity
        if input_type == "textarea" and category == "scenarios":
            score += 1.0
        if input_type in ("text", "select") and category == "core":
            score += 0.5

        return score

    # ── Cache management ──────────────────────────────────────────────────

    def reload(self) -> None:
        """Force-reload all cached files and rebuild index."""
        self._cache.clear()
        self._initialized = False
        self.load_index()
        log.info("skills_cache_reloaded")

    def get_loaded_files(self) -> list[str]:
        """Return list of currently cached file paths (for debugging)."""
        return list(self._cache.keys())

    def get_available_entities(self) -> list[str]:
        """Return list of entities with context files."""
        self._ensure_initialized()
        entities_dir = self._skills_dir / "entities"
        if not entities_dir.is_dir():
            return []
        return [
            p.stem
            for p in entities_dir.glob("*.md")
            if not p.name.startswith("_")
        ]
