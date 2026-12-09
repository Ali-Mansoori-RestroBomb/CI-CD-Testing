"""Generic document parser -- extracts structured data from text documents.

PURPOSE:
    Provides rule-based document parsing that splits unstructured text into
    structured sections, extracts metadata (emails, URLs, dates), and
    identifies key-value data. This is the first step in any document
    ingestion pipeline.

CUSTOMIZATION POINTS:
    - SECTION_PATTERNS: Replace with section headers relevant to your domain
      (e.g., "Ingredients", "Instructions" for recipes; "Symptoms", "Diagnosis"
      for medical records; "Background", "Claims" for patents)
    - METADATA_PATTERNS: Add regex patterns for domain-specific entities
      (e.g., case numbers, product IDs, patient IDs)
    - ParsedDocument: Extend with domain-specific fields
    - _extract_*: Override extraction methods for domain-specific logic

EXAMPLE DIRECTIONS:
    - Legal documents: Detect clause headers, extract party names, dates, amounts
    - Medical records: Detect ICD codes, medication names, lab values
    - Technical specs: Detect requirement IDs, version numbers, API endpoints
    - Research papers: Detect abstract, methodology, results, references
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

import structlog

log = structlog.get_logger()


@dataclass
class DocumentSection:
    """A parsed section of a document."""

    heading: str
    content: str
    bullet_points: list[str] = field(default_factory=list)


@dataclass
class ParsedDocument:
    """Fully parsed document structure.

    CUSTOMIZE: Add domain-specific fields. Examples:
        - For contracts: parties, effective_date, termination_clause
        - For research papers: abstract, methodology, findings, references
        - For product specs: version, requirements, dependencies
    """

    raw_text: str
    title: str | None = None
    sections: list[DocumentSection] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)
    # Extracted entities -- CUSTOMIZE with domain-specific fields
    emails: list[str] = field(default_factory=list)
    urls: list[str] = field(default_factory=list)
    dates: list[str] = field(default_factory=list)
    key_values: dict[str, str] = field(default_factory=dict)

    def to_dict(self) -> dict:
        return {
            "title": self.title,
            "sections": [
                {
                    "heading": s.heading,
                    "content": s.content,
                    "bullet_points": s.bullet_points,
                }
                for s in self.sections
            ],
            "metadata": self.metadata,
            "emails": self.emails,
            "urls": self.urls,
            "dates": self.dates,
            "key_values": self.key_values,
        }


class DocumentParser:
    """Parse unstructured text documents into structured sections.

    CUSTOMIZATION:
        Subclass and override SECTION_PATTERNS and extraction methods
        for your specific document types.

    USAGE:
        ```python
        parser = DocumentParser()
        doc = parser.parse(raw_text)
        for section in doc.sections:
            print(f"{section.heading}: {len(section.bullet_points)} bullets")
        ```
    """

    # CUSTOMIZE: Replace with section headers relevant to your domain.
    # Each pattern is a regex that matches a line that starts a new section.
    SECTION_PATTERNS: list[str] = [
        r"(?i)^(introduction|overview|background|context)",
        r"(?i)^(summary|abstract|executive\s+summary)",
        r"(?i)^(details|description|specifications?)",
        r"(?i)^(requirements?|prerequisites?|dependencies)",
        r"(?i)^(methodology|approach|process|procedure)",
        r"(?i)^(results?|findings?|outcomes?|conclusions?)",
        r"(?i)^(recommendations?|next\s+steps?|action\s+items?)",
        r"(?i)^(references?|bibliography|sources?|appendix)",
        r"(?i)^(notes?|comments?|remarks?)",
    ]

    # Metadata extraction patterns
    EMAIL_PATTERN = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
    URL_PATTERN = re.compile(r"https?://[^\s<>\"]+")
    DATE_PATTERN = re.compile(
        r"\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b"
        r"|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\s+\d{1,2},?\s+\d{4}\b",
        re.IGNORECASE,
    )
    BULLET_PATTERN = re.compile(
        r"^[\s]*[•\-\u2013\u2014\*\u25aa\u25b8\u25ba]\s*(.+)", re.MULTILINE
    )
    # CUSTOMIZE: Add patterns for domain-specific entities
    # Example: CASE_NUMBER_PATTERN = re.compile(r"Case\s+#?\s*(\d{4,})")

    def parse(self, text: str) -> ParsedDocument:
        """Parse document text into structured data.

        CUSTOMIZE: Override this method or individual extraction methods
        to handle domain-specific document formats.
        """
        doc = ParsedDocument(raw_text=text)

        # Extract metadata entities
        doc.emails = self.EMAIL_PATTERN.findall(text)
        doc.urls = self.URL_PATTERN.findall(text)
        doc.dates = self.DATE_PATTERN.findall(text)

        # Extract title (usually first non-empty line)
        lines = [line.strip() for line in text.split("\n") if line.strip()]
        if lines:
            first_line = lines[0]
            # Title is the first line that is not a metadata entity
            if (
                not self.EMAIL_PATTERN.search(first_line)
                and not self.URL_PATTERN.search(first_line)
            ):
                doc.title = first_line

        # Split into sections
        doc.sections = self._extract_sections(text)

        # Extract key-value pairs (e.g., "Author: Jane Doe")
        doc.key_values = self._extract_key_values(text)

        log.debug(
            "document_parsed",
            sections=len(doc.sections),
            emails=len(doc.emails),
            urls=len(doc.urls),
        )
        return doc

    def _extract_sections(self, text: str) -> list[DocumentSection]:
        """Split text into sections based on headings.

        Detects sections by:
        1. Matching against SECTION_PATTERNS
        2. ALL CAPS lines shorter than 60 chars (common heading format)
        3. Markdown-style headers (# heading)
        """
        lines = text.split("\n")
        sections: list[DocumentSection] = []
        current_heading = "Header"
        current_lines: list[str] = []

        for line in lines:
            stripped = line.strip()
            is_heading = False

            # Check against section patterns
            for pattern in self.SECTION_PATTERNS:
                if re.match(pattern, stripped):
                    is_heading = True
                    break

            # Detect markdown headers
            if not is_heading and stripped.startswith("#"):
                is_heading = True

            # Detect ALL CAPS headings (short lines)
            if (
                not is_heading
                and stripped
                and len(stripped) < 60
                and stripped == stripped.upper()
                and len(stripped) > 3
                and stripped.replace(" ", "").isalpha()
            ):
                is_heading = True

            if is_heading:
                if current_lines:
                    content = "\n".join(current_lines).strip()
                    bullets = self.BULLET_PATTERN.findall(content)
                    sections.append(
                        DocumentSection(
                            heading=current_heading,
                            content=content,
                            bullet_points=bullets,
                        )
                    )
                current_heading = stripped.lstrip("#").strip()
                current_lines = []
            else:
                current_lines.append(line)

        # Flush the last section
        if current_lines:
            content = "\n".join(current_lines).strip()
            bullets = self.BULLET_PATTERN.findall(content)
            sections.append(
                DocumentSection(
                    heading=current_heading,
                    content=content,
                    bullet_points=bullets,
                )
            )

        return sections

    def _extract_key_values(self, text: str) -> dict[str, str]:
        """Extract key-value pairs from text (e.g., 'Author: Jane Doe').

        CUSTOMIZE: Adjust the regex or add domain-specific key-value patterns.
        """
        kv: dict[str, str] = {}
        # Match lines like "Key: Value" or "Key - Value"
        pattern = re.compile(r"^([A-Za-z][\w\s]{1,30}):\s+(.+)$", re.MULTILINE)
        for match in pattern.finditer(text):
            key = match.group(1).strip()
            value = match.group(2).strip()
            if key and value and len(value) < 200:
                kv[key] = value
        return kv

    def _extract_items_from_section(self, content: str) -> list[str]:
        """Extract individual items from a section (comma-separated, bullet lists, etc.).

        CUSTOMIZE: Override for domain-specific item extraction logic.
        """
        items: list[str] = []
        for line in content.split("\n"):
            line = line.strip()
            if not line:
                continue
            # Remove bullet markers
            line = re.sub(r"^[•\-\u2013\u2014\*\u25aa\u25b8\u25ba]\s*", "", line)
            # Split by common delimiters
            for delim in [",", "|", ";", "\u00b7"]:
                if delim in line:
                    items.extend(s.strip() for s in line.split(delim) if s.strip())
                    break
            else:
                if line:
                    items.append(line)
        return list(dict.fromkeys(items))  # Dedupe preserving order
