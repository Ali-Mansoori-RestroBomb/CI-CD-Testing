import os
import pytest
from src.services.finder.pii_crypto import encrypt_pii, decrypt_pii, _PREFIX

KEY = "0" * 64  # 32 bytes hex


def test_roundtrip_with_key(monkeypatch):
    monkeypatch.setenv("FINDER_PII_KEY", KEY)
    ct = encrypt_pii("9820012345")
    assert ct != "9820012345"
    assert ct.startswith(_PREFIX)
    assert decrypt_pii(ct) == "9820012345"


def test_plaintext_passthrough_when_no_key(monkeypatch):
    monkeypatch.delenv("FINDER_PII_KEY", raising=False)
    assert encrypt_pii("a@b.com") == "a@b.com"      # no key → stored plaintext (current behavior)


def test_decrypt_legacy_plaintext_passthrough(monkeypatch):
    monkeypatch.setenv("FINDER_PII_KEY", KEY)
    assert decrypt_pii("legacy-plain-value") == "legacy-plain-value"   # no prefix → returned as-is


def test_none_and_empty(monkeypatch):
    monkeypatch.setenv("FINDER_PII_KEY", KEY)
    assert encrypt_pii(None) is None
    assert encrypt_pii("") == ""
    assert decrypt_pii(None) is None


def test_ciphertext_is_nondeterministic(monkeypatch):
    monkeypatch.setenv("FINDER_PII_KEY", KEY)
    assert encrypt_pii("same") != encrypt_pii("same")   # random nonce per call
