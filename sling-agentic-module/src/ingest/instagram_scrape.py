"""Instagram organic-buzz scraping for restaurant discovery.

Scrapes by AREA HASHTAG (e.g. #bandra_restaurants, #bandrafoodie) and
by Mumbai location pages. Returns post counts per restaurant name match
which feeds the organic_buzz signal in the trust score (see
docs/finder/v0-ranking-spec.md §"Layer 2 — Trust scoring").

This is a SIGNAL feed, not a primary catalog source. The matchmaker
uses organic_buzz scores from this to add weight to Insta-buzzy places
that already exist in our Google/Zomato catalog. We don't add NEW
restaurants from Instagram (no reliable coords + high noise).

Requires IG_USERNAME / IG_PASSWORD env vars (throwaway account). When
absent, returns empty + logs once. Never blocks the scrape pipeline.

Per v0-ranking-spec.md, posts flagged `paid_partnership` are filtered
at the signal level — they don't count toward organic_buzz.
"""
from __future__ import annotations

import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Optional

log = logging.getLogger(__name__)

# Module-level guard so we only log the "creds missing" warning once per
# process. Stays quiet on the bulk citywide run.
_WARNED_NO_CREDS = False


# Common hashtag patterns we try for each Mumbai area. The list is small
# on purpose — instagrapi rate-limits hard, so we keep the fan-out tight.
def _hashtags_for_area(area: str) -> list[str]:
    slug = re.sub(r"[^a-z0-9]", "", area.lower())
    if not slug:
        return []
    return [
        f"{slug}foodie",
        f"{slug}restaurants",
        f"{slug}food",
        f"{slug}cafes",
    ]


async def scrape_instagram_area(
    area: str,
    limit: int = 200,
    lookback_days: int = 90,
) -> list[dict]:
    """Return a list of organic-buzz signal entries.

    Each entry shape:
        {
            "restaurant_name_hint": str,
            "post_count_90d": int,
            "is_paid_partnership": bool,
            "sampled_post_ids": list[str],
        }

    Returns [] when:
      - IG_USERNAME or IG_PASSWORD is missing (logged warning, once)
      - instagrapi isn't installed
      - login fails (rate-limit, captcha, etc.)
      - the area produces no hashtag matches

    NEVER raises — failures degrade gracefully so the rest of the scrape
    pipeline isn't blocked by Instagram being flaky.
    """
    global _WARNED_NO_CREDS

    username = os.environ.get("IG_USERNAME")
    password = os.environ.get("IG_PASSWORD")
    if not (username and password):
        if not _WARNED_NO_CREDS:
            log.warning(
                "IG_USERNAME / IG_PASSWORD missing — Instagram organic-buzz signal "
                "disabled. Create a throwaway IG account and set these env vars to "
                "enable. See docs/finder/v0-ranking-spec.md."
            )
            _WARNED_NO_CREDS = True
        return []

    try:
        from instagrapi import Client  # type: ignore
    except ImportError:
        log.warning("instagrapi not installed — Instagram signal skipped")
        return []

    client = _login_with_session(username, password)
    if client is None:
        log.warning("[instagram:%s] login failed — skipping", area)
        return []

    cutoff = datetime.now(timezone.utc) - timedelta(days=lookback_days)
    hashtags = _hashtags_for_area(area)
    if not hashtags:
        return []

    # Aggregate by restaurant-name hint mined from captions.
    by_name: dict[str, dict] = {}

    for tag in hashtags:
        try:
            # instagrapi: hashtag_medias_recent returns Media objects.
            medias = client.hashtag_medias_recent(tag, amount=min(limit, 50))
        except Exception as e:
            log.debug("[instagram:%s] hashtag '%s' failed: %s", area, tag, e)
            continue

        for media in medias:
            try:
                # Recency filter — drop posts older than lookback_days.
                taken_at = getattr(media, "taken_at", None)
                if taken_at and taken_at < cutoff:
                    continue
                caption = (getattr(media, "caption_text", "") or "")[:1000]
                is_paid = bool(getattr(media, "is_paid_partnership", False))
                name_hint = _extract_restaurant_name_hint(caption)
                if not name_hint:
                    continue
                key = name_hint.lower()
                entry = by_name.setdefault(
                    key,
                    {
                        "restaurant_name_hint": name_hint,
                        "post_count_90d": 0,
                        "is_paid_partnership": False,
                        "sampled_post_ids": [],
                    },
                )
                # Paid partnerships do NOT contribute to organic_buzz —
                # we still record one for visibility but don't increment.
                if is_paid:
                    entry["is_paid_partnership"] = True
                    continue
                entry["post_count_90d"] += 1
                if len(entry["sampled_post_ids"]) < 5:
                    pk = getattr(media, "pk", None) or getattr(media, "id", None)
                    if pk:
                        entry["sampled_post_ids"].append(str(pk))
            except Exception as e:
                log.debug("[instagram:%s] media parse skipped: %s", area, e)
                continue

    signals = list(by_name.values())
    log.info("[instagram:%s] aggregated %d organic-buzz signals", area, len(signals))
    return signals


def _login_with_session(username: str, password: str):
    """Login to Instagram with optional session caching.

    Stores the session JSON in /tmp/ig-session-<user>.json so repeated
    runs in the same day don't trigger fresh logins (which IG flags).
    """
    try:
        from instagrapi import Client  # type: ignore
    except ImportError:
        return None

    session_path = f"/tmp/ig-session-{re.sub(r'[^a-z0-9]', '', username.lower())}.json"
    client = Client()
    try:
        if os.path.exists(session_path):
            try:
                client.load_settings(session_path)
            except Exception:
                pass
        client.login(username, password)
        try:
            client.dump_settings(session_path)
        except Exception:
            pass
        return client
    except Exception as e:
        log.warning("Instagram login failed for %s: %s", username, e)
        return None


# Very loose regex to pull a restaurant-name hint from a caption.
# Looks for @mentions of pages (most food posts tag the restaurant).
_MENTION_RE = re.compile(r"@([a-zA-Z0-9._]{3,30})")


def _extract_restaurant_name_hint(caption: str) -> Optional[str]:
    """Best-effort: pick the first @mention from the caption.

    Restaurant pages are almost always @-tagged in food posts. This is
    a HINT only — the matchmaker fuzzy-matches against our catalog
    later, so a noisy hint just produces no match (graceful no-op).
    """
    if not caption:
        return None
    m = _MENTION_RE.search(caption)
    if not m:
        return None
    handle = m.group(1)
    # Filter out generic mentions that aren't restaurants.
    bad = {
        "zomato", "swiggy", "eazydiner", "instagram", "magicpin",
        "dineout", "google", "uber", "ubereats",
    }
    if handle.lower() in bad:
        return None
    # Drop trailing dots/underscores for cleaner matching.
    return handle.rstrip("._")
