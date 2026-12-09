"""Generic user/entity context loader for agent system-prompt injection.

The agent needs to know WHO the user is — identity, preferences, capabilities,
history — without asking.  This module fetches the user's profile from your
data store and formats it as a compact context block for the system prompt.

What this file does:
    - ``get_user_profile_context()`` — loads and caches the user profile,
      returns a formatted string for the system prompt.
    - ``invalidate_profile_cache()`` — clears the cache when the profile
      is updated.

Customization:
    - Replace the placeholder ``_load_profile_context()`` with queries
      against your user/profile tables.
    - Adjust the formatted output to include fields relevant to your domain
      (e.g., subscription tier, permissions, team membership).
    - Tune ``_MAX_CACHE_SIZE`` and ``_CACHE_TTL`` for your load profile.

Example:
    For a SaaS support agent:
        parts.append(f"- Account: {profile.company_name}")
        parts.append(f"- Plan: {profile.subscription_tier}")
        parts.append(f"- Open tickets: {profile.open_ticket_count}")
"""

from __future__ import annotations

import time
from collections import OrderedDict

import structlog

log = structlog.get_logger()

# LRU cache with TTL — bounded to prevent memory leaks from many users
_MAX_CACHE_SIZE = 100
_CACHE_TTL = 300  # 5 minutes
_cache: OrderedDict[str, tuple[float, str]] = OrderedDict()


async def get_user_profile_context(user_id: str) -> str:
    """Build a compact profile context string for the agent system prompt.

    Returns an empty string if the user has no profile yet.
    Results are cached with TTL and LRU eviction.
    """
    now = time.time()

    # Check cache (with TTL expiry)
    if user_id in _cache:
        cached_at, cached_ctx = _cache[user_id]
        if now - cached_at < _CACHE_TTL:
            _cache.move_to_end(user_id)
            return cached_ctx
        else:
            del _cache[user_id]

    ctx = await _load_profile_context(user_id)

    # Evict oldest entries if at capacity
    while len(_cache) >= _MAX_CACHE_SIZE:
        _cache.popitem(last=False)

    _cache[user_id] = (now, ctx)
    return ctx


async def _load_profile_context(user_id: str) -> str:
    """Fetch user profile from the data store and format as context.

    >>> CUSTOMIZE THIS METHOD <<<

    Replace the placeholder below with your actual database queries.
    The returned string is injected into the LLM system prompt, so keep
    it concise but information-rich.
    """
    try:
        # ── Placeholder implementation ──
        # In a real system, query your database here.  For example:
        #
        #   from src.config.database import async_session
        #   from src.models.user import User, UserProfile
        #   from sqlalchemy import select
        #   from sqlalchemy.orm import selectinload
        #
        #   async with async_session() as db:
        #       result = await db.execute(
        #           select(User)
        #           .where(User.id == user_id)
        #           .options(selectinload(User.profile))
        #       )
        #       user = result.scalar_one_or_none()
        #       if not user:
        #           return ""
        #
        #       profile = user.profile
        #       parts = ["**Your Profile:**"]
        #       parts.append(f"- Name: {profile.display_name}")
        #       parts.append(f"- Role: {profile.role}")
        #       parts.append(f"- Account tier: {profile.tier}")
        #       return "\n".join(parts)

        parts: list[str] = []
        parts.append("**User Profile:**")
        parts.append(f"- User ID: {user_id}")
        parts.append("- (Profile loader not yet configured — implement _load_profile_context)")

        return "\n".join(parts)

    except Exception as e:
        log.warning("profile_context_load_failed", user_id=user_id, error=str(e))
        return ""


def invalidate_profile_cache(user_id: str) -> None:
    """Clear cached profile context (call when profile is updated)."""
    _cache.pop(user_id, None)
