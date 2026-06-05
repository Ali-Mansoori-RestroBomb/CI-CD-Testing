"""Photo source selection for finder serializers.

Prefer self-hosted CDN photos (sources.google.photoUrlsHosted, written by the
Node re-host job) over the original Google URLs, which break in-browser due to
googleusercontent hotlink/referrer behavior. Falls back to the Google URLs when
a doc hasn't been re-hosted yet (degrades gracefully)."""


def hosted_or_raw_photos(g: dict) -> list:
    """g is the `sources.google` sub-dict. Returns the hosted list if non-empty,
    else the raw Google list, else []."""
    return list((g or {}).get("photoUrlsHosted") or (g or {}).get("photoUrls") or [])
