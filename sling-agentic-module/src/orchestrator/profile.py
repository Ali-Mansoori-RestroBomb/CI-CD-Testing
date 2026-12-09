"""ProfileLoader — entity/user data loader with caching and multi-format support.

Architecture:
    Loads structured data (YAML mappings, Markdown documents, database records)
    into a unified context that downstream components (resolver, agent, reviewer)
    can consume. Provides multiple context "views" optimized for different use cases.

    The profile is the single source of truth for entity data. It feeds:
    - Tier 0 (exact mappings) and Tier 1 (label patterns) in the resolver.
    - Source data for hallucination detection in the reviewer.
    - Profile context for LLM prompts in Tier 4 and the agent.

What to customize:
    - Set ``data_file_path`` and ``mappings_file_path`` for your data sources.
    - Override ``generate_context`` to build domain-specific context views.
    - Override ``resolve_field`` for custom field path resolution logic.
    - Add new context types for your downstream consumers.

Pattern:
    Repository + Adapter — loads data from multiple sources (files, DB)
    and adapts it into a unified interface for consumers.
"""

from __future__ import annotations

import re
import time
from pathlib import Path
from typing import Any

import structlog
import yaml

log = structlog.get_logger()

_PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent

# LRU cache with TTL — bounded to prevent memory leaks
_MAX_CACHE_SIZE = 100
_data_cache: dict[str, tuple[float, Any]] = {}
_CACHE_TTL = 60.0  # seconds


class ProfileLoader:
    """Loads entity data from files and provides unified access.

    Supports two data sources:
    1. A Markdown document (``data_file_path``) — rich, unstructured context
       that LLMs can read directly.
    2. A YAML mappings file (``mappings_file_path``) — structured key-value
       pairs for deterministic resolution (Tier 0 and Tier 1).

    Usage::

        loader = ProfileLoader(
            data_file_path="config/profile.md",
            mappings_file_path="config/mappings.yaml",
        )
        context = loader.load_data_context()          # Markdown content
        mappings = loader.get_static_mappings()        # Flat key-value dict
        value = loader.resolve_field("identity.email") # Single field lookup
    """

    def __init__(
        self,
        data_file_path: str | Path | None = None,
        mappings_file_path: str | Path | None = None,
    ):
        self._data_path = (
            Path(data_file_path) if data_file_path
            else _PROJECT_ROOT / "config" / "profile.md"
        )
        self._mappings_path = (
            Path(mappings_file_path) if mappings_file_path
            else _PROJECT_ROOT / "config" / "mappings.yaml"
        )
        self._cached_data: str | None = None
        self._cached_mappings: dict[str, str] | None = None
        self._cached_label_patterns: list[dict[str, str]] | None = None

    # ── Data document loading ────────────────────────────────────────────

    def load_data_context(self) -> str:
        """Read and cache the data document (e.g., profile.md).

        Returns empty string if the file is missing or unreadable.
        Missing data means degraded quality (LLM has less context),
        but NEVER crashes the pipeline.
        """
        if self._cached_data is None:
            try:
                self._cached_data = self._data_path.read_text(encoding="utf-8")
                log.info("data_loaded", path=str(self._data_path), chars=len(self._cached_data))
            except FileNotFoundError:
                log.warning("data_file_not_found", path=str(self._data_path))
                self._cached_data = ""
            except Exception as e:
                log.warning("data_file_read_error", path=str(self._data_path), error=str(e))
                self._cached_data = ""
        return self._cached_data

    def reload_data(self) -> str:
        """Force reload the data document (e.g., after user edits it)."""
        self._cached_data = None
        return self.load_data_context()

    # ── Static mappings (YAML) ───────────────────────────────────────────

    def get_static_mappings(self) -> dict[str, str]:
        """Load static key-value mappings from the YAML file.

        The YAML file is expected to have nested sections:
        ```yaml
        identity:
          first_name: "Jane"
          email: "jane@example.com"
        preferences:
          timezone: "US/Pacific"
        ```

        These are flattened into dotted keys:
        ``{"identity.first_name": "Jane", "identity.email": "jane@example.com", ...}``

        Returns empty dict if the file is missing or malformed.
        """
        if self._cached_mappings is None:
            try:
                raw = yaml.safe_load(self._mappings_path.read_text(encoding="utf-8"))
                flat: dict[str, str] = {}
                if raw and isinstance(raw, dict):
                    for section, fields in raw.items():
                        if section == "label_patterns":
                            continue  # Handled separately
                        if isinstance(fields, dict):
                            for key, val in fields.items():
                                flat[f"{section}.{key}"] = str(val) if val else ""
                self._cached_mappings = flat
                log.info("static_mappings_loaded", count=len(flat))
            except FileNotFoundError:
                log.warning("mappings_not_found", path=str(self._mappings_path))
                self._cached_mappings = {}
            except yaml.YAMLError as e:
                log.warning("mappings_yaml_error", path=str(self._mappings_path), error=str(e))
                self._cached_mappings = {}
            except Exception as e:
                log.warning("mappings_load_error", path=str(self._mappings_path), error=str(e))
                self._cached_mappings = {}
        return self._cached_mappings

    # ── Label patterns (regex → field path) ──────────────────────────────

    def get_label_patterns(self) -> list[dict[str, str]]:
        """Load label-to-field-path regex patterns from the YAML file.

        Expected format in the YAML file:
        ```yaml
        label_patterns:
          - pattern: "first\\s*name"
            maps_to: "identity.first_name"
          - pattern: "email.*address"
            maps_to: "identity.email"
        ```

        Returns empty list if the file is missing or malformed.
        """
        if self._cached_label_patterns is None:
            try:
                raw = yaml.safe_load(self._mappings_path.read_text(encoding="utf-8"))
                self._cached_label_patterns = raw.get("label_patterns", []) if raw else []
                log.info("label_patterns_loaded", count=len(self._cached_label_patterns))
            except Exception:
                self._cached_label_patterns = []
        return self._cached_label_patterns

    def match_label_to_field(self, label: str) -> str | None:
        """Match an input label to a known field path using regex patterns.

        Returns the dotted field path (e.g., "identity.email") or None.
        """
        label_lower = label.lower().strip()
        for entry in self.get_label_patterns():
            pattern = entry.get("pattern", "")
            maps_to = entry.get("maps_to", "")
            if pattern and maps_to and re.search(pattern, label_lower, re.IGNORECASE):
                return maps_to
        return None

    # ── Field resolution ─────────────────────────────────────────────────

    def resolve_field(self, field_path: str) -> str | None:
        """Resolve a dotted field path to its static value.

        Returns the value string, or None if the field path isn't in
        static mappings or its value is empty.
        """
        mappings = self.get_static_mappings()
        value = mappings.get(field_path)
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        return str(value)

    # ── Context generation ───────────────────────────────────────────────

    def generate_context(self, context_type: str = "general") -> str:
        """Build a context string optimized for the given use case.

        Context types (override/extend for your domain):
        - "general":    Balanced overview (default).
        - "resolution": Facts-only, flat key-value format for resolvers.
        - "review":     Detailed context for validation/review.

        Falls back to the raw data document if custom contexts are not built.
        """
        if context_type == "resolution":
            return self._build_resolution_context()
        # Default: return the raw data document
        return self.load_data_context()

    def _build_resolution_context(self) -> str:
        """Build a flat, facts-only context from static mappings.

        Optimized for LLM prompts that need exact values for resolution.
        """
        mappings = self.get_static_mappings()
        if not mappings:
            return self.load_data_context()

        lines = ["# Entity Data — Resolution Context", ""]
        for key, value in sorted(mappings.items()):
            if value:
                lines.append(f"{key}: {value}")

        return "\n".join(lines)

    # ── Cache management ─────────────────────────────────────────────────

    def invalidate_cache(self) -> None:
        """Clear all cached data (call after external updates)."""
        self._cached_data = None
        self._cached_mappings = None
        self._cached_label_patterns = None
        log.info("profile_cache_invalidated")
