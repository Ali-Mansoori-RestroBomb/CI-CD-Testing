"""Verify a Supabase-issued JWT (HS256) for login-gated finder contributions.
Returns the Supabase user id (sub) or None. Anonymous reads never call this."""
import os
import jwt

ALGOS = ["HS256"]


def verify_supabase_jwt(token: str | None) -> str | None:
    if not token:
        return None
    secret = os.environ.get("SUPABASE_JWT_SECRET")
    if not secret:
        return None
    try:
        claims = jwt.decode(
            token,
            secret,
            algorithms=ALGOS,
            audience="authenticated",
            options={"require": ["exp", "sub"]},
        )
        return claims.get("sub") or None
    except Exception:
        return None


def bearer_from_header(authorization: str | None) -> str | None:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None
