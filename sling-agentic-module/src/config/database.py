"""Database clients for RestroBomb Brain.

- MongoDB: read-only access for restaurant tools (orders, menu, customers).
- Sling connects via service_role to Supabase; LangGraph uses database_url from settings.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from motor.motor_asyncio import AsyncIOMotorClient

_mongo_client: "AsyncIOMotorClient | None" = None


async def init_mongodb() -> "AsyncIOMotorClient":
    """Initialize async MongoDB client for read-only restaurant data queries."""
    global _mongo_client
    from motor.motor_asyncio import AsyncIOMotorClient

    from src.config.settings import settings

    if _mongo_client is not None:
        return _mongo_client

    kwargs = {"serverSelectionTimeoutMS": 5000}
    # On macOS, Python may fail SSL cert verification for MongoDB Atlas.
    # Set MONGODB_TLS_SKIP_VERIFY=1 in .env for local dev to work around it.
    if getattr(settings, "mongodb_tls_skip_verify", False):
        kwargs["tlsAllowInvalidCertificates"] = True

    _mongo_client = AsyncIOMotorClient(settings.mongodb_uri, **kwargs)
    # Verify connection
    await _mongo_client.admin.command("ping")
    return _mongo_client


def get_mongo_client() -> "AsyncIOMotorClient | None":
    """Get the initialized MongoDB client, or None if not yet initialized."""
    return _mongo_client
