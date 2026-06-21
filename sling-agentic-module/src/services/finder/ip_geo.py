"""Coarse IP -> location fallback (ip-api.com) for diners with no GPS.

City-level only and honestly approximate (mobile IPs often resolve to a carrier hub),
so it is the LAST-resort anchor — after GPS, a named area, and the diner's saved area —
and the map-pin picker is the precise alternative. Best-effort + in-memory cached;
never raises, never persisted to the DB.
"""
import logging
import time

log = logging.getLogger(__name__)

_cache: dict[str, tuple] = {}      # ip -> (result|None, expiry_ts) — ephemeral, not persisted
_TTL = 3600.0


def client_ip(request) -> str:
    """Best client IP behind nginx/Cloudflare: first X-Forwarded-For hop, else peer."""
    xff = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    if xff:
        return xff
    return (request.headers.get("x-real-ip")
            or (request.client.host if request.client else "") or "")


def _is_public(ip: str) -> bool:
    if not ip or ip in ("127.0.0.1", "::1", "localhost"):
        return False
    return not any(ip.startswith(p) for p in
                   ("10.", "192.168.", "127.", "169.254.", "172.16.", "172.17.", "172.18.",
                    "172.19.", "172.2", "172.30.", "172.31.", "fc", "fd", "fe80"))


async def coarse_location(ip: str) -> dict | None:
    """{lat, lng, city, region} or None. Cached per IP (1h); best-effort, never raises."""
    if not _is_public(ip):
        return None
    now = time.time()
    hit = _cache.get(ip)
    if hit and hit[1] > now:
        return hit[0]
    result = None
    try:
        import httpx
        async with httpx.AsyncClient(timeout=2.5) as c:
            r = await c.get(f"http://ip-api.com/json/{ip}",
                            params={"fields": "status,lat,lon,city,regionName"})
            d = r.json()
        if d.get("status") == "success" and d.get("lat") is not None:
            result = {"lat": float(d["lat"]), "lng": float(d["lon"]),
                      "city": d.get("city"), "region": d.get("regionName")}
    except Exception as e:  # noqa: BLE001
        log.info("ip_geo lookup failed: %s", e)
    _cache[ip] = (result, now + _TTL)
    return result
