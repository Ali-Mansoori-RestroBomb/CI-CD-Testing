"""Surgical render-time restaurant-name cleaner. Strips ONLY clear promo junk
(BUY 1 GET 1, phone numbers, 'Order Online ...', 'Home Delivery ...' tails) so
ugly merchant-entered text doesn't show on cards — WITHOUT touching legit words
like 'Sugar Free' / 'Gluten Free' / 'Free India Restaurant'. Non-destructive
(applied at response time, the catalog doc is untouched)."""
import re

# A delimiter-separated tail segment is PROMO only if it contains one of these.
_PROMO = re.compile(
    r"buy\s*\d|get\s*\d|buy\b.{0,25}\bget\b|order\s*online|home\s*deliver|"
    r"\bcall\s*\d|whatsapp|\d{8,}|%\s*off|book\s*now|free\s*offer|offers?\s*$|"
    r"free\s*delivery|best\b.{0,15}\b(bakery|pizza|mumbai|thane|in\b)",
    re.I,
)
_TRAIL_PHONE = re.compile(r"\s*(?:at|call|ph|contact)?\s*\+?\d[\d\s-]{8,}\d\s*$", re.I)


def clean_display_name(name: str) -> str:
    if not name:
        return name
    s = name.strip()
    # 1. drop trailing phone numbers ('... Sea Resort at 9167774307').
    s = _TRAIL_PHONE.sub("", s).strip()
    # 2. split on | and ( delimiters; keep the leading real-name segment, drop
    #    any later segment that is promo. Never drop the FIRST segment.
    parts = re.split(r"\s*[|(]\s*|\s+-\s+", s)
    kept = [parts[0].strip()]
    for seg in parts[1:]:
        seg = seg.rstrip(") ").strip()
        if seg and not _PROMO.search(seg):
            kept.append(seg)
    out = " - ".join(p for p in kept if p).strip(" -|(")
    # 3. strip a promo phrase that's inline in the first segment itself.
    out = re.sub(r"\s*[-|]?\s*buy\s*\d+\s*get\s*\d+\s*free\s*offers?", "", out, flags=re.I).strip()
    out = re.sub(r"\s*-\s*(order\s*online|home\s*deliver).*$", "", out, flags=re.I).strip()
    return out or name.strip()
