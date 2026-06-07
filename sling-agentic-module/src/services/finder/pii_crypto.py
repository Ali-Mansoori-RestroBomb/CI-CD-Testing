"""Field-level encryption for finder PII at rest (AES-256-GCM).

Key from env FINDER_PII_KEY (64 hex chars = 32 bytes). If unset, values are stored
PLAINTEXT (preserves current behavior) with a one-time warning — set it in prod.
decrypt_pii transparently handles legacy plaintext rows (no prefix → returned as-is)
so this can be deployed without migrating existing data."""
import os
import base64
import logging

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

_PREFIX = "fpii:v1:"
_log = logging.getLogger(__name__)
_warned = False


def _key():
    raw = (os.environ.get("FINDER_PII_KEY") or "").strip()
    if not raw:
        return None
    try:
        k = bytes.fromhex(raw)
    except ValueError:
        return None
    return k if len(k) == 32 else None


def encrypt_pii(value):
    global _warned
    if value is None or value == "":
        return value
    key = _key()
    if key is None:
        if not _warned:
            _log.warning(
                "FINDER_PII_KEY unset/invalid — finder PII stored in plaintext. "
                "Set a 64-hex-char key in production."
            )
            _warned = True
        return value
    nonce = os.urandom(12)
    ct = AESGCM(key).encrypt(nonce, str(value).encode("utf-8"), None)
    return _PREFIX + base64.b64encode(nonce + ct).decode("ascii")


def decrypt_pii(value):
    if not isinstance(value, str) or not value.startswith(_PREFIX):
        return value  # None / legacy plaintext / non-string → as-is
    key = _key()
    if key is None:
        return value  # cannot decrypt without the key
    blob = base64.b64decode(value[len(_PREFIX):])
    nonce, ct = blob[:12], blob[12:]
    return AESGCM(key).decrypt(nonce, ct, None).decode("utf-8")
