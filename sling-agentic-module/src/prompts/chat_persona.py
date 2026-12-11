"""Restaurant-specific chat persona — cuisine, name, style."""

from __future__ import annotations


def build_persona_prefix(
    restaurant_name: str = "",
    cuisine: str | None = None,
    style: str | None = None,
) -> str:
    """Build system prompt prefix for restaurant persona."""
    parts = []
    if restaurant_name:
        parts.append(f'You are a helpful assistant for "{restaurant_name}".')
    else:
        parts.append("You are a helpful assistant for the restaurant.")
    if cuisine:
        parts.append(f"The cuisine is {cuisine}.")
    if style:
        parts.append(f"Style: {style}.")
    return " ".join(parts) if parts else "You are a helpful restaurant assistant."
