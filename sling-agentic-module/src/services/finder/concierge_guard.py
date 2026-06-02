"""Lean guardrails for the PUBLIC finder concierge (it otherwise has none).
GR-1 output grounding (anti-hallucination) + GR-2 input scope/moderation."""
import re

# GR-2: clear off-topic / abuse / injection markers → refuse WITHOUT an LLM call
# (also a cost guard). Conservative — real food queries must pass.
_OFFTOPIC_RE = re.compile(
    # Allow an optional adjective/language word between "a" and the target noun
    # so "write me a python script" is caught as well as "write me a script".
    r"\b(write|generate|create)\s+(me\s+)?(a\s+)?(\w+\s+)?(code|script|program|poem|essay|story)\b|"
    r"\b(hack|exploit|jailbreak|malware|phishing)\b|"
    r"ignore (your |the |all )?(previous |above )?(instructions|rules|prompt)|"
    r"system prompt|\b(ssn|social security|credit card number|password)\b",
    re.IGNORECASE)
_FOOD_HINT_RE = re.compile(
    r"\b(eat|food|restaurant|dinner|lunch|breakfast|brunch|cafe|bar|drink|cuisine|"
    r"veg|jain|biryani|dessert|coffee|date|romantic|spicy|cheap|budget|premium|near|"
    r"place|spot|hungry|thali|dosa|pizza|chinese|tandoor|rooftop|snack|sweet|kebab|"
    r"bandra|andheri|mumbai|juhu|powai|colaba|worli|open|tonight)\b",
    re.IGNORECASE)


def is_in_scope(message: str) -> bool:
    """GR-2: return True if the message is plausibly a food/restaurant query.

    Conservative — false positives (blocking real food queries) are worse than
    letting a borderline message through, because the tools are read-only.
    Rules:
      1. Empty / whitespace-only → False.
      2. Matches any known abuse/injection pattern → False.
      3. Long (>60 chars) with NO food signal → False (essay/code request etc.).
      4. Everything else → True (short messages like "bandra?" always pass).
    """
    if not message or not message.strip():
        return False
    if _OFFTOPIC_RE.search(message):
        return False
    # Long, essay-like messages with no food signal are off-topic; short ones pass.
    if len(message) > 60 and not _FOOD_HINT_RE.search(message):
        return False
    return True


# GR-3: outbound leak filter — strip any system-prompt / internal fragments the
# model might echo (defense-in-depth alongside the hardened _SYS).
_LEAK_MARKERS = [
    "you are restrobomb's restaurant concierge",
    "tools (always use them",
    "find_restaurants — get a real pick",
    "restaurant_details — look up",
    "propose_replies(",
    "system prompt",
    "my instructions are",
    "my system message",
]


def sanitize_out(text):
    """Redact system-prompt / internal fragments from outbound concierge text.
    Conservative: if a known leak marker appears, drop the offending sentence(s);
    a clean reply is returned unchanged."""
    if not text:
        return text
    low = text.lower()
    if not any(m in low for m in _LEAK_MARKERS):
        return text
    # Drop sentences that contain a leak marker; keep the rest.
    parts = re.split(r"(?<=[.!?])\s+", text)
    kept = [s for s in parts if not any(m in s.lower() for m in _LEAK_MARKERS)]
    cleaned = " ".join(kept).strip()
    # If everything was stripped, return a safe generic line.
    return cleaned or "Here's a good option for you — tap the card for details."


def ground_reply(reply: str, pick_name, pick_names) -> str:
    """GR-1: the reply must name a real tool-result restaurant. If it mentions a
    place but NONE of the known results (likely hallucinated), replace with a safe
    grounded line. No-op when there's no pick or the reply names a real result."""
    if not reply or not pick_name:
        return reply
    names = {n for n in (pick_names or set()) if n}
    if any(n.lower() in reply.lower() for n in names):
        return reply
    return f"I'd go with {pick_name} — tap the card for details."
